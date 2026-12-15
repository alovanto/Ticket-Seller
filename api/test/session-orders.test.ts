import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Phase 5 bước 3: đơn hàng / thanh toán / vé gắn với người ĐĂNG NHẬP thật (cookie phiên),
// không còn tin header X-User-Id do client tự khai.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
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

const PW = "toi thich di da lat mua dong";
const COOKIE = "__Host-sid";

let app: FastifyInstance;
before(setupTestDatabase);
beforeEach(async () => {
  await resetData();
  app = await buildApp({ logger: false, paymentGateway: new FakeGateway({ latencyMs: 1 }) });
});
afterEach(async () => {
  await app.close();
  assert.deepEqual(await findInconsistentTicketTypes(), []);
  assert.deepEqual(await findPaymentInconsistencies(), []);
});
after(() => closeAll());

// ---------------------------------------------------------------------------
// Đăng ký + đăng nhập qua API thật (không dùng helper ghi thẳng DB): trả header cookie
async function signUp(email: string): Promise<{ cookie: string; id: number }> {
  const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password: PW } });
  assert.equal(reg.statusCode, 201, reg.body);
  return { ...(await logIn(email)), id: reg.json().user.id };
}
async function logIn(email: string): Promise<{ cookie: string }> {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: PW } });
  assert.equal(res.statusCode, 200, res.body);
  return { cookie: `${COOKIE}=${res.cookies.find((c) => c.name === COOKIE)?.value}` };
}
function hold(headers: Record<string, string>, key: string = randomUUID(), qty = 1) {
  return app.inject({
    method: "POST",
    url: "/api/orders",
    headers: { ...headers, "idempotency-key": key },
    payload: { items: [{ ticket_type_id: TT.rockGold, qty }] },
  });
}

// ---------------------------------------------------------------------------
describe("Header X-User-Id không còn tác dụng", () => {
  it("chỉ gửi X-User-Id (không cookie) -> 401 ở mọi API của người dùng, không tạo đơn, không trừ vé", async () => {
    await asUser(7); // user 7 có thật trong DB: chứng minh 401 không phải vì "user không tồn tại"
    const fake = { "x-user-id": "7" };
    const results = await Promise.all([
      hold(fake),
      app.inject({ method: "GET", url: "/api/orders", headers: fake }),
      app.inject({ method: "GET", url: "/api/orders/1", headers: fake }),
      app.inject({
        method: "POST",
        url: "/api/orders/1/pay",
        headers: { ...fake, "idempotency-key": randomUUID() },
        payload: { payment_method: PM.success },
      }),
      app.inject({ method: "GET", url: "/api/tickets", headers: fake }),
    ]);
    for (const r of results) {
      assert.equal(r.statusCode, 401, r.body);
      assert.equal(r.json().error.code, "UNAUTHENTICATED");
    }
    assert.equal(await soldQty(TT.rockGold), 0);
  });

  it("có cookie của A + X-User-Id của B -> đơn vẫn thuộc A (header bị bỏ qua)", async () => {
    const a = await signUp("a@example.com");
    const b = await signUp("b@example.com");
    const res = await hold({ cookie: a.cookie, "x-user-id": String(b.id) });
    assert.equal(res.statusCode, 201, res.body);
    const { rows } = await adminPool.query<{ user_id: string }>("SELECT user_id FROM orders");
    assert.deepEqual(rows.map((r) => Number(r.user_id)), [a.id]);
  });
});

describe("Luồng thật: đăng ký -> đăng nhập -> giữ chỗ -> thanh toán -> xem vé -> đăng xuất", () => {
  it("mỗi người chỉ thấy đơn và vé của mình; đăng xuất xong cookie cũ không mua được nữa", async () => {
    const an = await signUp("an@example.com");
    const binh = await signUp("binh@example.com");

    const order = await hold({ cookie: an.cookie }, randomUUID(), 2);
    assert.equal(order.statusCode, 201, order.body);
    const orderId = order.json().order.id;

    const paid = await app.inject({
      method: "POST",
      url: `/api/orders/${orderId}/pay`,
      headers: { cookie: an.cookie, "idempotency-key": randomUUID() },
      payload: { payment_method: PM.success },
    });
    assert.equal(paid.statusCode, 201, paid.body);

    const anTickets = await app.inject({ method: "GET", url: "/api/tickets", headers: { cookie: an.cookie } });
    assert.equal(anTickets.json().tickets.length, 2);

    // Bình: không thấy vé của An, đơn của An là 404 (giống hệt đơn không tồn tại), không trả tiền hộ được
    const binhTickets = await app.inject({ method: "GET", url: "/api/tickets", headers: { cookie: binh.cookie } });
    assert.deepEqual(binhTickets.json().tickets, []);
    assert.equal((await app.inject({ method: "GET", url: `/api/orders/${orderId}`, headers: { cookie: binh.cookie } })).statusCode, 404);

    // An đăng xuất: cookie cũ vô dụng ngay, cả với API ghi
    await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie: an.cookie } });
    const afterLogout = await hold({ cookie: an.cookie });
    assert.equal(afterLogout.statusCode, 401);
    assert.equal(await soldQty(TT.rockGold), 2, "chỉ còn 2 vé của đơn đã trả");
  });
});

describe("Luật theo NGƯỜI DÙNG, không theo phiên (đăng nhập nhiều thiết bị)", () => {
  it("cùng Idempotency-Key gửi từ 2 thiết bị (2 phiên) của cùng một người -> đúng 1 đơn", async () => {
    await signUp("an@example.com");
    const phone = await logIn("an@example.com");
    const laptop = await logIn("an@example.com");
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => hold(i % 2 ? phone : laptop, key)));
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [...Array(19).fill(200), 201]);
    assert.equal(new Set(results.map((r) => r.json().order.id)).size, 1);
    assert.equal(await soldQty(TT.rockGold), 1);
  });

  it("giới hạn đơn đang giữ (2) tính trên TÀI KHOẢN: 30 request song song từ 3 thiết bị -> đúng 2 đơn", async () => {
    await signUp("an@example.com");
    const devices = await Promise.all([1, 2, 3].map(() => logIn("an@example.com")));
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => hold(devices[i % 3]!)));
    const codes = results.map((r) => r.statusCode);
    assert.equal(codes.filter((c) => c === 201).length, 2);
    assert.equal(codes.filter((c) => c === 409).length, 28);
    const { rows } = await adminPool.query<{ n: string }>("SELECT count(*) AS n FROM orders WHERE status = 'held'");
    assert.equal(Number(rows[0]?.n), 2);
    assert.equal(await soldQty(TT.rockGold), 2);
  });
});
