import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Kiểm tra QUYỀN của user "app" (user mà API dùng) ngay trong DB.
// Nếu ai đó lỡ cấp thêm quyền nguy hiểm trong một migration sau này, test này báo đỏ.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { pool } from "../src/db.ts";
import { closeAll, resetData, setupTestDatabase } from "./helpers/db.ts";

const INSUFFICIENT_PRIVILEGE = "42501";
const CHECK_VIOLATION = "23514";

before(async () => {
  await setupTestDatabase();
  await resetData();
});
after(() => closeAll());

describe("user app (quyền tối thiểu)", () => {
  it("đăng nhập đúng là user app, không phải superuser", async () => {
    const { rows } = await pool.query<{ user: string; superuser: boolean }>(
      "SELECT current_user AS user, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser",
    );
    assert.deepEqual(rows[0], { user: "app", superuser: false });
  });

  it("được đọc / thêm / sửa", async () => {
    await pool.query("SELECT count(*) FROM orders");
    await pool.query("UPDATE ticket_types SET price = price WHERE id = 1");
  });

  const forbidden: [string, string][] = [
    ["DELETE dòng", "DELETE FROM orders"],
    ["DELETE lịch sử thanh toán", "DELETE FROM payments"],
    ["DELETE vé", "DELETE FROM tickets"],
    ["DELETE tài khoản", "DELETE FROM users"],
    ["TRUNCATE tài khoản", "TRUNCATE users"],
    ["DELETE phiên đăng nhập (chỉ được thu hồi)", "DELETE FROM sessions"],
    ["TRUNCATE bảng thanh toán", "TRUNCATE payments"],
    ["TRUNCATE bảng", "TRUNCATE events"],
    ["DROP TABLE", "DROP TABLE order_items"],
    ["ALTER TABLE", "ALTER TABLE events ADD COLUMN hack TEXT"],
    ["xóa ràng buộc CHECK", "ALTER TABLE ticket_types DROP CONSTRAINT sold_not_over_total"],
    ["CREATE TABLE", "CREATE TABLE hack (id int)"],
    ["đọc schema_migrations", "SELECT * FROM schema_migrations"],
    ["CREATE ROLE", "CREATE ROLE hacker"],
    ["chạy lệnh hệ điều hành", "COPY (SELECT 1) TO PROGRAM 'id'"],
  ];
  for (const [label, sql] of forbidden) {
    it(`KHÔNG được ${label}`, async () => {
      await assert.rejects(pool.query(sql), { code: INSUFFICIENT_PRIVILEGE });
    });
  }

  it("có quyền UPDATE nhưng vẫn không bán quá vé được (CHECK chặn)", async () => {
    await assert.rejects(
      pool.query("UPDATE ticket_types SET sold_qty = total_qty + 1 WHERE id = 1"),
      { code: CHECK_VIOLATION },
    );
  });
});
