// Vé đã xuất: sinh mã vé và đọc vé. Không biết gì về HTTP.
import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db.ts";

// Mã vé = 128 bit ngẫu nhiên từ bộ sinh số an toàn mật mã, dạng base64url (đúng 22 ký tự).
// Đoán trúng một mã có thật gần như bất khả thi (2^128 khả năng) -> mã vé dùng như "chìa khóa"
// vào cửa được. KHÔNG dùng Math.random (đoán được) hay id tự tăng (có vé 100 là đoán được vé 101).
export function newTicketCode(): string {
  return randomBytes(16).toString("base64url");
}

export type TicketView = {
  code: string;
  status: string;
  order_id: number;
  ticket_type_id: number;
  ticket_type_name: string;
  event_id: number;
  event_name: string;
  venue: string;
  starts_at: Date;
  issued_at: Date;
};

const TICKET_SELECT = `
  SELECT t.code, t.status, t.order_id, t.ticket_type_id,
         tt.name AS ticket_type_name,
         e.id AS event_id, e.name AS event_name, e.venue, e.starts_at,
         t.created_at AS issued_at
    FROM tickets t
    JOIN orders o        ON o.id = t.order_id
    JOIN ticket_types tt ON tt.id = t.ticket_type_id
    JOIN events e        ON e.id = tt.event_id`;

// Xuất vé cho MỌI dòng của đơn: mỗi đơn vị qty = 1 tấm vé, mỗi tấm 1 mã riêng.
// Chạy TRONG transaction thanh toán (nhận client): hoặc có đủ vé + đơn paid, hoặc không có gì.
// Hiếm hoi trùng mã -> UNIQUE(code) báo lỗi -> cả transaction ROLLBACK -> payment vẫn 'processing'
// -> khách gửi lại cùng Idempotency-Key là chạy lại bước này với mã mới (tự chữa).
export async function issueTicketsForOrder(client: PoolClient, orderId: number): Promise<void> {
  const { rows } = await client.query<{ ticket_type_id: number; qty: number }>(
    "SELECT ticket_type_id, qty FROM order_items WHERE order_id = $1 ORDER BY ticket_type_id",
    [orderId],
  );
  const typeIds: number[] = [];
  const codes: string[] = [];
  for (const row of rows) {
    for (let i = 0; i < row.qty; i++) {
      typeIds.push(row.ticket_type_id);
      codes.push(newTicketCode());
    }
  }
  await client.query(
    `INSERT INTO tickets (order_id, ticket_type_id, code)
     SELECT $1, * FROM unnest($2::bigint[], $3::text[])`,
    [orderId, typeIds, codes],
  );
}

// Vé của một đơn — chỉ khi đơn thuộc về user này (chống IDOR)
export async function listTicketsForOrder(userId: number, orderId: number): Promise<TicketView[]> {
  const { rows } = await pool.query<TicketView>(
    `${TICKET_SELECT} WHERE o.user_id = $1 AND o.id = $2 ORDER BY t.ticket_type_id, t.id`,
    [userId, orderId],
  );
  return rows;
}

// "Vé của tôi": mọi vé thuộc các đơn của user này, sự kiện sắp diễn ra trước
export async function listTicketsForUser(userId: number): Promise<TicketView[]> {
  const { rows } = await pool.query<TicketView>(
    `${TICKET_SELECT} WHERE o.user_id = $1 ORDER BY e.starts_at, t.order_id, t.ticket_type_id, t.id`,
    [userId],
  );
  return rows;
}
