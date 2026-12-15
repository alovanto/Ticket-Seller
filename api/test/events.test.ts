import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { adminPool, closeAll, resetData, setupTestDatabase } from "./helpers/db.ts";
import { withoutRequestId } from "./helpers/http.ts";

let app: FastifyInstance;

before(async () => {
  await setupTestDatabase();
  app = await buildApp({ logger: false });
});
beforeEach(resetData);
after(() => closeAll(app));

describe("health / ready", () => {
  it("/health trả 200 mà không cần DB", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().status, "ok");
  });

  it("/ready trả 200 khi DB trả lời", async () => {
    const res = await app.inject({ method: "GET", url: "/ready" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: "ready", db: "ok" });
  });
});

describe("GET /api/events", () => {
  it("chỉ trả sự kiện đang mở bán, sự kiện nháp bị ẩn", async () => {
    const res = await app.inject({ method: "GET", url: "/api/events" });
    assert.equal(res.statusCode, 200);
    const names = res.json().events.map((e: { name: string }) => e.name);
    assert.deepEqual(names, ["Rock Night 2026", "Acoustic Chill"]);
  });
});

describe("GET /api/events: min_price (giá niêm yết thấp nhất)", () => {
  async function minPrices(): Promise<Record<string, number | null>> {
    const res = await app.inject({ method: "GET", url: "/api/events" });
    assert.equal(res.statusCode, 200, res.body);
    return Object.fromEntries(
      res.json().events.map((e: { name: string; min_price: number | null }) => [e.name, e.min_price]),
    );
  }

  it("mỗi sự kiện đúng giá thấp nhất của CHÍNH nó", async () => {
    await adminPool.query("UPDATE ticket_types SET price = 150000 WHERE event_id = 2 AND name = 'Silver'");
    assert.deepEqual(await minPrices(), { "Rock Night 2026": 300_000, "Acoustic Chill": 150_000 });
  });

  it("loại rẻ nhất đã HẾT vé -> giá không đổi", async () => {
    await adminPool.query("UPDATE ticket_types SET total_qty = 0 WHERE event_id = 1 AND name = 'Standard'");
    assert.equal((await minPrices())["Rock Night 2026"], 300_000);
  });

  it("loại chưa có giá bị bỏ qua; cả sự kiện chưa có giá -> null, không phải 0", async () => {
    await adminPool.query("UPDATE ticket_types SET price = NULL WHERE event_id = 1 AND name = 'Standard'");
    await adminPool.query("UPDATE ticket_types SET price = NULL WHERE event_id = 2");
    assert.deepEqual(await minPrices(), { "Rock Night 2026": 500_000, "Acoustic Chill": null });
  });

  it("sự kiện chưa có loại vé nào vẫn hiện trong danh sách, min_price null", async () => {
    await adminPool.query("DELETE FROM ticket_types WHERE event_id = 2");
    assert.deepEqual(await minPrices(), { "Rock Night 2026": 300_000, "Acoustic Chill": null });
  });
});

describe("Sự kiện đã diễn ra", () => {
  it("bị ẩn khỏi danh sách, nhưng xem chi tiết VẪN được (chỉ là không mua được)", async () => {
    await adminPool.query("UPDATE events SET starts_at = now() - interval '1 hour' WHERE id = 1");

    const list = await app.inject({ method: "GET", url: "/api/events" });
    const names = list.json().events.map((e: { name: string }) => e.name);
    assert.deepEqual(names, ["Acoustic Chill"]);

    const detail = await app.inject({ method: "GET", url: "/api/events/1" });
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().event.name, "Rock Night 2026");
  });

  it("dữ liệu mẫu dùng ngày tương đối: mọi sự kiện đều ở tương lai ngay sau khi seed", async () => {
    const { rows } = await adminPool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM events WHERE starts_at <= now() + interval '7 days'",
    );
    assert.equal(rows[0]?.n, 0);
  });
});

describe("GET /api/events/:id", () => {
  it("trả 4 loại vé, đắt nhất trước, kèm số vé còn", async () => {
    const res = await app.inject({ method: "GET", url: "/api/events/1" });
    assert.equal(res.statusCode, 200);
    const types = res.json().event.ticket_types;
    assert.deepEqual(
      types.map((t: { name: string; price: number; available_qty: number }) => [t.name, t.price, t.available_qty]),
      [
        ["Premium", 2_000_000, 20],
        ["Gold", 1_000_000, 50],
        ["Silver", 500_000, 100],
        ["Standard", 300_000, 200],
      ],
    );
  });

  it("sự kiện nháp trả 404 giống sự kiện không tồn tại", async () => {
    const draft = await app.inject({ method: "GET", url: "/api/events/3" });
    const missing = await app.inject({ method: "GET", url: "/api/events/999" });
    assert.equal(draft.statusCode, 404);
    // không lộ được là sự kiện nháp có tồn tại (request_id thì luôn khác nhau giữa 2 request)
    assert.deepEqual(withoutRequestId(draft.json()), withoutRequestId(missing.json()));
  });

  for (const bad of ["abc", "0", "-1", "1.5", "9007199254740992", "99999999999999999999", "1%20OR%201=1"]) {
    it(`id không hợp lệ "${bad}" bị chặn ở schema (400), không chạm DB`, async () => {
      const res = await app.inject({ method: "GET", url: `/api/events/${bad}` });
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.code, "VALIDATION_ERROR");
    });
  }

  it("đường dẫn không tồn tại trả 404 ROUTE_NOT_FOUND", async () => {
    const res = await app.inject({ method: "POST", url: "/api/events" });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error.code, "ROUTE_NOT_FOUND");
  });
});
