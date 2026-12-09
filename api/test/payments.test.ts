import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Thanh toán (phase 3): POST /api/orders/:id/pay và GET /api/tickets.
// Sau MỖI test kiểm tra bất biến: sold_qty khớp đơn; đơn paid <=> đúng 1 payment succeeded;
// số vé = qty; và cổng KHÔNG BAO GIỜ trừ tiền nhiều hơn số payment đã/đang thành công.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
import type { ChargeRequest, ChargeResult, PaymentGateway } from "../src/payments/gateway.ts";
import {
  adminPool,
  closeAll,
  findInconsistentTicketTypes,
  findPaymentInconsistencies,
  resetData,
  setupTestDatabase,
  TT,
} from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";

// Bọc cổng giả: đếm số lần bị gọi, và cho test chen một việc vào GIỮA lúc cổng đang xử lý
class SpyGateway implements PaymentGateway {
  readonly provider = "fake";
  readonly inner = new FakeGateway({ latencyMs: 5 });
  calls = 0;
  duringCharge: (() => Promise<void>) | null = null;

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    this.calls++;
    if (this.duringCharge) await this.duringCharge();
    return this.inner.charge(request);
  }
  retrieve(key: string) {
    return this.inner.retrieve(key);
  }
  cancel(key: string) {
    return this.inner.cancel(key);
  }
  captured() {
    return this.inner.capturedCharges().length;
  }
}

let app: FastifyInstance;
let gateway: SpyGateway;

before(async () => {
  await setupTestDatabase();
});
beforeEach(async () => {
  await resetData();
  gateway = new SpyGateway();
  app = await buildApp({ logger: false, paymentGateway: gateway });
});
afterEach(async () => {
  assert.deepEqual(await findInconsistentTicketTypes(), [], "sold_qty lệch với order_items");
  assert.deepEqual(await findPaymentInconsistencies(), [], "dữ liệu thanh toán không nhất quán");
  // (11) Không bao giờ trừ tiền 2 lần: số khoản bị trừ <= số payment succeeded + processing
  const { rows } = await adminPool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM payments WHERE status IN ('succeeded', 'processing')",
  );
  assert.ok(gateway.captured() <= (rows[0]?.n ?? 0), "cổng đã trừ tiền nhiều hơn số payment");
  await app.close();
});
after(() => closeAll());

// ---------------------------------------------------------------------------
type Item = { ticket_type_id: number; qty: number };

