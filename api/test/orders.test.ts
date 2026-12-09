import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import {
  adminPool,
  closeAll,
  findInconsistentTicketTypes,
  resetData,
  setupTestDatabase,
  soldQty,
  TT,
} from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";
import { withoutRequestId } from "./helpers/http.ts";

let app: FastifyInstance;

before(async () => {
  await setupTestDatabase();
  app = await buildApp({ logger: false });
});
beforeEach(resetData);
// Sau MỌI test: sold_qty phải khớp đúng tổng số vé nằm trong các đơn
afterEach(async () => {
  assert.deepEqual(await findInconsistentTicketTypes(), [], "sold_qty lệch với order_items");
});
after(() => closeAll(app));

type Item = { ticket_type_id: number; qty: number };

async function postOrder(opts: { user?: number | null; key?: string | null; items?: Item[]; body?: unknown }) {
  const headers: Record<string, string> = {};
  if (opts.user !== null) Object.assign(headers, await asUser(opts.user ?? 7));
  if (opts.key !== null) headers["idempotency-key"] = opts.key ?? randomUUID();
  return app.inject({ method: "POST", url: "/api/orders", headers, payload: opts.body ?? { items: opts.items } });
}

async function getOrder(user: number, id: number) {
  return app.inject({ method: "GET", url: `/api/orders/${id}`, headers: await asUser(user) });
}

// Dời giờ bắt đầu của sự kiện: số giờ ÂM = đã bắt đầu từ bấy nhiêu giờ trước
async function setEventStart(eventId: number, hoursFromNow: number) {
  await adminPool.query("UPDATE events SET starts_at = now() + make_interval(hours => $2) WHERE id = $1", [
    eventId,
    hoursFromNow,
  ]);
}

async function orderCount(): Promise<number> {
  const { rows } = await adminPool.query<{ n: number }>("SELECT count(*)::int AS n FROM orders");
  return rows[0]?.n ?? 0;
}

async function setTotalQty(ticketTypeId: number, total: number) {
  await adminPool.query("UPDATE ticket_types SET total_qty = $2 WHERE id = $1", [ticketTypeId, total]);
}

// ---------------------------------------------------------------------------
describe("Giữ chỗ cơ bản", () => {
  it("tạo đơn held, giá lấy từ DB, giữ 10 phút, trừ đúng số vé", async () => {
    const res = await postOrder({ items: [{ ticket_type_id: TT.rockGold, qty: 2 }] });
    assert.equal(res.statusCode, 201);

    const order = res.json().order;
    assert.equal(order.status, "held");
    assert.equal(order.total, 2_000_000);
    assert.deepEqual(order.items, [{ ticket_type_id: TT.rockGold, name: "Gold", qty: 2, unit_price: 1_000_000 }]);
    const holdMs = Date.parse(order.expires_at) - Date.parse(order.created_at);
    assert.equal(holdMs, 10 * 60 * 1000);

    assert.equal(await soldQty(TT.rockGold), 2);
  });

  it("bỏ qua giá / tổng tiền client tự gửi lên", async () => {
    const res = await postOrder({
      body: { items: [{ ticket_type_id: TT.rockStandard, qty: 1, price: 0 }], total: 0 },
    });
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().order.total, 300_000);
  });
});

