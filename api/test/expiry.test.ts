import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Phase 4: nhả vé của đơn giữ chỗ quá hạn (releaseExpiredHolds).
// Sau MỖI test kiểm tra bất biến: sold_qty = tổng qty của đơn held + paid; dữ liệu thanh toán
// nhất quán; cổng không trừ tiền nhiều hơn số payment succeeded + processing.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
import type { ChargeRequest, ChargeResult, PaymentGateway } from "../src/payments/gateway.ts";
import { releaseExpiredHolds } from "../src/services/expiry.ts";
import {
  adminPool,
  closeAll,
  findInconsistentTicketTypes,
  findPaymentInconsistencies,
  resetData,
  setupTestDatabase,
  soldQty,
  TT,
} from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";

// Cổng giả cho phép chen một việc vào GIỮA lúc đang trừ tiền (giả lập worker chạy đúng lúc đó)
class SpyGateway implements PaymentGateway {
  readonly provider = "fake";
  readonly inner = new FakeGateway({ latencyMs: 5 });
  duringCharge: (() => Promise<void>) | null = null;

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    if (this.duringCharge) await this.duringCharge();
    return this.inner.charge(request);
  }
  retrieve(key: string) {
    return this.inner.retrieve(key);
  }
  cancel(key: string) {
    return this.inner.cancel(key);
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
  assert.deepEqual(await findInconsistentTicketTypes(), [], "sold_qty lệch với các đơn held + paid");
  assert.deepEqual(await findPaymentInconsistencies(), [], "dữ liệu thanh toán không nhất quán");
  const { rows } = await adminPool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM payments WHERE status IN ('succeeded', 'processing')",
  );
  assert.ok(gateway.inner.capturedCharges().length <= (rows[0]?.n ?? 0), "cổng đã trừ tiền nhiều hơn số payment");
  await app.close();
});
after(() => closeAll());

// ---------------------------------------------------------------------------
type Item = { ticket_type_id: number; qty: number };
const gold = (qty = 2): Item[] => [{ ticket_type_id: TT.rockGold, qty }];

async function postOrder(user: number, items: Item[], key: string = randomUUID()) {
  return app.inject({
    method: "POST",
    url: "/api/orders",
    headers: { ...(await asUser(user)), "idempotency-key": key },
    payload: { items },
  });
}

async function hold(user = 7, items: Item[] = gold()): Promise<number> {
  const res = await postOrder(user, items);
  assert.equal(res.statusCode, 201, res.body);
  return res.json().order.id;
}

async function pay(orderId: number, user = 7, method: string = PM.success) {
  return app.inject({
    method: "POST",
    url: `/api/orders/${orderId}/pay`,
    headers: { ...(await asUser(user)), "idempotency-key": randomUUID() },
    payload: { payment_method: method },
  });
}

// Giả lập đơn đã quá hạn giữ chỗ (lùi cả created_at để giữ CHECK expires_at > created_at)
async function backdate(...orderIds: number[]) {
  await adminPool.query(
    `UPDATE orders SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes'
      WHERE id = ANY($1::bigint[])`,
    [orderIds],
  );
}

async function statusOf(orderId: number): Promise<string> {
  const { rows } = await adminPool.query<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]);
  return rows[0]?.status ?? "missing";
}

async function setTotalQty(ticketTypeId: number, total: number) {
  await adminPool.query("UPDATE ticket_types SET total_qty = $2 WHERE id = $1", [ticketTypeId, total]);
}

// ---------------------------------------------------------------------------
describe("Nhả vé đơn quá hạn", () => {
  it("đơn quá hạn -> expired, trả đúng số vé từng loại", async () => {
    const id = await hold(7, [
      { ticket_type_id: TT.rockGold, qty: 2 },
      { ticket_type_id: TT.rockSilver, qty: 3 },
    ]);
    await backdate(id);

    const result = await releaseExpiredHolds(100);

    assert.deepEqual(result.expiredOrderIds, [id]);
    assert.deepEqual(result.released, [
      { ticket_type_id: TT.rockGold, qty: 2 },
      { ticket_type_id: TT.rockSilver, qty: 3 },
    ]);
    assert.equal(await statusOf(id), "expired");
    assert.equal(await soldQty(TT.rockGold), 0);
    assert.equal(await soldQty(TT.rockSilver), 0);
  });

  it("không đụng đơn chưa hết hạn và đơn đã thanh toán (kể cả khi expires_at đã qua)", async () => {
    const fresh = await hold(7);
    const paid = await hold(8);
    assert.equal((await pay(paid, 8)).statusCode, 201);
    await backdate(paid);

    const result = await releaseExpiredHolds(100);

    assert.deepEqual(result, { expiredOrderIds: [], released: [] });
    assert.equal(await statusOf(fresh), "held");
    assert.equal(await statusOf(paid), "paid");
    assert.equal(await soldQty(TT.rockGold), 4);
  });

  it("vé được nhả thì người khác mua được ngay", async () => {
    await setTotalQty(TT.rockPremium, 3);
    const id = await hold(7, [{ ticket_type_id: TT.rockPremium, qty: 3 }]);
    const blocked = await postOrder(8, [{ ticket_type_id: TT.rockPremium, qty: 1 }]);
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().error.code, "SOLD_OUT");

    await backdate(id);
    await releaseExpiredHolds(100);

    assert.equal((await postOrder(8, [{ ticket_type_id: TT.rockPremium, qty: 3 }])).statusCode, 201);
    assert.equal(await soldQty(TT.rockPremium), 3);
  });

  it("đơn đã nhả: thanh toán -> 409 ORDER_EXPIRED; gửi lại cùng mã giữ chỗ -> 200 đơn cũ (expired), không giữ lại vé", async () => {
    const key = randomUUID();
    const first = await postOrder(7, gold(), key);
    const id = first.json().order.id;
    await backdate(id);
    await releaseExpiredHolds(100);

    const payRes = await pay(id);
    assert.equal(payRes.statusCode, 409);
    assert.equal(payRes.json().error.code, "ORDER_EXPIRED");

    const replay = await postOrder(7, gold(), key);
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.json().order.status, "expired");
    assert.equal(await soldQty(TT.rockGold), 0);
  });
});

