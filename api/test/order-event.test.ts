import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Đơn trả kèm sự kiện (phase 7, việc 7.3.2): mọi đường trả "đơn" ra ngoài phải khớp nhau.
// Đường "tạo mới" tự ghép dữ liệu trong transaction, các đường khác đọc bằng ORDER_SELECT
// -> sửa một bên quên bên kia là lệch, test này bắt.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
import { adminPool, closeAll, resetData, setupTestDatabase, TT } from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";

let app: FastifyInstance;

before(async () => {
  await setupTestDatabase();
  app = await buildApp({ logger: false, paymentGateway: new FakeGateway({ latencyMs: 1 }) });
});
beforeEach(resetData);
after(() => closeAll(app));

async function hold(key: string, ticketTypeIds: number[]) {
  const res = await app.inject({
    method: "POST",
    url: "/api/orders",
    headers: { ...(await asUser(7)), "idempotency-key": key },
    payload: { items: ticketTypeIds.map((ticket_type_id) => ({ ticket_type_id, qty: 1 })) },
  });
  assert.ok(res.statusCode === 201 || res.statusCode === 200, res.body);
  return res;
}
async function get(url: string) {
  return (await app.inject({ method: "GET", url, headers: await asUser(7) })).json();
}
async function eventOf(ticketTypeId: number): Promise<{ event_id: number; event_name: string }> {
  const { rows } = await adminPool.query<{ id: string; name: string }>(
    "SELECT e.id, e.name FROM events e JOIN ticket_types tt ON tt.event_id = e.id WHERE tt.id = $1",
    [ticketTypeId],
  );
  assert.ok(rows[0]);
  return { event_id: Number(rows[0].id), event_name: rows[0].name };
}
const pick = (o: { event_id: number; event_name: string }) => ({ event_id: o.event_id, event_name: o.event_name });

describe("Đơn kèm event_id, event_name", () => {
  it("tạo mới, gửi lại cùng mã, chi tiết, danh sách, thanh toán: cùng một sự kiện", async () => {
    const expected = await eventOf(TT.rockGold);
    const key = randomUUID();

    const created = await hold(key, [TT.rockGold, TT.rockStandard]); // 2 dòng vé, cùng sự kiện
    assert.equal(created.statusCode, 201);
    const order = created.json().order;
    assert.deepEqual(pick(order), expected);

    const replayed = await hold(key, [TT.rockGold, TT.rockStandard]);
    assert.equal(replayed.statusCode, 200);
    assert.deepEqual(replayed.json().order, order);
    assert.deepEqual((await get(`/api/orders/${order.id}`)).order, order);
    assert.deepEqual((await get("/api/orders")).orders, [order]);

    const paid = await app.inject({
      method: "POST",
      url: `/api/orders/${order.id}/pay`,
      headers: { ...(await asUser(7)), "idempotency-key": randomUUID() },
      payload: { payment_method: PM.success },
    });
    assert.equal(paid.statusCode, 201, paid.body);
    assert.deepEqual(pick(paid.json().order), expected);
  });

  it("danh sách có đơn của 2 sự kiện: mỗi đơn đúng tên sự kiện của nó", async () => {
    const rock = await eventOf(TT.rockGold);
    const acoustic = await eventOf(TT.acousticPremium);
    assert.notEqual(rock.event_id, acoustic.event_id);
    await hold(randomUUID(), [TT.rockGold]);
    await hold(randomUUID(), [TT.acousticPremium]);
    assert.deepEqual((await get("/api/orders")).orders.map(pick), [acoustic, rock]); // mới nhất trước
  });

  it("sự kiện bị gỡ khỏi trang bán (cancelled): người đã giữ chỗ vẫn thấy tên trong đơn của mình", async () => {
    const expected = await eventOf(TT.rockGold);
    const { order } = (await hold(randomUUID(), [TT.rockGold])).json();
    await adminPool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [expected.event_id]);
    assert.deepEqual(pick((await get(`/api/orders/${order.id}`)).order), expected);
  });
});
