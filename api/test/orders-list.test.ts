import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// GET /api/orders — "Đơn của tôi", phân trang bằng con trỏ (phase 7, việc 7.3.1)
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { adminPool, closeAll, resetData, setupTestDatabase, TT } from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";

let app: FastifyInstance;

before(async () => {
  await setupTestDatabase();
  app = await buildApp({ logger: false });
});
beforeEach(resetData);
after(() => closeAll(app));

type Listed = { id: number; items: { name: string; qty: number }[] };

async function list(user: number, query = "") {
  return app.inject({ method: "GET", url: `/api/orders${query}`, headers: await asUser(user) });
}

// Tạo đơn thẳng trong DB: API giới hạn 2 đơn đang giữ mỗi người nên không tạo được nhiều đơn.
// Đơn 'expired' không giữ vé -> không đụng tới sold_qty.
async function seedOrders(user: number, count: number): Promise<number[]> {
  await asUser(user); // bảo đảm user có thật (khóa ngoại)
  const ids: number[] = [];
  for (let i = 0; i < count; i++) {
    const { rows } = await adminPool.query<{ id: string }>(
      `INSERT INTO orders (user_id, status, total, idempotency_key, request_hash, expires_at)
       VALUES ($1, 'expired', 1300000, gen_random_uuid()::text, repeat('a', 64), now() + interval '10 minutes')
       RETURNING id`,
      [user],
    );
    const id = Number(rows[0]?.id);
    // 2 dòng vé mỗi đơn: LIMIT đặt sai chỗ (đếm dòng vé thay vì đếm đơn) sẽ lộ ra
    await adminPool.query(
      `INSERT INTO order_items (order_id, ticket_type_id, qty, unit_price)
       VALUES ($1, $2, 1, 1000000), ($1, $3, 1, 300000)`,
      [id, TT.rockGold, TT.rockStandard],
    );
    ids.push(id);
  }
  return ids;
}

const idsOf = (orders: Listed[]) => orders.map((o) => o.id);
const newestFirst = (ids: number[]) => [...ids].sort((a, b) => b - a);

describe("GET /api/orders: danh sách đơn của tôi", () => {
  it("chưa đăng nhập -> 401", async () => {
    const res = await app.inject({ method: "GET", url: "/api/orders" });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, "UNAUTHENTICATED");
  });

  it("chưa có đơn nào -> danh sách rỗng, next_cursor null", async () => {
    const res = await list(7);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json(), { orders: [], next_cursor: null });
  });

  it("mặc định 20 đơn mới nhất, kèm đủ dòng vé", async () => {
    const ids = await seedOrders(7, 21);
    const body = (await list(7)).json();
    assert.deepEqual(idsOf(body.orders), newestFirst(ids).slice(0, 20));
    assert.equal(body.next_cursor, ids[1]);
    for (const o of body.orders as Listed[]) assert.equal(o.items.length, 2);
  });

  it("đi hết các trang: đủ mọi đơn, không lặp; trang cuối VỪA ĐẦY vẫn báo hết", async () => {
    const ids = await seedOrders(7, 6);
    const p1 = (await list(7, "?limit=3")).json();
    const p2 = (await list(7, `?limit=3&before=${p1.next_cursor}`)).json();
    assert.deepEqual([...idsOf(p1.orders), ...idsOf(p2.orders)], newestFirst(ids));
    assert.equal(p2.next_cursor, null);
  });

  it("đơn mới chen vào giữa 2 lần tải -> trang sau không lặp, không sót", async () => {
    const ids = await seedOrders(7, 6);
    const p1 = (await list(7, "?limit=3")).json();
    const [fresh] = await seedOrders(7, 1);
    const p2 = (await list(7, `?limit=3&before=${p1.next_cursor}`)).json();
    assert.deepEqual([...idsOf(p1.orders), ...idsOf(p2.orders)], newestFirst(ids));
    // Đơn mới nằm ở đầu khi tải lại từ đầu
    assert.equal((await list(7, "?limit=1")).json().orders[0].id, fresh);
  });
});

describe("GET /api/orders: không tin client", () => {
  it("chỉ thấy đơn của mình, kể cả khi con trỏ là id đơn của người khác", async () => {
    const mine = await seedOrders(7, 2);
    const theirs = await seedOrders(8, 3);
    const mineLater = await seedOrders(7, 1);

    assert.deepEqual(idsOf((await list(7)).json().orders), newestFirst([...mine, ...mineLater]));
    // Con trỏ = đơn của user 8: chỉ là mốc so sánh, vẫn chỉ ra đơn CỦA MÌNH cũ hơn mốc đó
    assert.deepEqual(idsOf((await list(7, `?before=${theirs[2]}`)).json().orders), newestFirst(mine));
    assert.deepEqual(idsOf((await list(8)).json().orders), newestFirst(theirs));
  });

  it("user_id gửi qua URL bị bỏ qua", async () => {
    const mine = await seedOrders(7, 1);
    await seedOrders(8, 1);
    assert.deepEqual(idsOf((await list(7, "?user_id=8")).json().orders), mine);
  });

  for (const q of ["limit=0", "limit=51", "limit=-1", "limit=abc", "limit=1.5", "before=0", "before=-5",
    "before=abc", "before=", "before=99999999999999999999", "before=1;drop", "limit=1&limit=2"]) {
    it(`tham số sai -> 400: ?${q}`, async () => {
      const res = await list(7, `?${q}`);
      assert.equal(res.statusCode, 400, res.body);
      assert.equal(res.json().error.code, "VALIDATION_ERROR");
    });
  }

  it("limit tối đa 50 được chấp nhận", async () => {
    const ids = await seedOrders(7, 51);
    const body = (await list(7, "?limit=50")).json();
    assert.equal(body.orders.length, 50);
    assert.equal(body.next_cursor, ids[1]);
  });
});
