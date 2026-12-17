// npm run lab:event — lấy nội dung event-name.txt đặt làm tên sự kiện số 1.
// Đóng vai "người tổ chức sự kiện" nhập tên. Đọc từ file vì gõ dấu nháy trong PowerShell rất dễ bị biến dạng.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pool } from "../../src/db.ts";
import { assertLabOnly } from "./guard.ts";

try {
  assertLabOnly();
  const text = await readFile(path.join(import.meta.dirname, "event-name.txt"), "utf8");
  const name = text.replace(/^﻿/, "").trim();
  if (name === "") throw new Error("event-name.txt đang trống.");
  // Dùng tham số $1: SQL an toàn, và mã độc vào database NGUYÊN VẸN. Chống SQL injection không chống được XSS.
  const { rowCount } = await pool.query("UPDATE events SET name = $1 WHERE id = 1", [name]);
  if (rowCount !== 1) throw new Error("Chưa có sự kiện số 1, hãy chạy npm run lab:setup trước.");
  console.log("✓ Tên sự kiện số 1 bây giờ là:\n" + name);
} catch (err) {
  console.error("❌", (err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
