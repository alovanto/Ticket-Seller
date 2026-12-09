import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Kiểm tra RÀNG BUỘC trong DB của payments và tickets (migration 004).
// Chạy bằng user "app" (đúng user API dùng) và ghi thẳng SQL, bỏ qua mọi code của API:
// chứng minh rằng KỂ CẢ khi code có bug, DB vẫn chặn được dữ liệu sai.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { pool } from "../src/db.ts";
import { closeAll, resetData, setupTestDatabase, TT } from "./helpers/db.ts";
import { ensureUser } from "./helpers/auth.ts";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";

const HASH = "a".repeat(64);
const newTicketCode = () => randomBytes(16).toString("base64url"); // 22 ký tự

before(setupTestDatabase);
beforeEach(resetData);
after(() => closeAll());

// Tạo một đơn "held" có 2 vé Gold, ghi thẳng bằng SQL (không qua API)
async function createHeldOrder(userId = 7): Promise<number> {
  await ensureUser(userId); // từ migration 008: đơn phải thuộc một tài khoản có thật
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO orders (user_id, total, idempotency_key, request_hash, expires_at)
     VALUES ($1, 2000000, $2, $3, now() + interval '10 minutes') RETURNING id`,
    [userId, randomUUID(), HASH],
  );
  const orderId = rows[0]!.id;
  await pool.query(
    "INSERT INTO order_items (order_id, ticket_type_id, qty, unit_price) VALUES ($1, $2, 2, 1000000)",
    [orderId, TT.rockGold],
  );
  return orderId;
}

type PaymentFields = {
  status?: "processing" | "succeeded" | "failed";
  failureCode?: string | null;
  providerRef?: string | null;
  completed?: boolean;
  currency?: string;
  key?: string;
  userId?: number;
};

function insertPayment(orderId: number, f: PaymentFields = {}) {
  const status = f.status ?? "processing";
  return pool.query(
    `INSERT INTO payments (order_id, user_id, amount, currency, provider, provider_ref, status,
                           failure_code, idempotency_key, request_hash, completed_at)
     VALUES ($1, $2, 2000000, $3, 'fake', $4, $5, $6, $7, $8, CASE WHEN $9 THEN now() END)`,
    [
      orderId,
      f.userId ?? 7,
      f.currency ?? "VND",
      f.providerRef === undefined ? (status === "succeeded" ? `fake_${randomUUID()}` : null) : f.providerRef,
      status,
      f.failureCode === undefined ? (status === "failed" ? "card_declined" : null) : f.failureCode,
      f.key ?? randomUUID(),
      HASH,
      f.completed ?? status !== "processing",
    ],
  );
}

describe("payments: chống trừ tiền 2 lần", () => {
  it("vòng đời hợp lệ: processing -> succeeded", async () => {
    const orderId = await createHeldOrder();
    await insertPayment(orderId);
    await pool.query(
      `UPDATE payments SET status = 'succeeded', provider_ref = 'fake_1', completed_at = now()
        WHERE order_id = $1`,
      [orderId],
    );
  });

  it("một đơn KHÔNG thể có 2 payment đang xử lý (2 request song song khác mã)", async () => {
    const orderId = await createHeldOrder();
    await insertPayment(orderId);
    await assert.rejects(insertPayment(orderId), {
      code: UNIQUE_VIOLATION,
      constraint: "uq_payments_order_active",
    });
  });

  it("đơn đã có payment thành công thì KHÔNG thể bắt đầu payment mới", async () => {
    const orderId = await createHeldOrder();
    await insertPayment(orderId, { status: "succeeded" });
    await assert.rejects(insertPayment(orderId), { code: UNIQUE_VIOLATION, constraint: "uq_payments_order_active" });
    await assert.rejects(insertPayment(orderId, { status: "succeeded" }), {
      code: UNIQUE_VIOLATION,
      constraint: "uq_payments_order_active",
    });
  });

  it("thất bại bao nhiêu lần cũng được thử lại, rồi thành công 1 lần", async () => {
    const orderId = await createHeldOrder();
    await insertPayment(orderId, { status: "failed" });
    await insertPayment(orderId, { status: "failed", failureCode: "insufficient_funds" });
    await insertPayment(orderId, { status: "succeeded" });
  });

  it("cùng người + cùng Idempotency-Key -> chỉ 1 lần thử", async () => {
    const a = await createHeldOrder();
    const b = await createHeldOrder();
    await insertPayment(a, { status: "failed", key: "same-key-123" });
    await assert.rejects(insertPayment(b, { key: "same-key-123" }), {
      code: UNIQUE_VIOLATION,
      constraint: "uq_payments_user_idempotency",
    });
    // Người KHÁC dùng trùng chuỗi mã thì không sao (mã chỉ có nghĩa trong phạm vi 1 người)
    const c = await createHeldOrder(8);
    await insertPayment(c, { key: "same-key-123", userId: 8 });
  });

  it("mã giao dịch của cổng thanh toán không được trùng", async () => {
    await insertPayment(await createHeldOrder(), { status: "succeeded", providerRef: "fake_dup" });
    await assert.rejects(insertPayment(await createHeldOrder(), { status: "succeeded", providerRef: "fake_dup" }), {
      code: UNIQUE_VIOLATION,
      constraint: "uq_payments_provider_ref",
    });
  });

  it("payment phải thuộc một đơn có thật", async () => {
    await assert.rejects(insertPayment(999_999), { code: FOREIGN_KEY_VIOLATION });
  });
});

describe("payments: dữ liệu phải nhất quán", () => {
  const cases: [string, PaymentFields, string][] = [
    ["failed mà thiếu lý do", { status: "failed", failureCode: null }, "payment_failed_has_code"],
    ["succeeded mà có lý do thất bại", { status: "succeeded", failureCode: "card_declined" }, "payment_failed_has_code"],
    ["succeeded mà thiếu mã giao dịch", { status: "succeeded", providerRef: null }, "payment_succeeded_has_ref"],
    ["đang xử lý mà đã có thời điểm hoàn tất", { status: "processing", completed: true }, "payment_processing_not_completed"],
    ["đã xong mà thiếu thời điểm hoàn tất", { status: "failed", completed: false }, "payment_processing_not_completed"],
  ];
  for (const [label, fields, constraint] of cases) {
    it(`từ chối: ${label}`, async () => {
      await assert.rejects(insertPayment(await createHeldOrder(), fields), { code: CHECK_VIOLATION, constraint });
    });
  }

  it("từ chối: mã tiền tệ không đúng dạng 3 chữ in hoa", async () => {
    await assert.rejects(insertPayment(await createHeldOrder(), { currency: "vnd" }), { code: CHECK_VIOLATION });
  });
});

describe("tickets", () => {
  function insertTicket(orderId: number, ticketTypeId: number, code = newTicketCode(), status = "issued") {
    return pool.query(
      `INSERT INTO tickets (order_id, ticket_type_id, code, status, checked_in_at)
       VALUES ($1, $2, $3, $4, CASE WHEN $4 = 'checked_in' THEN now() END)`,
      [orderId, ticketTypeId, code, status],
    );
  }

  it("vé hợp lệ cho loại vé nằm trong đơn", async () => {
    const orderId = await createHeldOrder();
    await insertTicket(orderId, TT.rockGold);
    await insertTicket(orderId, TT.rockGold, newTicketCode(), "checked_in");
  });

  it("mã vé không được trùng", async () => {
    const orderId = await createHeldOrder();
    const code = newTicketCode();
    await insertTicket(orderId, TT.rockGold, code);
    await assert.rejects(insertTicket(orderId, TT.rockGold, code), {
      code: UNIQUE_VIOLATION,
      constraint: "uq_tickets_code",
    });
  });

  it("KHÔNG sinh được vé cho loại vé không có trong đơn (đơn mua Gold, vé Premium)", async () => {
    const orderId = await createHeldOrder();
    await assert.rejects(insertTicket(orderId, TT.rockPremium), {
      code: FOREIGN_KEY_VIOLATION,
      constraint: "fk_tickets_order_item",
    });
  });

  // DB chỉ kiểm tra được ĐỊNH DẠNG. Mã có NGẪU NHIÊN hay không (không đoán được) là việc
  // của code sinh mã (crypto.randomBytes) -> có test riêng ở tầng service.
  for (const [label, code] of [
    ["quá ngắn", "abc"],
    ["có ký tự ngoài base64url", "kT3x9QmZ2vR8pL1nYc7s+w"],
  ] as const) {
    it(`mã vé sai định dạng: ${label}`, async () => {
      await assert.rejects(insertTicket(await createHeldOrder(), TT.rockGold, code), { code: CHECK_VIOLATION });
    });
  }

  it("đã soát vé thì phải có thời điểm soát", async () => {
    const orderId = await createHeldOrder();
    await assert.rejects(
      pool.query(
        "INSERT INTO tickets (order_id, ticket_type_id, code, status) VALUES ($1, $2, $3, 'checked_in')",
        [orderId, TT.rockGold, newTicketCode()],
      ),
      { code: CHECK_VIOLATION, constraint: "ticket_checked_in_has_time" },
    );
  });
});

describe("Khóa ngoại tới users (phase 5 bước 3)", () => {
  it("không tạo được đơn của user không tồn tại", async () => {
    await assert.rejects(
      pool.query(
        `INSERT INTO orders (user_id, total, idempotency_key, request_hash, expires_at)
         VALUES (424242, 1000, $1, $2, now() + interval '10 minutes')`,
        [randomUUID(), HASH],
      ),
      { code: FOREIGN_KEY_VIOLATION, constraint: "fk_orders_user" },
    );
  });

  it("không tạo được payment của user không tồn tại", async () => {
    const orderId = await createHeldOrder();
    await assert.rejects(insertPayment(orderId, { userId: 424242 }), {
      code: FOREIGN_KEY_VIOLATION,
      constraint: "fk_payments_user",
    });
  });
});