async function holdOrder(user = 7, items: Item[] = [{ ticket_type_id: TT.rockGold, qty: 2 }]): Promise<number> {
  const res = await app.inject({
    method: "POST",
    url: "/api/orders",
    headers: { ...(await asUser(user)), "idempotency-key": randomUUID() },
    payload: { items },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().order.id;
}

async function pay(orderId: number, opts: { user?: number; key?: string | null; method?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { ...(await asUser(opts.user ?? 7)) };
  if (opts.key !== null) headers["idempotency-key"] = opts.key ?? randomUUID();
  return app.inject({
    method: "POST",
    url: `/api/orders/${orderId}/pay`,
    headers,
    payload: opts.body ?? { payment_method: opts.method ?? PM.success },
  });
}

async function paymentsOf(orderId: number) {
  const { rows } = await adminPool.query<{ status: string; failure_code: string | null }>(
    "SELECT status, failure_code FROM payments WHERE order_id = $1 ORDER BY id",
    [orderId],
  );
  return rows;
}

async function orderStatus(orderId: number): Promise<string> {
  const { rows } = await adminPool.query<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]);
  return rows[0]?.status ?? "missing";
}

// ---------------------------------------------------------------------------
describe("Thanh toán thành công", () => {
  it("201: đơn paid, payment succeeded, xuất đúng 2 vé, tiền bị trừ đúng tổng đơn", async () => {
    const orderId = await holdOrder();
    const res = await pay(orderId);
    assert.equal(res.statusCode, 201, res.body);
    const body = res.json();

    assert.equal(body.order.status, "paid");
    assert.equal(body.payment.status, "succeeded");
    assert.equal(body.payment.amount, 2_000_000);
    assert.equal(body.payment.currency, "VND");
    assert.equal(body.tickets.length, 2);
    for (const t of body.tickets) {
      assert.match(t.code, /^[A-Za-z0-9_-]{22}$/);
      assert.equal(t.status, "issued");
      assert.equal(t.ticket_type_name, "Gold");
      assert.equal(t.event_name, "Rock Night 2026");
    }
    assert.notEqual(body.tickets[0].code, body.tickets[1].code);

    assert.equal(gateway.captured(), 1);
    assert.equal(gateway.inner.capturedCharges()[0]?.amount, 2_000_000);
    assert.equal(gateway.inner.capturedCharges()[0]?.reference, `order_${orderId}`);
  });

  it("đơn nhiều loại vé: mỗi đơn vị qty một tấm vé", async () => {
    const orderId = await holdOrder(7, [
      { ticket_type_id: TT.rockPremium, qty: 1 },
      { ticket_type_id: TT.rockSilver, qty: 3 },
    ]);
    const res = await pay(orderId);
    assert.equal(res.statusCode, 201);
    const names = res.json().tickets.map((t: { ticket_type_name: string }) => t.ticket_type_name);
    assert.deepEqual(names, ["Premium", "Silver", "Silver", "Silver"]);
    assert.equal(res.json().payment.amount, 2_000_000 + 3 * 500_000);
  });

  it("không lộ trường nội bộ (provider_ref, idempotency_key, request_hash)", async () => {
    const res = await pay(await holdOrder());
    assert.doesNotMatch(res.body, /provider_ref|idempotency_key|request_hash|user_id/);
    assert.deepEqual(Object.keys(res.json().payment).sort(), [
      "amount",
      "completed_at",
      "created_at",
      "currency",
      "failure_code",
      "id",
      "provider",
      "status",
    ]);
  });

  it("client gửi kèm số tiền -> bị bỏ qua, vẫn trừ đúng tổng đơn", async () => {
    const res = await pay(await holdOrder(), { body: { payment_method: PM.success, amount: 1 } });
    // additionalProperties: false -> trường lạ bị loại khỏi body trước khi tới code
    assert.equal(res.statusCode, 201);
    assert.equal(gateway.inner.capturedCharges()[0]?.amount, 2_000_000);
  });
});

describe("Chống trả tiền 2 lần (Idempotency-Key)", () => {
  it("gửi lại cùng mã: 200, đúng vé cũ, KHÔNG gọi cổng lần 2", async () => {
    const orderId = await holdOrder();
    const key = randomUUID();
    const first = await pay(orderId, { key });
    const again = await pay(orderId, { key });
    assert.equal(again.statusCode, 200);
    assert.equal(again.headers["idempotent-replayed"], "true");
    assert.deepEqual(again.json().tickets, first.json().tickets);
    assert.equal(gateway.calls, 1);
    assert.equal(gateway.captured(), 1);
  });

  it("đơn đã trả, bấm thanh toán với mã MỚI: 409 ORDER_ALREADY_PAID, không trừ tiền", async () => {
    const orderId = await holdOrder();
    await pay(orderId);
    const res = await pay(orderId);
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, "ORDER_ALREADY_PAID");
    assert.equal(gateway.captured(), 1);
  });

  it("cùng mã nhưng đổi phương thức, hoặc dùng cho đơn khác: 422", async () => {
    const a = await holdOrder(7);
    const b = await holdOrder(7);
    const key = randomUUID();
    await pay(a, { key, method: PM.declined });
    const otherMethod = await pay(a, { key, method: PM.success });
    const otherOrder = await pay(b, { key, method: PM.declined });
    assert.equal(otherMethod.statusCode, 422);
    assert.equal(otherOrder.statusCode, 422);
    assert.equal(otherOrder.json().error.code, "IDEMPOTENCY_KEY_REUSED");
  });

  it("20 request song song CÙNG mã: đúng 1 lần trừ tiền, 1 bộ vé; một 201, còn lại 200", async () => {
    const orderId = await holdOrder();
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 20 }, () => pay(orderId, { key })));
    const codes = results.map((r) => r.statusCode).sort();
    assert.deepEqual(new Set(codes), new Set([200, 201]), JSON.stringify(results.map((r) => r.body)));
    assert.equal(codes.filter((c) => c === 201).length, 1);
    assert.equal(gateway.captured(), 1);
    assert.deepEqual(await paymentsOf(orderId), [{ status: "succeeded", failure_code: null }]);
  });

  it("20 request song song KHÁC mã: đúng 1 thành công, còn lại 409, tiền chỉ bị trừ 1 lần", async () => {
    const orderId = await holdOrder();
    const results = await Promise.all(Array.from({ length: 20 }, () => pay(orderId)));
    const ok = results.filter((r) => r.statusCode === 201);
    const conflicts = results.filter((r) => r.statusCode === 409);
    assert.equal(ok.length, 1);
    assert.equal(conflicts.length, 19);
    for (const r of conflicts) {
      assert.ok(["PAYMENT_IN_PROGRESS", "ORDER_ALREADY_PAID"].includes(r.json().error.code));
    }
    assert.equal(gateway.captured(), 1);
    assert.equal(gateway.calls, 1, "chỉ request thắng mới được gọi cổng");
  });
});

