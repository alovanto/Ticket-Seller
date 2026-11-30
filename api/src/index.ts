// Điểm khởi động khi CHẠY THẬT: tạo app, kiểm tra DB, mở cổng, tắt có trật tự.
// Toàn bộ route và xử lý lỗi nằm trong app.ts (test dùng chung).
import { buildApp } from "./app.ts";
import { config } from "./config.ts";
import { pool, checkDbConnection } from "./db.ts";

const app = await buildApp({ logger: true });

// Tắt đàng hoàng khi bấm Ctrl+C (SIGINT) hoặc khi hệ thống yêu cầu dừng (SIGTERM):
// 1) app.close(): ngừng nhận request mới, chờ request đang chạy xong
// 2) pool.end(): trả hết kết nối về cho Postgres
async function shutdown(signal: string) {
  app.log.info(`Nhận ${signal}, đang tắt server...`);
  try {
    await app.close();
    await pool.end();
    process.exit(0);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  // Database chưa sẵn sàng -> dừng ngay, không mở cổng nhận request
  await checkDbConnection();
  await app.listen({ host: config.server.host, port: config.server.port });
} catch (err) {
  app.log.error(err);
  await pool.end().catch(() => {});
  process.exit(1);
}
