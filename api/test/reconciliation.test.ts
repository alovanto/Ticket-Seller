import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Phase 4: đối soát payment kẹt 'processing' (src/services/reconciliation.ts).
// API và worker dùng CHUNG một cổng giả trong cùng tiến trình test = cùng một "sổ", như khi chạy thật
// cả hai cùng gọi tiến trình cổng giả qua HTTP.
// Sau MỖI test kiểm tra bất biến: sold_qty; đơn paid <=> đúng 1 payment succeeded + đủ vé;
// cổng KHÔNG BAO GIỜ trừ tiền nhiều hơn số payment succeeded + processing.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { CANCELED_FAILURE_CODE, FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
import {
  type ChargeRequest,
  type ChargeResult,
  type ClosedResult,
  GatewayRequestError,
  GatewayUnavailableError,
  type LookupResult,
  type PaymentGateway,
} from "../src/payments/gateway.ts";
import { releaseExpiredHolds } from "../src/services/expiry.ts";
import { ALERT_AFTER_ATTEMPTS, reconcileStuckPayments } from "../src/services/reconciliation.ts";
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

// Cổng giả có "công tắc" để dựng sự cố, và đếm số lần bị hỏi
class SpyGateway implements PaymentGateway {
  readonly provider = "fake";
  readonly inner = new FakeGateway({ latencyMs: 5 });
  // true: mọi lệnh charge "mất kết nối trước khi tới cổng" (chưa trừ tiền), kể cả pm_card_visa
  dropCharges = false;
  // true: cổng không trả lời khi bị hỏi lại / đóng cửa
  offline = false;
  // Ép câu trả lời của retrieve (vd ngân hàng đang xử lý dở)
  forcedLookup: LookupResult | null = null;
  // Ép lỗi "yêu cầu sai" khi hỏi lại
  rejectLookups = false;
  retrieveCalls = 0;
  cancelCalls = 0;

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    if (this.dropCharges) throw new GatewayUnavailableError("giả lập: mất kết nối trước khi tới cổng");
    return this.inner.charge(request);
  }
  async retrieve(key: string): Promise<LookupResult> {
    this.retrieveCalls++;
    if (this.offline) throw new GatewayUnavailableError("giả lập: cổng không trả lời");
    if (this.rejectLookups) throw new GatewayRequestError("giả lập: cổng từ chối yêu cầu");
    return this.forcedLookup ?? this.inner.retrieve(key);
  }
  async cancel(key: string): Promise<ClosedResult> {
    this.cancelCalls++;
    if (this.offline) throw new GatewayUnavailableError("giả lập: cổng không trả lời");
    return this.inner.cancel(key);
  }
  captured(): number {
    return this.inner.capturedCharges().length;
  }
  capturedKeys(): Set<string> {
    return new Set(this.inner.capturedCharges().map((c) => c.idempotencyKey));
  }
}

const GRACE_MS = 120_000;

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

async function pay(orderId: number, opts: { user?: number; key?: string; method?: string } = {}) {
  return app.inject({
    method: "POST",
    url: `/api/orders/${orderId}/pay`,
    headers: { ...(await asUser(opts.user ?? 7)), "idempotency-key": opts.key ?? randomUUID() },
    payload: { payment_method: opts.method ?? PM.success },
  });
}

// Tạo một đơn có payment kẹt 'processing' (server trả 202)
async function stuckPayment(opts: { user?: number; method?: string } = {}) {
  const user = opts.user ?? 7;
  const orderId = await holdOrder(user);
  const key = randomUUID();
  const res = await pay(orderId, { user, key, method: opts.method ?? PM.timeoutAfterCharge });
  assert.equal(res.statusCode, 202, res.body);
  return { orderId, key, user, paymentId: res.json().payment.id as number };
}

// Cho thời gian trôi qua: payment cũ đi 10 phút, lịch hỏi lại (nếu có) đã tới
async function ageProcessingPayments(): Promise<void> {
  await adminPool.query(
    `UPDATE payments
        SET created_at = created_at - interval '10 minutes',
            next_check_at = next_check_at - interval '2 hours'
      WHERE status = 'processing'`,
  );
}

function reconcile(batchSize = 50) {
  return reconcileStuckPayments({ gateway, batchSize, graceMs: GRACE_MS });
}