describe("Theo lô và nhiều worker cùng lúc", () => {
  it("batchSize giới hạn số đơn mỗi lượt, gọi tiếp tới khi hết", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 5; i++) ids.push(await hold(1000 + i));
    await backdate(...ids);

    const sizes: number[] = [];
    for (let i = 0; i < 4; i++) sizes.push((await releaseExpiredHolds(2)).expiredOrderIds.length);

    assert.deepEqual(sizes, [2, 2, 1, 0]);
    assert.equal(await soldQty(TT.rockGold), 0);
  });

  it("10 worker song song, 30 đơn quá hạn: mỗi đơn được nhả ĐÚNG MỘT lần", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 30; i++) ids.push(await hold(2000 + i, gold(1)));
    await backdate(...ids);

    // Mỗi worker lặp tới khi hết việc, giống vòng lặp thật
    const worker = async () => {
      const mine: number[] = [];
      for (;;) {
        const { expiredOrderIds } = await releaseExpiredHolds(4);
        if (expiredOrderIds.length === 0) return mine;
        mine.push(...expiredOrderIds);
      }
    };
    const perWorker = await Promise.all(Array.from({ length: 10 }, worker));
    const all = perWorker.flat().sort((a, b) => a - b);

    assert.deepEqual(all, [...ids].sort((a, b) => a - b), "có đơn bị nhả 2 lần hoặc bị bỏ sót");
    assert.equal(await soldQty(TT.rockGold), 0);
  });

  it("worker và thanh toán cùng lúc trên 10 đơn vừa quá hạn: không đơn nào được trả tiền", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push(await hold(3000 + i, gold(1)));
    await backdate(...ids);

    const [payResults] = await Promise.all([
      Promise.all(ids.map((id, i) => pay(id, 3000 + i))),
      Promise.all(Array.from({ length: 3 }, () => releaseExpiredHolds(4))),
    ]);
    for (let i = 0; i < 3; i++) await releaseExpiredHolds(100); // dọn phần còn lại

    assert.deepEqual(
      payResults.map((r) => r.json().error?.code),
      ids.map(() => "ORDER_EXPIRED"),
    );
    const { rows } = await adminPool.query<{ n: number }>("SELECT count(*)::int AS n FROM payments");
    assert.equal(rows[0]?.n, 0, "không được tạo payment cho đơn quá hạn");
    for (const id of ids) assert.equal(await statusOf(id), "expired");
  });
});

describe("Đơn đang thanh toán (payment processing)", () => {
  it("đơn có payment processing đã quá hạn: worker KHÔNG nhả", async () => {
    const id = await hold();
    assert.equal((await pay(id, 7, PM.networkError)).statusCode, 202); // kết quả chưa rõ
    await backdate(id);

    const result = await releaseExpiredHolds(100);

    assert.deepEqual(result.expiredOrderIds, []);
    assert.equal(await statusOf(id), "held");
    assert.equal(await soldQty(TT.rockGold), 2);
  });

  it("đơn kẹt processing không làm worker 'đói': đơn quá hạn khác vẫn được nhả ngay lượt đầu", async () => {
    // 3 đơn kẹt có id NHỎ hơn: nếu không lọc từ bước chọn, chúng chiếm hết LIMIT 3 mỗi lượt
    const stuck: number[] = [];
    for (let i = 0; i < 3; i++) {
      const id = await hold(4000 + i);
      assert.equal((await pay(id, 4000 + i, PM.networkError)).statusCode, 202);
      stuck.push(id);
    }
    const normal = await hold(4100);
    await backdate(...stuck, normal);

    const result = await releaseExpiredHolds(3);

    assert.deepEqual(result.expiredOrderIds, [normal]);
  });

  it("bắt đầu trả TRƯỚC hạn, worker chạy đúng lúc cổng đang trừ tiền: vẫn trả xong, đủ vé", async () => {
    const id = await hold();
    let workerResult: Awaited<ReturnType<typeof releaseExpiredHolds>> | null = null;
    gateway.duringCharge = async () => {
      await backdate(id); // trong lúc ngân hàng đang xử lý, đơn vượt quá expires_at
      workerResult = await releaseExpiredHolds(100);
    };

    const res = await pay(id);

    assert.equal(res.statusCode, 201, res.body);
    assert.deepEqual(workerResult, { expiredOrderIds: [], released: [] });
    assert.equal(await statusOf(id), "paid");
    assert.equal(res.json().tickets.length, 2);
    assert.equal(await soldQty(TT.rockGold), 2);
  });
});
