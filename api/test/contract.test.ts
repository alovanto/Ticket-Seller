import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// "Hợp đồng" chung của mọi API:
//  1) Mọi response có header X-Request-Id (UUID do server sinh); body lỗi có cùng mã đó.
//  2) Response chỉ chứa đúng các trường đã khai báo trong schema (DTO ra).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance, InjectOptions } from "fastify";
import { buildApp } from "../src/app.ts";
import { closeAll, resetData, setupTestDatabase, TT } from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";
import { UUID_PATTERN } from "./helpers/http.ts";

let app: FastifyInstance;

before(async () => {
  await setupTestDatabase();
  app = await buildApp({ logger: false });
});
beforeEach(resetData);
after(() => closeAll(app));

const sortedKeys = (obj: object) => Object.keys(obj).sort();

// Mỗi dòng: một NGUỒN lỗi khác nhau trong hệ thống. Tất cả phải có request_id.
const ERROR_CASES: { name: string; req: InjectOptions; status: number; code: string }[] = [
  {
    name: "lớp chặn onRequest (Host lạ)",
    req: { method: "GET", url: "/api/events", headers: { host: "evil.example" } },
    status: 400,
    code: "INVALID_HOST",
  },
  {
    name: "schema vào (id không phải số)",
    req: { method: "GET", url: "/api/events/abc" },
    status: 400,
    code: "VALIDATION_ERROR",
  },
  {
    name: "body không phải JSON",
    req: { method: "POST", url: "/api/orders", headers: { "content-type": "text/plain" }, payload: "x" },
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
  },
  {
    name: "AppError từ auth (thiếu X-User-Id)",
    req: { method: "GET", url: "/api/orders/1" },
    status: 401,
    code: "UNAUTHENTICATED",
  },
  {
    name: "AppError từ route (sự kiện không tồn tại)",
    req: { method: "GET", url: "/api/events/999" },
    status: 404,
    code: "EVENT_NOT_FOUND",
  },
  {
    name: "đường dẫn không tồn tại",
    req: { method: "GET", url: "/api/khong-co" },
    status: 404,
    code: "ROUTE_NOT_FOUND",
  },
];

describe("Request ID", () => {
  it("response thành công có header X-Request-Id dạng UUID", async () => {
    for (const url of ["/health", "/ready", "/api/events", "/api/events/1"]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 200, url);
      assert.match(String(res.headers["x-request-id"]), UUID_PATTERN, url);
    }
  });

  it("mỗi request một mã khác nhau", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => app.inject({ method: "GET", url: "/health" })));
    const ids = new Set(results.map((r) => r.headers["x-request-id"]));
    assert.equal(ids.size, 20);
  });

  for (const c of ERROR_CASES) {
    it(`body lỗi có request_id trùng header — ${c.name}`, async () => {
      const res = await app.inject(c.req);
      assert.equal(res.statusCode, c.status);
      const header = String(res.headers["x-request-id"]);
      assert.match(header, UUID_PATTERN);
      const body = res.json();
      assert.deepEqual(sortedKeys(body.error), ["code", "message", "request_id"]);
      assert.equal(body.error.code, c.code);
      assert.equal(body.error.request_id, header);
    });
  }

  it("lỗi 500 cũng có request_id, và không lộ chi tiết nội bộ", async () => {
    // App riêng cho test này: thêm một route cố tình ném lỗi bất ngờ
    const boomApp = await buildApp({ logger: false });
    boomApp.get("/__boom", async () => {
      throw new Error("chi tiết nội bộ: bảng secret_table");
    });
    try {
      const res = await boomApp.inject({ method: "GET", url: "/__boom" });
      assert.equal(res.statusCode, 500);
      const body = res.json();
      assert.equal(body.error.code, "INTERNAL_ERROR");
      assert.equal(body.error.request_id, res.headers["x-request-id"]);
      assert.doesNotMatch(res.body, /secret_table/);
    } finally {
      await boomApp.close();
    }
  });

  it("BỎ QUA mã do client tự gửi lên (chống làm bẩn log)", async () => {
    const fake = "fake-id\nINFO giả mạo";
    const fakeUuid = randomUUID();
    const res = await app.inject({
      method: "GET",
      url: "/api/events/999",
      headers: { "x-request-id": fakeUuid, "request-id": fake },
    });
    const header = String(res.headers["x-request-id"]);
    assert.match(header, UUID_PATTERN);
    assert.notEqual(header, fakeUuid); // kể cả khi client gửi một UUID trông hợp lệ
    assert.equal(res.json().error.request_id, header);
  });
});

describe("Schema response (DTO ra)", () => {
  it("GET /api/events: mỗi sự kiện có đúng 6 trường", async () => {
    const res = await app.inject({ method: "GET", url: "/api/events" });
    assert.deepEqual(sortedKeys(res.json()), ["events"]);
    for (const e of res.json().events) {
      assert.deepEqual(sortedKeys(e), ["id", "min_price", "name", "starts_at", "status", "venue"]);
      assert.equal(new Date(e.starts_at).toISOString(), e.starts_at); // chuỗi ISO 8601 UTC
    }
  });

  it("GET /api/events/:id: không lộ total_qty, sold_qty (tính ra được doanh thu)", async () => {
    const res = await app.inject({ method: "GET", url: "/api/events/1" });
    const { event } = res.json();
    assert.deepEqual(sortedKeys(event), ["id", "name", "starts_at", "status", "ticket_types", "venue"]);
    for (const t of event.ticket_types) {
      assert.deepEqual(sortedKeys(t), ["available_qty", "id", "name", "price"]);
    }
  });

  it("đơn hàng: không lộ request_hash, user_id, idempotency_key", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: { ...(await asUser(7)), "idempotency-key": randomUUID() },
      payload: { items: [{ ticket_type_id: TT.rockGold, qty: 2 }] },
    });
    assert.equal(created.statusCode, 201);
    const fetched = await app.inject({
      method: "GET",
      url: `/api/orders/${created.json().order.id}`,
      headers: await asUser(7),
    });
    const listed = await app.inject({ method: "GET", url: "/api/orders", headers: await asUser(7) });
    assert.deepEqual(sortedKeys(listed.json()), ["next_cursor", "orders"]);
    assert.deepEqual(listed.json().orders, [fetched.json().order], "danh sách và chi tiết phải cùng một hình dạng");
    assert.doesNotMatch(listed.body, /request_hash|idempotency_key|user_id/);

    for (const res of [created, fetched]) {
      const { order } = res.json();
      assert.deepEqual(sortedKeys(res.json()), ["order"]);
      assert.deepEqual(sortedKeys(order), ["created_at", "event_id", "event_name", "expires_at", "id", "items", "latest_payment", "status", "total"]);
      for (const item of order.items) {
        assert.deepEqual(sortedKeys(item), ["name", "qty", "ticket_type_id", "unit_price"]);
      }
      assert.doesNotMatch(res.body, /request_hash|idempotency_key|user_id/);
    }
  });
});