async function paymentRow(id: number) {
  const { rows } = await adminPool.query<{
    status: string;
    failure_code: string | null;
    check_attempts: number;
    next_in_seconds: number | null;
  }>(
    `SELECT status, failure_code, check_attempts,
            EXTRACT(EPOCH FROM next_check_at - now())::float8 AS next_in_seconds
       FROM payments WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error(`không có payment ${id}`);
  return row;
}

async function orderStatus(orderId: number): Promise<string> {
  const { rows } = await adminPool.query<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]);
  return rows[0]?.status ?? "missing";
}

async function ticketCount(orderId: number): Promise<number> {
  const { rows } = await adminPool.query<{ n: number }>("SELECT count(*)::int AS n FROM tickets WHERE order_id = $1", [
    orderId,
  ]);
  return rows[0]?.n ?? -1;
}

// ---------------------------------------------------------------------------
describe("Đối soát: tìm ra sự thật ở phía cổng", () => {
  it("★ cổng ĐÃ trừ tiền, mất câu trả lời, khách bỏ đi -> worker hỏi lại -> đơn paid + đủ vé; khách quay lại cùng mã -> 200", async () => {
    const { orderId, key, paymentId } = await stuckPayment({ method: PM.timeoutAfterCharge });
    assert.equal(gateway.captured(), 1, "tiền đã bị trừ");
    await ageProcessingPayments();

    const result = await reconcile();
    assert.deepEqual(result.succeeded, [paymentId]);
    assert.equal(await orderStatus(orderId), "paid");
    assert.equal(await ticketCount(orderId), 2);
    assert.equal(gateway.cancelCalls, 0, "đã thấy kết quả thì không cần đóng cửa");

    const back = await pay(orderId, { key, method: PM.timeoutAfterCharge });
    assert.equal(back.statusCode, 200);
    assert.equal(back.json().tickets.length, 2);
    assert.equal(gateway.captured(), 1, "không trừ thêm");
  });

  it("★ mất kết nối TRƯỚC khi tới cổng (chưa trừ) -> worker đóng cửa -> failed; bấm lại cùng mã -> 402 PAYMENT_CANCELED; mã mới -> 201", async () => {
    const { orderId, key, paymentId } = await stuckPayment({ method: PM.networkError });
    await ageProcessingPayments();

    const result = await reconcile();
    assert.deepEqual(result.failed, [paymentId]);
    const row = await paymentRow(paymentId);
    assert.deepEqual([row.status, row.failure_code], ["failed", CANCELED_FAILURE_CODE]);
    assert.equal(await orderStatus(orderId), "held", "đơn vẫn giữ chỗ, khách trả lại được");

    const again = await pay(orderId, { key, method: PM.networkError });
    assert.equal(again.statusCode, 402);
    assert.equal(again.json().error.code, "PAYMENT_CANCELED");

    const fresh = await pay(orderId, { method: PM.success });
    assert.equal(fresh.statusCode, 201, fresh.body);
    assert.equal(gateway.captured(), 1);
  });

  it("server sập ngay sau khi ghi 'processing', chưa kịp gọi cổng -> worker đóng cửa -> failed", async () => {
    const orderId = await holdOrder();
    const { rows } = await adminPool.query<{ id: number }>(
      `INSERT INTO payments (order_id, user_id, amount, currency, provider, idempotency_key, request_hash)
       SELECT id, user_id, total, 'VND', 'fake', $2, repeat('a', 64) FROM orders WHERE id = $1
       RETURNING id`,
      [orderId, randomUUID()],
    );
    const paymentId = rows[0]!.id;
    await ageProcessingPayments();

    const result = await reconcile();
    assert.deepEqual(result.failed, [paymentId]);
    assert.equal(gateway.captured(), 0);
  });

  it("thẻ bị từ chối nhưng server sập trước khi ghi -> worker thấy failed (card_declined), không đóng cửa", async () => {
    const orderId = await holdOrder();
    const key = randomUUID();
    // Gọi cổng trực tiếp rồi "quên" ghi kết quả: payment vẫn processing
    await adminPool.query(
      `INSERT INTO payments (order_id, user_id, amount, currency, provider, idempotency_key, request_hash)
       SELECT id, user_id, total, 'VND', 'fake', $2, repeat('b', 64) FROM orders WHERE id = $1`,
      [orderId, key],
    );
    await gateway.inner.charge({
      idempotencyKey: `u7:${key}`,
      amount: 2_000_000,
      currency: "VND",
      paymentMethod: PM.declined,
      reference: `order_${orderId}`,
    });
    await ageProcessingPayments();

    const result = await reconcile();
    assert.equal(result.failed.length, 1);
    assert.equal(gateway.cancelCalls, 0);
    const { rows } = await adminPool.query<{ failure_code: string }>(
      "SELECT failure_code FROM payments WHERE order_id = $1",
      [orderId],
    );
    assert.equal(rows[0]?.failure_code, "card_declined");
  });
});

describe("Đối soát: khi nào KHÔNG được kết luận", () => {
  it("payment còn mới (trong khoảng chờ an toàn) -> không đụng tới, không hỏi cổng", async () => {
    const { paymentId } = await stuckPayment();
    const result = await reconcile();
    assert.equal(result.claimed, 0);
    assert.equal(gateway.retrieveCalls, 0);
    assert.equal((await paymentRow(paymentId)).status, "processing");
  });

  it("cổng không trả lời -> giữ processing, đếm số lần hỏi, lịch hỏi lại giãn dần (30s, rồi 60s)", async () => {
    const { paymentId } = await stuckPayment();
    await ageProcessingPayments();
    gateway.offline = true;

    const first = await reconcile();
    assert.deepEqual(first.pending, [paymentId]);
    let row = await paymentRow(paymentId);
    assert.equal(row.status, "processing");
    assert.equal(row.check_attempts, 1);
    assert.ok(row.next_in_seconds! > 25 && row.next_in_seconds! <= 30, `lịch lần 2: ${row.next_in_seconds}s`);

    const tooSoon = await reconcile();
    assert.equal(tooSoon.claimed, 0, "chưa tới lịch thì không hỏi lại");

    await ageProcessingPayments();
    await reconcile();
    row = await paymentRow(paymentId);
    assert.equal(row.check_attempts, 2);
    assert.ok(row.next_in_seconds! > 55 && row.next_in_seconds! <= 60, `lịch lần 3: ${row.next_in_seconds}s`);
  });

  it(`hỏi tới lần thứ ${ALERT_AFTER_ATTEMPTS} vẫn không ra kết quả -> báo 'stuck' cho người xem`, async () => {
    const { paymentId } = await stuckPayment();
    await adminPool.query("UPDATE payments SET check_attempts = $2 WHERE id = $1", [paymentId, ALERT_AFTER_ATTEMPTS - 1]);
    await ageProcessingPayments();
    gateway.offline = true;

    const result = await reconcile();
    assert.deepEqual(result.stuck, [paymentId]);
    assert.deepEqual(result.pending, []);
    // Lịch không tăng mãi: tối đa 1 giờ
    const row = await paymentRow(paymentId);
    assert.ok(row.next_in_seconds! > 3590 && row.next_in_seconds! <= 3600, `${row.next_in_seconds}s`);
  });

  it("ngân hàng còn đang xử lý dở -> để nguyên, không đóng cửa", async () => {
    const { paymentId } = await stuckPayment();
    await ageProcessingPayments();
    gateway.forcedLookup = { status: "processing" };

    const result = await reconcile();
    assert.deepEqual(result.pending, [paymentId]);
    assert.equal(gateway.cancelCalls, 0);
    assert.equal((await paymentRow(paymentId)).status, "processing");
  });

  it("cổng nói yêu cầu sai (lỗi cấu hình) -> báo lỗi, KHÔNG đoán kết quả", async () => {
    const { paymentId } = await stuckPayment();
    await ageProcessingPayments();
    gateway.rejectLookups = true;

    const result = await reconcile();
    assert.deepEqual(result.errors.map((e) => e.paymentId), [paymentId]);
    assert.equal((await paymentRow(paymentId)).status, "processing");
  });

  it("tiền đã trừ nhưng đơn không còn giữ chỗ -> 'refundRequired', payment giữ processing để người xử lý", async () => {
    const { orderId, paymentId } = await stuckPayment({ method: PM.timeoutAfterCharge });
    // Dựng tình huống bằng tay (luồng hiện tại không tự tạo ra được): đơn đã bị chuyển sang expired
    await adminPool.query("UPDATE orders SET status = 'expired' WHERE id = $1", [orderId]);
    await adminPool.query("UPDATE ticket_types SET sold_qty = sold_qty - 2 WHERE id = $1", [TT.rockGold]);
    await ageProcessingPayments();

    const result = await reconcile();
    assert.deepEqual(result.refundRequired, [paymentId]);
    assert.equal((await paymentRow(paymentId)).status, "processing");
    assert.equal(await ticketCount(orderId), 0);
  });
});

describe("Đối soát chạy song song với người khác", () => {
  it("★ 5 worker cùng chạy trên 15 payment kẹt: mỗi payment chỉ được hỏi ĐÚNG 1 lần, tất cả thành paid", async () => {
    const stuck = [];
    for (let i = 0; i < 15; i++) stuck.push(await stuckPayment({ user: 2000 + i }));
    await ageProcessingPayments();

    const results = await Promise.all(Array.from({ length: 5 }, () => reconcile(4)));
    const total = results.reduce((n, r) => n + r.claimed, 0);
    // 5 worker x tối đa 4 = 20 chỗ, nhưng chỉ có 15 việc: không ai nhận trùng
    assert.equal(total, 15);
    assert.equal(gateway.retrieveCalls, 15);
    for (const s of stuck) assert.equal(await orderStatus(s.orderId), "paid");
  });

  it("worker và khách bấm lại cùng lúc trên payment đã trừ tiền -> đơn paid đúng 1 lần, đủ 2 vé", async () => {
    const { orderId, key } = await stuckPayment({ method: PM.timeoutAfterCharge });
    await ageProcessingPayments();

    const [result, back] = await Promise.all([reconcile(), pay(orderId, { key, method: PM.timeoutAfterCharge })]);
    assert.equal(back.statusCode, 200, back.body);
    assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
    assert.equal(await orderStatus(orderId), "paid");
    assert.equal(await ticketCount(orderId), 2);
    assert.equal(gateway.captured(), 1);
  });

  it("★ worker đóng cửa ĐÚNG LÚC khách bấm lại cùng mã (20 đơn): không bao giờ 'trừ tiền mà ghi failed'", async () => {
    // Cả 20 lần thanh toán đầu đều mất kết nối trước khi tới cổng -> 20 payment processing, chưa trừ tiền
    gateway.dropCharges = true;
    const stuck = [];
    for (let i = 0; i < 20; i++) stuck.push(await stuckPayment({ user: 3000 + i, method: PM.success }));
    gateway.dropCharges = false;
    await ageProcessingPayments();

    // Worker và 20 khách (bấm lại CÙNG mã, lần này mạng ổn) chạy cùng lúc
    const [, ...responses] = await Promise.all([
      reconcile(),
      ...stuck.map((s) => pay(s.orderId, { user: s.user, key: s.key, method: PM.success })),
    ]);

    const charged = gateway.capturedKeys();
    for (const [i, s] of stuck.entries()) {
      const { rows } = await adminPool.query<{ status: string }>("SELECT status FROM payments WHERE id = $1", [
        s.paymentId,
      ]);
      const status = rows[0]?.status;
      const wasCharged = charged.has(`u${s.user}:${s.key}`);
      // Hai kết cục hợp lệ, không có cái thứ ba:
      //  - khách tới cổng trước: tiền bị trừ, payment succeeded, khách nhận 200
      //  - worker đóng cửa trước: tiền KHÔNG bị trừ, payment failed, khách nhận 402
      if (wasCharged) {
        assert.equal(status, "succeeded", `đơn ${s.orderId}: đã trừ tiền nhưng payment ${status}`);
        assert.equal(responses[i]!.statusCode, 200);
      } else {
        assert.equal(status, "failed", `đơn ${s.orderId}: chưa trừ tiền nhưng payment ${status}`);
        assert.equal(responses[i]!.statusCode, 402);
      }
    }
  });

  it("kết hợp worker nhả vé: đơn quá hạn có payment kẹt KHÔNG bị nhả; đối soát ra failed thì được nhả", async () => {
    const { orderId } = await stuckPayment({ method: PM.networkError });
    // Đơn đã quá hạn (DB đòi expires_at sau created_at, nên lùi cả hai)
    await adminPool.query(
      "UPDATE orders SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes' WHERE id = $1",
      [orderId],
    );

    assert.deepEqual((await releaseExpiredHolds(100)).expiredOrderIds, [], "đang có payment processing");
    await ageProcessingPayments();
    await reconcile();
    assert.deepEqual((await releaseExpiredHolds(100)).expiredOrderIds, [orderId]);
    assert.equal(await soldQty(TT.rockGold), 0);
  });
});