describe("Thanh toán thất bại (402)", () => {
  for (const [method, code] of [
    [PM.declined, "CARD_DECLINED"],
    [PM.insufficientFunds, "INSUFFICIENT_FUNDS"],
    ["pm_khong_ton_tai", "PAYMENT_METHOD_INVALID"],
  ] as const) {
    it(`${method} -> 402 ${code}, đơn vẫn giữ chỗ, không xuất vé`, async () => {
      const orderId = await holdOrder();
      const res = await pay(orderId, { method });
      assert.equal(res.statusCode, 402);
      assert.equal(res.json().error.code, code);
      assert.equal(await orderStatus(orderId), "held");
      assert.equal(gateway.captured(), 0);
    });
  }

  it("thất bại rồi thử lại bằng mã MỚI: thành công; lịch sử giữ cả 2 lần", async () => {
    const orderId = await holdOrder();
    await pay(orderId, { method: PM.declined });
    const retry = await pay(orderId, { method: PM.success });
    assert.equal(retry.statusCode, 201);
    assert.deepEqual(await paymentsOf(orderId), [
      { status: "failed", failure_code: "card_declined" },
      { status: "succeeded", failure_code: null },
    ]);
  });

  it("gửi lại CÙNG mã của lần thất bại: nhận lại đúng lỗi cũ, KHÔNG gọi cổng lần 2", async () => {
    const orderId = await holdOrder();
    const key = randomUUID();
    await pay(orderId, { key, method: PM.declined });
    const again = await pay(orderId, { key, method: PM.declined });
    assert.equal(again.statusCode, 402);
    assert.equal(again.json().error.code, "CARD_DECLINED");
    assert.equal(gateway.calls, 1);
  });
});

describe("Không biết kết quả (202) và tự chữa khi hỏi lại", () => {
  it("★ cổng ĐÃ trừ tiền nhưng mất câu trả lời: 202 -> hỏi lại cùng mã -> 200 paid, chỉ trừ 1 lần", async () => {
    const orderId = await holdOrder();
    const key = randomUUID();

    const first = await pay(orderId, { key, method: PM.timeoutAfterCharge });
    assert.equal(first.statusCode, 202);
    assert.equal(first.json().payment.status, "processing");
    assert.equal(first.json().order.status, "held");
    assert.deepEqual(first.json().tickets, []);
    assert.equal(gateway.captured(), 1, "tiền đã bị trừ dù server chưa biết");

    const again = await pay(orderId, { key, method: PM.timeoutAfterCharge });
    assert.equal(again.statusCode, 200);
    assert.equal(again.json().order.status, "paid");
    assert.equal(again.json().tickets.length, 2);
    assert.equal(gateway.captured(), 1, "hỏi lại KHÔNG trừ tiền lần 2");
  });

  it("mất kết nối tới cổng: 202 processing; thanh toán bằng mã khác trong lúc đó -> 409 PAYMENT_IN_PROGRESS", async () => {
    const orderId = await holdOrder();
    const first = await pay(orderId, { method: PM.networkError });
    assert.equal(first.statusCode, 202);
    assert.equal(gateway.captured(), 0);

    const other = await pay(orderId, { method: PM.success });
    assert.equal(other.statusCode, 409);
    assert.equal(other.json().error.code, "PAYMENT_IN_PROGRESS");
    assert.equal(gateway.captured(), 0);
  });
});