// ---------------------------------------------------------------------------
describe("Chống tạo đơn trùng (Idempotency-Key)", () => {
  it("gửi lại cùng mã, cùng nội dung -> 200, cùng đơn, không trừ vé thêm", async () => {
    const key = randomUUID();
    const first = await postOrder({ key, items: [{ ticket_type_id: TT.rockGold, qty: 2 }] });
    const again = await postOrder({ key, items: [{ ticket_type_id: TT.rockGold, qty: 2 }] });

    assert.equal(first.statusCode, 201);
    assert.equal(again.statusCode, 200);
    assert.equal(again.headers["idempotent-replayed"], "true");
    assert.equal(again.json().order.id, first.json().order.id);
    assert.equal(await soldQty(TT.rockGold), 2);
  });

  it("cùng mã nhưng KHÁC nội dung -> 422", async () => {
    const key = randomUUID();
    await postOrder({ key, items: [{ ticket_type_id: TT.rockGold, qty: 2 }] });
    const res = await postOrder({ key, items: [{ ticket_type_id: TT.rockGold, qty: 5 }] });
    assert.equal(res.statusCode, 422);
    assert.equal(res.json().error.code, "IDEMPOTENCY_KEY_REUSED");
    assert.equal(await soldQty(TT.rockGold), 2);
  });

  it("đổi thứ tự các dòng vé vẫn nhận ra là cùng một yêu cầu", async () => {
    const key = randomUUID();
    const a = await postOrder({ key, items: [{ ticket_type_id: TT.rockSilver, qty: 1 }, { ticket_type_id: TT.rockGold, qty: 1 }] });
    const b = await postOrder({ key, items: [{ ticket_type_id: TT.rockGold, qty: 1 }, { ticket_type_id: TT.rockSilver, qty: 1 }] });
    assert.equal(a.statusCode, 201);
    assert.equal(b.statusCode, 200);
    assert.equal(b.json().order.id, a.json().order.id);
  });

  it("mã chỉ cần duy nhất trong từng user: user khác dùng trùng mã vẫn tạo đơn riêng", async () => {
    const key = "shared-key-123";
    const u7 = await postOrder({ user: 7, key, items: [{ ticket_type_id: TT.rockGold, qty: 1 }] });
    const u8 = await postOrder({ user: 8, key, items: [{ ticket_type_id: TT.rockGold, qty: 1 }] });
    assert.equal(u7.statusCode, 201);
    assert.equal(u8.statusCode, 201);
    assert.notEqual(u8.json().order.id, u7.json().order.id);
  });
});

// ---------------------------------------------------------------------------
describe("Đầu vào sai", () => {
  const cases: [string, Parameters<typeof postOrder>[0], number, string][] = [
    ["chưa đăng nhập (không có cookie)", { user: null, items: [{ ticket_type_id: 2, qty: 1 }] }, 401, "UNAUTHENTICATED"],
    ["thiếu Idempotency-Key", { key: null, items: [{ ticket_type_id: 2, qty: 1 }] }, 400, "INVALID_IDEMPOTENCY_KEY"],
    ["Idempotency-Key quá ngắn", { key: "abc", items: [{ ticket_type_id: 2, qty: 1 }] }, 400, "INVALID_IDEMPOTENCY_KEY"],
    ["qty = 0", { items: [{ ticket_type_id: 2, qty: 0 }] }, 400, "VALIDATION_ERROR"],
    ["qty = 11", { items: [{ ticket_type_id: 2, qty: 11 }] }, 400, "VALIDATION_ERROR"],
    ["items rỗng", { items: [] }, 400, "VALIDATION_ERROR"],
    ["thiếu items", { body: {} }, 400, "VALIDATION_ERROR"],
    ["tổng 12 vé", { items: [{ ticket_type_id: 2, qty: 7 }, { ticket_type_id: 3, qty: 5 }] }, 400, "TOO_MANY_TICKETS"],
    ["một loại vé 2 dòng", { items: [{ ticket_type_id: 2, qty: 1 }, { ticket_type_id: 2, qty: 1 }] }, 400, "DUPLICATE_TICKET_TYPE"],
  ];
  for (const [label, opts, status, code] of cases) {
    it(`${label} -> ${status} ${code}`, async () => {
      const res = await postOrder(opts);
      assert.equal(res.statusCode, status);
      assert.equal(res.json().error.code, code);
    });
  }
});

