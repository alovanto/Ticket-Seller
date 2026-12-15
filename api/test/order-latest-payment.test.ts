import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Đơn kèm latest_payment (phase 7, việc 7.3.3): client hỏi lại sau 202 phải biết được kết cục.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
import { reconcileStuckPayments } from "../src/services/reconciliation.ts";
import { adminPool, closeAll, findPaymentInconsistencies, resetData, setupTestDatabase, TT } from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";

let app: FastifyInstance;
let gateway: FakeGateway;

before(setupTestDatabase);
beforeEach(async () => {
  await resetData();
  gateway = new FakeGateway({ latencyMs: 5 });
  app = await buildApp({ logger: false, paymentGateway: gateway });
});
afterEach(async () => {
  await app.close();
  assert.deepEqual(await findPaymentInconsistencies(), []);
});
after(() => closeAll());

async function hold(user = 7) {
  const res = await app.inject({
    method: "POST",
    url: "/api/orders",
    headers: { ...(await asUser(user)), "idempotency-key": randomUUID() },
    payload: { items: [{ ticket_type_id: TT.rockGold, qty: 1 }] },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().order;
}
async function pay(orderId: number, method: string, user = 7) {
  return app.inject({
    method: "POST",
    url: `/api/orders/${orderId}/pay`,
    headers: { ...(await asUser(user)), "idempotency-key": randomUUID() },
    payload: { payment_method: method },
  });
}
async function getOrder(orderId: number, user = 7) {
  const res = await app.inject({ method: "GET", url: `/api/orders/${orderId}`, headers: await asUser(user) });
  assert.equal(res.statusCode, 200, res.body);
  return res.json().order;
}
// Đơn + payment đã đủ cũ để worker đối soát xử lý
async function reconcileNow() {
  await adminPool.query(
    "UPDATE payments SET created_at = created_at - interval '10 minutes' WHERE status = 'processing'",
  );
  await reconcileStuckPayments({ gateway, batchSize: 50, graceMs: 120_000 });
}

describe("Đơn kèm latest_payment", () => {
  it("chưa thanh toán lần nào -> null (tạo mới, chi tiết, danh sách)", async () => {
    const order = await hold();
    assert.equal(order.latest_payment, null);
    assert.equal((await getOrder(order.id)).latest_payment, null);
    const list = await app.inject({ method: "GET", url: "/api/orders", headers: await asUser(7) });
    assert.equal(list.json().orders[0].latest_payment, null);
  });

  it("thẻ bị từ chối rồi trả lại bằng thẻ khác -> luôn là lần MỚI NHẤT", async () => {
    const { id } = await hold();
    assert.equal((await pay(id, PM.declined)).statusCode, 402);
    let order = await getOrder(id);
    assert.equal(order.status, "held");
    assert.deepEqual(order.latest_payment, { status: "failed", failure_code: "card_declined" });

    assert.equal((await pay(id, PM.insufficientFunds)).statusCode, 402);
    assert.equal((await getOrder(id)).latest_payment.failure_code, "insufficient_funds");

    const paid = await pay(id, PM.success);
    assert.equal(paid.statusCode, 201, paid.body);
    order = await getOrder(id);
    assert.equal(order.status, "paid");
    assert.deepEqual(order.latest_payment, { status: "succeeded", failure_code: null });
    assert.deepEqual(paid.json().order, order);
  });

  it("202 rồi đối soát kết luận KHÔNG trừ tiền: đơn vẫn held nhưng latest_payment = failed, trả lại được", async () => {
    const { id } = await hold();
    const res = await pay(id, PM.networkError);
    assert.equal(res.statusCode, 202, res.body);
    const processing = { status: "processing", failure_code: null };
    assert.deepEqual(res.json().order.latest_payment, processing);
    assert.deepEqual((await getOrder(id)).latest_payment, processing);

    await reconcileNow();
    const order = await getOrder(id);
    assert.equal(order.status, "held"); // nhìn mỗi status thì không phân biệt được với lúc đang xác nhận
    assert.deepEqual(order.latest_payment, { status: "failed", failure_code: "payment_canceled" });
    assert.equal((await pay(id, PM.success)).statusCode, 201);
  });

  it("202 rồi đối soát thấy tiền ĐÃ trừ -> paid + succeeded", async () => {
    const { id } = await hold();
    assert.equal((await pay(id, PM.timeoutAfterCharge)).statusCode, 202);
    await reconcileNow();
    const order = await getOrder(id);
    assert.equal(order.status, "paid");
    assert.deepEqual(order.latest_payment, { status: "succeeded", failure_code: null });
  });

  it("danh sách: mỗi đơn đúng kết quả của chính nó, không lẫn sang đơn khác", async () => {
    const a = await hold();
    const b = await hold();
    await pay(a.id, PM.declined);
    const list = await app.inject({ method: "GET", url: "/api/orders", headers: await asUser(7) });
    assert.deepEqual(
      list.json().orders.map((o: { id: number; latest_payment: unknown }) => [o.id, o.latest_payment]),
      [[b.id, null], [a.id, { status: "failed", failure_code: "card_declined" }]],
    );
  });

  it("hỏi liên tục trong lúc đang trả tiền: không bao giờ thấy cặp vô lý (paid <=> succeeded)", async () => {
    const users = Array.from({ length: 10 }, (_, i) => 20 + i);
    const orders = await Promise.all(users.map((u) => hold(u)));
    let done = false;
    let polls = 0;
    const paying = Promise.all(orders.map((o, i) => pay(o.id, PM.success, users[i]))).finally(() => (done = true));
    const polling = orders.map(async (o, i) => {
      while (!done) {
        const seen = await getOrder(o.id, users[i]);
        assert.equal(seen.status === "paid", seen.latest_payment?.status === "succeeded", JSON.stringify(seen));
        polls++;
      }
    });
    const results = await paying;
    await Promise.all(polling);
    assert.deepEqual(results.map((r) => r.statusCode), Array(10).fill(201));
    assert.ok(polls >= 10, `chỉ hỏi được ${polls} lần`);
  });
});
