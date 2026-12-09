// Điểm khởi động của CỔNG THANH TOÁN GIẢ chạy riêng: npm run fake-gateway
//
// Đóng vai "hệ thống của bên khác" (VNPay, Stripe...). API và worker gọi tới đây qua HTTP.
// Cố tình KHÔNG import config.ts: cổng thanh toán là bên ngoài, không dùng tới database hay mật khẩu
// của mình (config.ts bắt buộc có APP_DB_PASSWORD). Chỉ đọc 2 biến môi trường của riêng nó.
import { FakeGateway } from "./payments/fake-gateway.ts";
import { buildFakeGatewayServer } from "./payments/fake-gateway-server.ts";

if (process.env.NODE_ENV === "production") {
  console.error("Cổng thanh toán GIẢ không được chạy khi NODE_ENV=production.");
  process.exit(1);
}

function nonNegativeInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    console.error(`Biến môi trường ${name} phải là số nguyên >= 0, đang là "${raw}".`);
    process.exit(1);
  }
  return n;
}

const port = nonNegativeInt("FAKE_GATEWAY_PORT", 4010);
// Thời gian "ngân hàng xử lý" mỗi lần trừ tiền (ms), để chạy thử thấy giống thật
const latencyMs = nonNegativeInt("FAKE_PAYMENT_LATENCY_MS", 300);

const app = buildFakeGatewayServer(new FakeGateway({ latencyMs }), { logger: true });

async function shutdown(signal: string) {
  app.log.info(`Nhận ${signal}, đang tắt cổng giả (sổ giao dịch trong bộ nhớ sẽ mất)...`);
  await app.close();
  process.exit(0);
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  // Chỉ nghe trên máy mình: dịch vụ này không có xác thực
  await app.listen({ host: "127.0.0.1", port });
  app.log.info("Cổng thanh toán GIẢ đã chạy. Khởi động lại = mất sổ giao dịch (cổng thật thì không).");
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