// ---------------------------------------------------------------------------
describe("Quy tắc nghiệp vụ", () => {
  it("vé của sự kiện nháp và loại vé không tồn tại -> cùng 404", async () => {
    const draft = await postOrder({ items: [{ ticket_type_id: TT.draftPremium, qty: 1 }] });
    const missing = await postOrder({ items: [{ ticket_type_id: 999, qty: 1 }] });
    assert.equal(draft.statusCode, 404);
    assert.equal(missing.statusCode, 404);
    assert.equal(draft.json().error.code, "TICKET_TYPE_NOT_FOUND");
  });

  it("trộn vé của 2 sự kiện -> 400, và vé đã trừ được HOÀN LẠI", async () => {
    const res = await postOrder({
      items: [{ ticket_type_id: TT.rockPremium, qty: 1 }, { ticket_type_id: TT.acousticPremium, qty: 1 }],
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, "MIXED_EVENTS");
    assert.equal(await soldQty(TT.rockPremium), 0);
    assert.equal(await soldQty(TT.acousticPremium), 0);
  });

  it("hết vé -> 409 SOLD_OUT", async () => {
    await setTotalQty(TT.rockPremium, 3);
    assert.equal((await postOrder({ items: [{ ticket_type_id: TT.rockPremium, qty: 3 }] })).statusCode, 201);
    const res = await postOrder({ items: [{ ticket_type_id: TT.rockPremium, qty: 1 }] });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, "SOLD_OUT");
  });

  it("một dòng hết vé -> cả đơn bị hủy, dòng còn vé KHÔNG bị trừ oan", async () => {
    await setTotalQty(TT.rockPremium, 0);
    const res = await postOrder({
      items: [{ ticket_type_id: TT.rockGold, qty: 1 }, { ticket_type_id: TT.rockPremium, qty: 1 }],
    });
    assert.equal(res.statusCode, 409);
    assert.equal(await soldQty(TT.rockGold), 0);
  });
});

// ---------------------------------------------------------------------------
describe("Giới hạn số đơn đang giữ chỗ mỗi người (tối đa 2 trong test)", () => {
  const gold = (qty = 1) => [{ ticket_type_id: TT.rockGold, qty }];

  it("2 đơn đầu được, đơn thứ 3 -> 409 TOO_MANY_ACTIVE_HOLDS, không trừ vé", async () => {
    assert.equal((await postOrder({ items: gold() })).statusCode, 201);
    assert.equal((await postOrder({ items: gold() })).statusCode, 201);
    const third = await postOrder({ items: gold() });
    assert.equal(third.statusCode, 409);
    assert.equal(third.json().error.code, "TOO_MANY_ACTIVE_HOLDS");
    assert.equal(await soldQty(TT.rockGold), 2);
  });

  it("đơn đã hết hạn hoặc đã thanh toán KHÔNG bị tính", async () => {
    const a = (await postOrder({ items: gold() })).json().order.id;
    const b = (await postOrder({ items: gold() })).json().order.id;
    // Giả lập: đơn a quá hạn (worker phase 4 chưa kịp chạy), đơn b đã trả tiền
    await adminPool.query(
      "UPDATE orders SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes' WHERE id = $1",
      [a],
    );
    await adminPool.query("UPDATE orders SET status = 'paid', paid_at = now() WHERE id = $1", [b]);

    assert.equal((await postOrder({ items: gold() })).statusCode, 201);
  });

  it("giới hạn tính riêng từng người: user 7 đầy, user 8 vẫn mua được", async () => {
    await postOrder({ user: 7, items: gold() });
    await postOrder({ user: 7, items: gold() });
    assert.equal((await postOrder({ user: 7, items: gold() })).statusCode, 409);
    assert.equal((await postOrder({ user: 8, items: gold() })).statusCode, 201);
  });

  it("đã đủ 2 đơn nhưng gửi lại MÃ CŨ -> vẫn nhận lại đơn cũ (200), không bị 409", async () => {
    const key = randomUUID();
    await postOrder({ key, items: gold() });
    await postOrder({ items: gold() });
    const again = await postOrder({ key, items: gold() });
    assert.equal(again.statusCode, 200);
  });

  it("BOT: 1 người gửi 10 request song song, mỗi cái 1 mã -> đúng 2 đơn được tạo", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => postOrder({ user: 900, items: gold(2) })));
    const codes = results.map((r) => r.statusCode);
    assert.equal(codes.filter((c) => c === 201).length, 2);
    assert.equal(codes.filter((c) => c === 409).length, 8);
    assert.equal(await soldQty(TT.rockGold), 4);
  });

  it("đang giữ 1 đơn, bấm 10 lần song song CÙNG mã -> 1 đơn mới + 9 lần nhận lại, không có 409", async () => {
    await postOrder({ user: 901, items: gold() });
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => postOrder({ user: 901, key, items: gold(2) })),
    );
    const codes = results.map((r) => r.statusCode);
    assert.equal(codes.filter((c) => c === 201).length, 1);
    assert.equal(codes.filter((c) => c === 200).length, 9);
    assert.equal(await soldQty(TT.rockGold), 3);
  });
});

