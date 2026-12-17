// npm run lab:setup — dựng lại database lab từ đầu: cấu trúc, sự kiện mẫu, một nạn nhân đã mua vé.
// Chạy lại bất cứ lúc nào muốn làm lại từ đầu.
import { randomUUID } from "node:crypto";
import path from "node:path";
import { readSqlFile, migrate, syncAppRolePassword } from "../../scripts/lib/migrator.ts";
import { adminDbConfig, APP_DB_ROLE, config } from "../../src/config.ts";
import { createPool, pool } from "../../src/db.ts";
import { FAKE_PAYMENT_METHODS, FakeGateway } from "../../src/payments/fake-gateway.ts";
import { createHeldOrder } from "../../src/services/orders.ts";
import { payOrder } from "../../src/services/payments.ts";
import { registerUser } from "../../src/services/users.ts";
import { assertLabOnly, LAB_DB } from "./guard.ts";

// Tài khoản giả, chỉ tồn tại trong database lab trên máy này
const VICTIM = { email: "nan-nhan@example.com", password: "mat khau cua bai lab" };
const SEED_FILE = path.resolve(import.meta.dirname, "../../../db/seed.sql");

async function createDatabaseIfMissing(): Promise<void> {
  const server = createPool({ ...adminDbConfig(), database: "postgres" });
  try {
    const { rowCount } = await server.query("SELECT 1 FROM pg_database WHERE datname = $1", [LAB_DB]);
    if (rowCount === 0) await server.query(`CREATE DATABASE ${LAB_DB}`); // hằng số trong code, không phải dữ liệu nhập vào
  } finally {
    await server.end();
  }
}

async function rebuild(): Promise<void> {
  const admin = createPool(adminDbConfig());
  const client = await admin.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(client, () => {});
    await syncAppRolePassword(client, APP_DB_ROLE, config.db.password);
    await client.query(await readSqlFile(SEED_FILE));
  } finally {
    client.release();
    await admin.end();
  }
}

try {
  assertLabOnly();
  await createDatabaseIfMissing();
  await rebuild();

  // Mua vé bằng đúng luồng thật của hệ thống, không chèn thẳng vào bảng vé
  const victim = await registerUser(VICTIM);
  const { order } = await createHeldOrder({
    userId: victim.id, idempotencyKey: randomUUID(), items: [{ ticket_type_id: 2, qty: 2 }],
  });
  await payOrder({
    gateway: new FakeGateway(), userId: victim.id, orderId: order.id, idempotencyKey: randomUUID(),
    paymentMethod: FAKE_PAYMENT_METHODS.success,
  });

  console.log(`✓ Database "${LAB_DB}" đã sẵn sàng.`);
  console.log(`  Nạn nhân: ${VICTIM.email}  |  mật khẩu: ${VICTIM.password}  |  có 2 vé Gold`);
} catch (err) {
  console.error("❌", (err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
