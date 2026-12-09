import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Phase 5 bước 0: giới hạn thời gian ở phía Postgres (config.dbTimeouts).
// Chứng minh: (a) pool của API thật sự mang giới hạn, pool quản trị thì không;
// (b) chờ khóa quá lâu -> 503 SERVER_BUSY, ROLLBACK sạch, gửi lại cùng mã thì thành công;
// (c) bị cắt GIỮA luồng thanh toán vẫn không trừ tiền 2 lần; (d) worker bị cắt không nhả vé dở dang.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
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

const LOCK_MS = Number(process.env.DB_LOCK_TIMEOUT_MS);
const STATEMENT_MS = Number(process.env.DB_STATEMENT_TIMEOUT_MS);
// Lưới an toàn của chính bộ test: nếu ai đó lỡ bỏ giới hạn thời gian của pool, request sẽ chờ khóa
// MÃI MÃI -> test phải ĐỎ sau 15s thay vì treo cả lượt chạy (đã phá thử: không có dòng này thì treo).
const LIMIT = { timeout: 15_000 };

// Cổng giả cho test chen một việc vào GIỮA lúc đang trừ tiền
class SpyGateway implements PaymentGateway {
  readonly provider = "fake";
  readonly inner = new FakeGateway({ latencyMs: 5 });
  calls = 0;
  afterCharge: (() => Promise<void>) | null = null;

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    this.calls++;
    const result = await this.inner.charge(request);
    if (this.afterCharge) await this.afterCharge();
    return result;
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
// Kết nối quản trị đang giữ khóa để "chặn" API; afterEach luôn nhả, kể cả khi test đỏ giữa chừng
let blocker: pg.PoolClient | null = null;

before(async () => {
  await setupTestDatabase();
});
beforeEach(async () => {
  await resetData();
  gateway = new SpyGateway();
  app = await buildApp({ logger: false, paymentGateway: gateway });
});
afterEach(async () => {
  await unblock();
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
// Mở transaction quản trị và khóa dòng, giống "một request khác đang giữ khóa rất lâu"
async function block(sql: string, params: unknown[]): Promise<void> {
  blocker = await adminPool.connect();
  await blocker.query("BEGIN");
  await blocker.query(sql, params);
}
async function unblock(): Promise<void> {
  if (!blocker) return;
  const c = blocker;
  blocker = null;
  await c.query("ROLLBACK").catch(() => {});
  c.release();
}

async function postOrder(user: number, key: string, qty = 2) {
  return app.inject({
    method: "POST",
    url: "/api/orders",
    headers: { ...(await asUser(user)), "idempotency-key": key },
    payload: { items: [{ ticket_type_id: TT.rockGold, qty }] },
  });
}
async function hold(user = 7): Promise<number> {
  const res = await postOrder(user, randomUUID());
  assert.equal(res.statusCode, 201, res.body);
  return res.json().order.id;
}
async function pay(orderId: number, key: string, user = 7) {
  return app.inject({
    method: "POST",
    url: `/api/orders/${orderId}/pay`,
    headers: { ...(await asUser(user)), "idempotency-key": key },
    payload: { payment_method: PM.success },
  });
}
async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
}
async function countRows(sql: string, params: unknown[]): Promise<number> {
  const { rows } = await adminPool.query<{ n: number }>(sql, params);
  return rows[0]?.n ?? -1;
}

// ---------------------------------------------------------------------------
describe("Cấu hình giới hạn thời gian", () => {
  it("pool của API mang đúng 3 giới hạn; pool quản trị (migration) thì không", LIMIT, async () => {
    const show = async (p: pg.Pool, name: string) => (await p.query(`SHOW ${name}`)).rows[0]?.[name];
    assert.equal(await show(pool, "lock_timeout"), `${LOCK_MS / 1000}s`);
    assert.equal(await show(pool, "statement_timeout"), `${STATEMENT_MS / 1000}s`);
    assert.equal(await show(pool, "idle_in_transaction_session_timeout"), "5s");
    assert.equal(await show(adminPool, "lock_timeout"), "0");
    assert.equal(await show(adminPool, "statement_timeout"), "0");
  });

  it("câu SQL chạy quá DB_STATEMENT_TIMEOUT_MS bị Postgres hủy (57014), không treo mãi", LIMIT, async () => {
    const { value: err, ms } = await timed(() =>
      pool.query("SELECT pg_sleep(10)").then(() => null, (e: { code?: string }) => e),
    );
    assert.equal(err?.code, "57014");
    assert.ok(ms >= STATEMENT_MS - 100 && ms < STATEMENT_MS + 1500, `bị hủy sau ${ms}ms`);
  });

  it("DB_LOCK_TIMEOUT_MS >= DB_STATEMENT_TIMEOUT_MS: từ chối khởi động (fail fast)", LIMIT, async () => {
    const run = promisify(execFile);
    const env = { ...process.env, DB_LOCK_TIMEOUT_MS: "5000", DB_STATEMENT_TIMEOUT_MS: "5000" };
    const err = await run(process.execPath, ["-e", "await import('./src/config.ts')", "--input-type=module"], {
      env,
    }).then(() => null, (e: { code?: number; stderr?: string }) => e);
    assert.ok(err, "config phải ném lỗi");
    assert.notEqual(err.code, 0);
    assert.match(err.stderr ?? "", /DB_LOCK_TIMEOUT_MS \(5000\) phải nhỏ hơn DB_STATEMENT_TIMEOUT_MS \(5000\)/);
  });
});

describe("Chờ khóa quá lâu -> 503 SERVER_BUSY, không ghi dở", () => {
  it("giữ chỗ: dòng vé bị khóa -> 503 sau ~DB_LOCK_TIMEOUT_MS; gửi lại cùng mã sau khi nhả -> 201", LIMIT, async () => {
    await block("SELECT 1 FROM ticket_types WHERE id = $1 FOR UPDATE", [TT.rockGold]);
    const key = randomUUID();

    const { value: res, ms } = await timed(() => postOrder(7, key));
    assert.equal(res.statusCode, 503, res.body);
    assert.equal(res.json().error.code, "SERVER_BUSY");
    assert.equal(res.headers["retry-after"], "1");
    // Nổ vì lock_timeout (không phải statement_timeout, càng không phải treo mãi)
    assert.ok(ms >= LOCK_MS - 100 && ms < STATEMENT_MS, `trả lời sau ${ms}ms`);
    // ROLLBACK sạch: không đơn nào, không trừ vé nào, khóa user đã được nhả
    assert.equal(await countRows("SELECT count(*)::int AS n FROM orders", []), 0);
    assert.equal(await soldQty(TT.rockGold), 0);

    await unblock();
    const retry = await postOrder(7, key);
    assert.equal(retry.statusCode, 201, retry.body);
    assert.equal(await soldQty(TT.rockGold), 2);
  });

  it("chỉ request đụng dòng bị khóa mới chờ; loại vé khác vẫn bán bình thường", LIMIT, async () => {
    await block("SELECT 1 FROM ticket_types WHERE id = $1 FOR UPDATE", [TT.rockGold]);
    const other = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: { ...(await asUser(8)), "idempotency-key": randomUUID() },
      payload: { items: [{ ticket_type_id: TT.rockSilver, qty: 1 }] },
    });
    assert.equal(other.statusCode, 201, other.body);
  });

  it("thanh toán bước 1: đơn bị khóa -> 503, chưa tạo payment, CHƯA gọi cổng", LIMIT, async () => {
    const orderId = await hold();
    await block("SELECT 1 FROM orders WHERE id = $1 FOR UPDATE", [orderId]);

    const res = await pay(orderId, randomUUID());
    assert.equal(res.statusCode, 503, res.body);
    assert.equal(res.json().error.code, "SERVER_BUSY");
    assert.equal(await countRows("SELECT count(*)::int AS n FROM payments WHERE order_id = $1", [orderId]), 0);
    assert.equal(gateway.calls, 0);
  });

  it("thanh toán bước 3: cổng ĐÃ trừ tiền rồi mới bị cắt -> payment vẫn processing; gửi lại cùng mã: paid, tiền trừ đúng 1 lần", LIMIT, async () => {
    const orderId = await hold();
    const key = randomUUID();
    // Ngay sau khi cổng trừ tiền (trước khi API ghi kết quả), một bên khác khóa đơn
    gateway.afterCharge = async () => {
      gateway.afterCharge = null;
      await block("SELECT 1 FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    };

    const res = await pay(orderId, key);
    assert.equal(res.statusCode, 503, res.body);
    const stuck = await adminPool.query<{ status: string }>("SELECT status FROM payments WHERE order_id = $1", [orderId]);
    assert.deepEqual(stuck.rows.map((r) => r.status), ["processing"]); // chưa mất dấu: worker đối soát sẽ thấy
    assert.equal(gateway.inner.capturedCharges().length, 1);
    assert.equal(await countRows("SELECT count(*)::int AS n FROM tickets WHERE order_id = $1", [orderId]), 0);

    await unblock();
    const retry = await pay(orderId, key);
    // 200 (không phải 201): payment đã tồn tại từ lần trước, đây là "gửi lại cùng mã" hoàn tất nốt
    assert.equal(retry.statusCode, 200, retry.body);
    assert.equal(retry.headers["idempotent-replayed"], "true");
    assert.equal(retry.json().order.status, "paid");
    assert.equal(retry.json().tickets.length, 2);
    assert.equal(gateway.inner.capturedCharges().length, 1, "gửi lại cùng mã không được trừ tiền lần 2");
  });
});

describe("Worker bị cắt giữa chừng", () => {
  it("nhả vé: dòng vé bị khóa -> lỗi 55P03, đơn vẫn held, sold_qty không đổi (ROLLBACK cả lô)", LIMIT, async () => {
    const orderId = await hold();
    await adminPool.query(
      `UPDATE orders SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes'
        WHERE id = $1`,
      [orderId],
    );
    await block("SELECT 1 FROM ticket_types WHERE id = $1 FOR UPDATE", [TT.rockGold]);

    await assert.rejects(releaseExpiredHolds(100), (err: { code?: string }) => err.code === "55P03");
    const { rows } = await adminPool.query<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]);
    assert.equal(rows[0]?.status, "held");
    assert.equal(await soldQty(TT.rockGold), 2);

    await unblock();
    assert.deepEqual((await releaseExpiredHolds(100)).expiredOrderIds, [orderId]);
    assert.equal(await soldQty(TT.rockGold), 0);
  });
});