// ---------------------------------------------------------------------------
describe("Xem đơn (chống IDOR)", () => {
  it("chủ đơn xem được; người khác nhận 404 giống đơn không tồn tại", async () => {
    const created = await postOrder({ user: 7, items: [{ ticket_type_id: TT.rockGold, qty: 1 }] });
    const id = created.json().order.id;

    const mine = await getOrder(7, id);
    const someoneElse = await getOrder(8, id);
    const missing = await getOrder(7, 999_999);

    assert.equal(mine.statusCode, 200);
    assert.equal(mine.json().order.id, id);
    assert.equal(someoneElse.statusCode, 404);
    assert.deepEqual(withoutRequestId(someoneElse.json()), withoutRequestId(missing.json()));
  });
});

// ---------------------------------------------------------------------------
describe("Tranh mua cùng lúc", () => {
  it("100 người cùng lúc tranh 10 vé -> đúng 10 người được, không bán dư", async () => {
    await setTotalQty(TT.rockPremium, 10);

    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        postOrder({ user: 1000 + i, items: [{ ticket_type_id: TT.rockPremium, qty: 1 }] }),
      ),
    );
    const codes = results.map((r) => r.statusCode);

    assert.equal(codes.filter((c) => c === 201).length, 10);
    assert.equal(codes.filter((c) => c === 409).length, 90);
    assert.equal(await soldQty(TT.rockPremium), 10);
  });

  it("1 người bấm 20 lần cùng lúc, cùng mã -> đúng 1 đơn, các lần còn lại nhận lại đơn đó", async () => {
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => postOrder({ user: 500, key, items: [{ ticket_type_id: TT.rockGold, qty: 2 }] })),
    );
    const codes = results.map((r) => r.statusCode);

    assert.equal(codes.filter((c) => c === 201).length, 1);
    assert.equal(codes.filter((c) => c === 200).length, 19);
    assert.equal(new Set(results.map((r) => r.json().order.id)).size, 1);
    assert.equal(await soldQty(TT.rockGold), 2);
  });

  it("100 đơn chéo thứ tự [Silver,Standard] và [Standard,Silver] -> không deadlock", async () => {
    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        postOrder({
          user: 2000 + i,
          items:
            i % 2 === 0
              ? [{ ticket_type_id: TT.rockSilver, qty: 1 }, { ticket_type_id: TT.rockStandard, qty: 1 }]
              : [{ ticket_type_id: TT.rockStandard, qty: 1 }, { ticket_type_id: TT.rockSilver, qty: 1 }],
        }),
      ),
    );
    assert.deepEqual([...new Set(results.map((r) => r.statusCode))], [201]);
    assert.equal(await soldQty(TT.rockSilver), 100);
    assert.equal(await soldQty(TT.rockStandard), 100);
  });
});

