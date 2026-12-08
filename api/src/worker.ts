// Điểm khởi động của WORKER NỀN (phase 4): npm run worker
//
// Một tiến trình riêng, tách khỏi API (mô hình "web + worker"): API sập thì vé quá hạn vẫn
// được nhả; API chạy 3 bản thì worker vẫn chỉnh số bản riêng. Hai tiến trình không nói chuyện
// trực tiếp với nhau — gặp nhau ở Postgres, nên mọi luật đúng/sai nằm trong SQL (expiry.ts).
// Chạy 2 worker cùng lúc vẫn đúng (FOR UPDATE SKIP LOCKED), chỉ là không cần thiết.
import { config } from "./config.ts";
import { checkDbConnection, pool } from "./db.ts";
import { releaseExpiredHolds } from "./services/expiry.ts";
import { jsonLog as log, startWorker } from "./worker-loop.ts";

// Mỗi lượt nhả tối đa bấy nhiêu đơn trong MỘT transaction: đủ lớn để dọn nhanh,
// đủ nhỏ để transaction ngắn, khóa ít dòng, không làm khách đang mua phải chờ.
const BATCH_SIZE = 100;

// Thời gian tối đa cho việc tắt. docker stop chờ 10 giây rồi giết hẳn (SIGKILL);
// tự thoát trước mốc đó để còn kịp ghi log lý do.
const SHUTDOWN_TIMEOUT_MS = 8_000;

async function releaseOnce(): Promise<boolean> {
  const { expiredOrderIds, released } = await releaseExpiredHolds(BATCH_SIZE);
  // Chỉ ghi log khi CÓ việc -> 5 giây một dòng "không có gì" sẽ làm ngập log
  if (expiredOrderIds.length > 0) {
    log.info("Đã nhả vé đơn quá hạn", { orders: expiredOrderIds.length, order_ids: expiredOrderIds, released });
  }
  // Lấy đủ cả lô -> có thể còn đơn quá hạn -> báo vòng lặp chạy tiếp ngay
  return expiredOrderIds.length === BATCH_SIZE;
}

try {
  // DB chưa sẵn sàng -> dừng ngay với lỗi rõ ràng, giống API
  await checkDbConnection();
} catch (err) {
  log.error("Không kết nối được Postgres, worker dừng", { error: (err as Error).message });
  await pool.end().catch(() => {});
  process.exit(1);
}

const worker = startWorker({ intervalMs: config.worker.intervalMs, runOnce: releaseOnce, log });
log.info("Worker đã chạy", { interval_ms: config.worker.intervalMs, batch_size: BATCH_SIZE });

// Tắt an toàn khi bấm Ctrl+C (SIGINT) hoặc khi Docker/hệ thống yêu cầu dừng (SIGTERM):
// 1) không bắt đầu lượt mới, chờ lượt đang chạy COMMIT xong
// 2) trả hết kết nối về Postgres
// 3) thoát với mã 0
// Nhận tín hiệu lần 2 (bấm Ctrl+C thêm lần nữa) -> thoát NGAY. Transaction dở sẽ bị Postgres
// ROLLBACK khi kết nối đứt, nên dữ liệu vẫn không hỏng, chỉ là lượt đó làm lại sau.
let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) {
    log.error(`Nhận ${signal} lần nữa, thoát ngay`);
    process.exit(1);
  }
  shuttingDown = true;
  log.info(`Nhận ${signal}, đang tắt worker (chờ lượt đang chạy xong)...`);

  // Lưới an toàn: lượt đang chạy treo (vd DB không trả lời) thì không chờ mãi.
  // unref(): bộ hẹn giờ này không tự giữ tiến trình sống nếu mọi việc khác đã xong.
  setTimeout(() => {
    log.error(`Quá ${SHUTDOWN_TIMEOUT_MS}ms chưa tắt xong, thoát cưỡng bức`);
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  try {
    await worker.stop();
    await pool.end();
    log.info("Worker đã tắt");
    process.exit(0);
  } catch (err) {
    log.error("Lỗi khi tắt worker", { error: (err as Error).message });
    process.exit(1);
  }
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
