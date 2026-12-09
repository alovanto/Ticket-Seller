import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Các lớp chặn ở src/security.ts: chỉ nhận JSON, chống CSRF, danh sách Host.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { closeAll, findInconsistentTicketTypes, resetData, setupTestDatabase, soldQty, TT } from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";

let app: FastifyInstance;

before(async () => {
  await setupTestDatabase();
  app = await buildApp({ logger: false });
});
beforeEach(resetData);
afterEach(async () => {
  assert.deepEqual(await findInconsistentTicketTypes(), []);
});
after(() => closeAll(app));

const VALID_BODY = JSON.stringify({ items: [{ ticket_type_id: TT.rockGold, qty: 1 }] });

async function post(extraHeaders: Record<string, string>, payload: string = VALID_BODY) {
  return app.inject({
    method: "POST",
    url: "/api/orders",
    headers: {
      ...(await asUser(7)),
      "idempotency-key": randomUUID(),
      "content-type": "application/json",
      ...extraHeaders,
    },
    payload,
  });
}

// ---------------------------------------------------------------------------
describe("① Chỉ nhận body JSON", () => {
  it("application/json -> 201", async () => {
    assert.equal((await post({})).statusCode, 201);
  });

  // Đúng mẹo tấn công: form HTML enctype="text/plain" với body trông như JSON
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"]) {
    it(`${type} -> 415, không tạo đơn, không trừ vé`, async () => {
      const res = await post({ "content-type": type });
      assert.equal(res.statusCode, 415);
      assert.equal(res.json().error.code, "UNSUPPORTED_MEDIA_TYPE");
      assert.equal(await soldQty(TT.rockGold), 0);
    });
  }

  it("Content-Type JSON nhưng body hỏng -> 400 INVALID_JSON", async () => {
    const res = await post({}, "{ không phải json");
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, "INVALID_JSON");
  });
});

// ---------------------------------------------------------------------------
describe("② Chống CSRF cho request ghi", () => {
  it("Origin nằm trong danh sách -> 201", async () => {
    assert.equal((await post({ origin: "https://ticket.example" })).statusCode, 201);
  });

  it("không có Origin, không có Sec-Fetch-Site (curl, server gọi server) -> 201", async () => {
    assert.equal((await post({})).statusCode, 201);
  });

  for (const origin of ["https://evil.example", "http://ticket.example", "https://ticket.example.evil.com", "null"]) {
    it(`Origin "${origin}" -> 403, không trừ vé`, async () => {
      const res = await post({ origin });
      assert.equal(res.statusCode, 403);
      assert.equal(res.json().error.code, "ORIGIN_NOT_ALLOWED");
      assert.equal(await soldQty(TT.rockGold), 0);
    });
  }

  it("Sec-Fetch-Site: cross-site -> 403 (kể cả khi Origin trông hợp lệ)", async () => {
    const res = await post({ "sec-fetch-site": "cross-site", origin: "https://ticket.example" });
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().error.code, "CROSS_SITE_REQUEST_BLOCKED");
  });

  it("Sec-Fetch-Site: same-origin -> 201", async () => {
    const res = await post({ "sec-fetch-site": "same-origin", origin: "https://ticket.example" });
    assert.equal(res.statusCode, 201);
  });

  it("bị chặn TRƯỚC cả bước xác thực (không cần X-User-Id cũng nhận 403)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      payload: VALID_BODY,
    });
    assert.equal(res.statusCode, 403);
  });

  it("request ĐỌC từ trang lạ vẫn được (GET không thay đổi dữ liệu)", async () => {
    const res = await app.inject({ method: "GET", url: "/api/events", headers: { origin: "https://evil.example" } });
    assert.equal(res.statusCode, 200);
  });

  it("không bật CORS: không có header Access-Control-Allow-Origin", async () => {
    const res = await app.inject({ method: "GET", url: "/api/events", headers: { origin: "https://evil.example" } });
    assert.equal(res.headers["access-control-allow-origin"], undefined);
  });
});

// ---------------------------------------------------------------------------
describe("③ Danh sách Host (chống DNS rebinding)", () => {
  for (const url of ["/health", "/api/events", "/api/orders/1"]) {
    it(`Host lạ gọi ${url} -> 400 INVALID_HOST`, async () => {
      const res = await app.inject({ method: "GET", url, headers: { host: "evil.example", ...(await asUser(7)) } });
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.code, "INVALID_HOST");
    });
  }

  it("Host hợp lệ viết HOA vẫn được (so sánh không phân biệt hoa thường)", async () => {
    const res = await app.inject({ method: "GET", url: "/health", headers: { host: "LOCALHOST:80" } });
    assert.equal(res.statusCode, 200);
  });
});