// ---------------------------------------------------------------------------
describe("Sự kiện đã diễn ra (sự kiện 1 = Rock Night, 3 = nháp)", () => {
  it("mua vé -> 409 EVENT_ALREADY_STARTED, KHÔNG trừ vé, KHÔNG tạo đơn", async () => {
    await setEventStart(1, -1);
    const res = await postOrder({ items: [{ ticket_type_id: TT.rockGold, qty: 2 }] });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, "EVENT_ALREADY_STARTED");
    assert.equal(await soldQty(TT.rockGold), 0);
    assert.equal(await orderCount(), 0);
  });

  it("đã diễn ra VÀ hết vé -> báo đã diễn ra (lý do gốc), không phải SOLD_OUT", async () => {
    await setTotalQty(TT.rockGold, 0);
    await setEventStart(1, -1);
    const res = await postOrder({ items: [{ ticket_type_id: TT.rockGold, qty: 1 }] });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, "EVENT_ALREADY_STARTED");
  });

  it("sự kiện NHÁP đã qua -> vẫn 404 như không tồn tại (không lộ nháp)", async () => {
    await setEventStart(3, -1);
    const res = await postOrder({ items: [{ ticket_type_id: TT.draftPremium, qty: 1 }] });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error.code, "TICKET_TYPE_NOT_FOUND");
  });

  it("dòng đầu ĐÃ trừ vé, dòng sau thuộc sự kiện đã qua -> cả đơn hủy, vé dòng đầu được HOÀN LẠI", async () => {
    await setEventStart(2, -1); // Acoustic (vé id 5) đã diễn ra, Rock (vé id 2) vẫn bán
    const res = await postOrder({
      items: [{ ticket_type_id: TT.acousticPremium, qty: 1 }, { ticket_type_id: TT.rockGold, qty: 1 }],
    });
    // Sắp theo id tăng dần: vé 2 (Rock) bị TRỪ trước, tới vé 5 (Acoustic) mới thấy đã diễn ra
    // -> ném lỗi -> ROLLBACK -> vé 2 phải trở về 0
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, "EVENT_ALREADY_STARTED");
    assert.equal(await soldQty(TT.rockGold), 0);
    assert.equal(await orderCount(), 0);
  });

  it("20 người mua song song sự kiện đã qua -> tất cả 409, không trừ vé nào", async () => {
    await setEventStart(1, -1);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => postOrder({ user: 1000 + i, items: [{ ticket_type_id: TT.rockGold, qty: 1 }] })),
    );
    assert.deepEqual(new Set(results.map((r) => r.statusCode)), new Set([409]));
    assert.equal(await soldQty(TT.rockGold), 0);
    assert.equal(await orderCount(), 0);
  });

  it("sự kiện CÒN 1 giờ nữa mới bắt đầu -> vẫn mua được", async () => {
    await setEventStart(1, 1);
    const res = await postOrder({ items: [{ ticket_type_id: TT.rockGold, qty: 1 }] });
    assert.equal(res.statusCode, 201);
    assert.equal(await soldQty(TT.rockGold), 1);
  });

  it("đơn tạo TRƯỚC giờ bắt đầu, gửi lại cùng mã SAU giờ bắt đầu -> 200 trả đơn cũ", async () => {
    const key = randomUUID();
    const first = await postOrder({ key, items: [{ ticket_type_id: TT.rockGold, qty: 1 }] });
    assert.equal(first.statusCode, 201);
    await setEventStart(1, -1);
    const again = await postOrder({ key, items: [{ ticket_type_id: TT.rockGold, qty: 1 }] });
    assert.equal(again.statusCode, 200); // đơn đã có từ trước, gửi lại không tạo gì mới
    assert.equal(again.json().order.id, first.json().order.id);
    assert.equal(await soldQty(TT.rockGold), 1);
  });
});