describe("Trạng thái đơn và quyền", () => {
  it("đơn của người khác hoặc không tồn tại: cùng 404, không gọi cổng", async () => {
    const orderId = await holdOrder(7);
    const someoneElse = await pay(orderId, { user: 8 });
    const missing = await pay(999_999);
    assert.equal(someoneElse.statusCode, 404);
    assert.equal(missing.statusCode, 404);
    assert.equal(someoneElse.json().error.code, missing.json().error.code);
    assert.equal(gateway.calls, 0);
  });

  it("đơn đã hết hạn giữ chỗ: 409 ORDER_EXPIRED, không gọi cổng", async () => {
    const orderId = await holdOrder();
    await adminPool.query(
      "UPDATE orders SET created_at = now() - interval '1 hour', expires_at = now() - interval '1 minute' WHERE id = $1",
      [orderId],
    );
    const res = await pay(orderId);
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, "ORDER_EXPIRED");
    assert.equal(gateway.calls, 0);
  });

  it("bắt đầu thanh toán TRƯỚC hạn, kết quả về SAU hạn: vẫn hoàn tất (tiền đã trừ thì phải giao vé)", async () => {
    const orderId = await holdOrder();
    // Đúng lúc cổng đang xử lý thì đơn hết hạn
    gateway.duringCharge = async () => {
      await adminPool.query(
        "UPDATE orders SET created_at = now() - interval '1 hour', expires_at = now() - interval '1 second' WHERE id = $1",
        [orderId],
      );
    };
    const res = await pay(orderId);
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().order.status, "paid");
  });

  it("chưa đăng nhập: 401; thiếu Idempotency-Key: 400; body sai: 400 — đều không gọi cổng", async () => {
    const orderId = await holdOrder();
    const noUser = await app.inject({
      method: "POST",
      url: `/api/orders/${orderId}/pay`,
      headers: { "idempotency-key": randomUUID() },
      payload: { payment_method: PM.success },
    });
    const noKey = await pay(orderId, { key: null });
    const badBody = await pay(orderId, { body: { payment_method: "4111 1111 1111 1111" } }); // số thẻ!
    assert.deepEqual([noUser.statusCode, noKey.statusCode, badBody.statusCode], [401, 400, 400]);
    assert.equal(gateway.calls, 0);
  });
});

describe("GET /api/tickets", () => {
  it("chỉ thấy vé của mình", async () => {
    await pay(await holdOrder(7));
    await pay(await holdOrder(8, [{ ticket_type_id: TT.acousticPremium, qty: 1 }]), { user: 8 });

    const mine = await app.inject({ method: "GET", url: "/api/tickets", headers: await asUser(7) });
    const theirs = await app.inject({ method: "GET", url: "/api/tickets", headers: await asUser(8) });
    const nobody = await app.inject({ method: "GET", url: "/api/tickets", headers: await asUser(9) });

    assert.equal(mine.json().tickets.length, 2);
    assert.equal(theirs.json().tickets.length, 1);
    assert.equal(theirs.json().tickets[0].event_name, "Acoustic Chill");
    assert.deepEqual(nobody.json().tickets, []);
  });

  it("đơn chưa trả tiền thì chưa có vé", async () => {
    await holdOrder(7);
    const res = await app.inject({ method: "GET", url: "/api/tickets", headers: await asUser(7) });
    assert.deepEqual(res.json().tickets, []);
  });

  it("chưa đăng nhập: 401", async () => {
    const res = await app.inject({ method: "GET", url: "/api/tickets" });
    assert.equal(res.statusCode, 401);
  });
});
