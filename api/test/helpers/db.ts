// Chuẩn bị database test: tạo nếu chưa có, dựng lại cấu trúc, đổ dữ liệu mẫu.
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { adminDbConfig, APP_DB_ROLE, config } from "../../src/config.ts";
import { createPool, pool } from "../../src/db.ts";
import { migrate, readSqlFile, syncAppRolePassword } from "../../scripts/lib/migrator.ts";

const SEED_FILE = path.resolve(import.meta.dirname, "../../../db/seed.sql");
const TEST_DB = config.db.database;

if (!TEST_DB.endsWith("_test")) {
  throw new Error(`An toàn: helper test chỉ chạy trên database *_test, đang là "${TEST_DB}"`);
}

export const adminPool = createPool(adminDbConfig());

// Chạy 1 lần mỗi file test: tạo DB nếu chưa có, xóa sạch, chạy toàn bộ migration
export async function setupTestDatabase(): Promise<void> {
  const serverPool = createPool({ ...adminDbConfig(), database: "postgres" });
  try {
    const { rowCount } = await serverPool.query("SELECT 1 FROM pg_database WHERE datname = $1", [TEST_DB]);
    if (rowCount === 0) {
      const client = await serverPool.connect();
      try {
        await client.query(`CREATE DATABASE ${client.escapeIdentifier(TEST_DB)}`);
      } finally {
        client.release();
      }
    }
  } finally {
    await serverPool.end();
  }

  const client = await adminPool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(client, () => {}); // im lặng, không in log migrate khi test
    await syncAppRolePassword(client, APP_DB_ROLE, config.db.password);
  } finally {
    client.release();
  }
}

// Chạy trước MỖI test: đưa dữ liệu về đúng trạng thái seed (không đơn nào, sold_qty = 0)
export async function resetData(): Promise<void> {
  await adminPool.query(await readSqlFile(SEED_FILE));
}

export async function closeAll(app?: FastifyInstance): Promise<void> {
  await app?.close();
  await pool.end();
  await adminPool.end();
}

// Bất biến quan trọng nhất: với MỌI loại vé, sold_qty = tổng qty trong các đơn CÒN GIỮ VÉ.
// Từ phase 4: chỉ đơn 'held' (kể cả đã quá hạn mà worker chưa nhả) và 'paid'. Đơn 'expired' đã trả vé.
export async function findInconsistentTicketTypes(): Promise<{ id: number; sold_qty: number; in_orders: number }[]> {
  const { rows } = await adminPool.query<{ id: number; sold_qty: number; in_orders: number }>(
    `SELECT tt.id, tt.sold_qty, COALESCE(SUM(oi.qty), 0)::int AS in_orders
       FROM ticket_types tt
       LEFT JOIN (order_items oi JOIN orders o ON o.id = oi.order_id AND o.status IN ('held', 'paid'))
              ON oi.ticket_type_id = tt.id
      GROUP BY tt.id
     HAVING tt.sold_qty <> COALESCE(SUM(oi.qty), 0)`,
  );
  return rows;
}

// Bất biến của thanh toán (phase 3). Trả về danh sách vi phạm, rỗng = đúng.
//  (9)  đơn paid <=> có ĐÚNG MỘT payment succeeded, và số tiền = orders.total
//  (10) đơn paid: số vé mỗi loại = qty; đơn chưa paid: không có vé nào
export async function findPaymentInconsistencies(): Promise<string[]> {
  const { rows } = await adminPool.query<{ problem: string }>(
    `SELECT format('đơn %s (%s) có %s payment succeeded', o.id, o.status, count(p.id)) AS problem
       FROM orders o
       LEFT JOIN payments p ON p.order_id = o.id AND p.status = 'succeeded'
      GROUP BY o.id
     HAVING (o.status = 'paid') <> (count(p.id) = 1) OR count(p.id) > 1
     UNION ALL
     SELECT format('payment %s: số tiền %s khác tổng đơn %s', p.id, p.amount, o.total)
       FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE p.amount <> o.total
     UNION ALL
     SELECT format('đơn %s (%s), loại vé %s: %s vé, qty %s', o.id, o.status, oi.ticket_type_id, count(t.id), oi.qty)
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN tickets t ON t.order_id = o.id AND t.ticket_type_id = oi.ticket_type_id
      GROUP BY o.id, oi.ticket_type_id, oi.qty
     HAVING count(t.id) <> CASE WHEN o.status = 'paid' THEN oi.qty ELSE 0 END`,
  );
  return rows.map((r) => r.problem);
}

export async function soldQty(ticketTypeId: number): Promise<number> {
  const { rows } = await adminPool.query<{ sold_qty: number }>(
    "SELECT sold_qty FROM ticket_types WHERE id = $1",
    [ticketTypeId],
  );
  return rows[0]?.sold_qty ?? -1;
}

// ID loại vé trong dữ liệu seed (xem db/seed.sql)
export const TT = {
  rockPremium: 1, // 20 vé, 2.000.000đ
  rockGold: 2, // 50 vé, 1.000.000đ
  rockSilver: 3, // 100 vé, 500.000đ
  rockStandard: 4, // 200 vé, 300.000đ
  acousticPremium: 5,
  draftPremium: 9, // sự kiện nháp
} as const;
