// PHẢI được import ĐẦU TIÊN trong mọi file test (trước mọi thứ đọc config).
// Trỏ toàn bộ test sang database RIÊNG, để chạy test không xóa dữ liệu dev.
process.env.POSTGRES_DB = process.env.TEST_POSTGRES_DB || "ticket_seller_test";
process.env.NODE_ENV = "test";
// app.inject() mặc định gửi "Host: localhost:80"
process.env.ALLOWED_HOSTS = "localhost:80";
// Giả lập một frontend hợp lệ để test chống CSRF
process.env.ALLOWED_ORIGINS = "https://ticket.example";
// app.inject() mặc định đến từ 127.0.0.1 -> đóng vai Nginx
process.env.TRUSTED_PROXIES = "127.0.0.1";
// Cố định luật nghiệp vụ, để test không phụ thuộc .env của từng máy
process.env.MAX_ACTIVE_HOLDS_PER_USER = "2";
// Giới hạn thời gian DB: cố định cho mọi máy. Đủ rộng để test song song 100 request không bị cắt oan,
// đủ ngắn để test "chờ khóa quá lâu" chạy nhanh (xem test/db-timeouts.test.ts)
process.env.DB_LOCK_TIMEOUT_MS = "1000";
process.env.DB_STATEMENT_TIMEOUT_MS = "3000";
process.env.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS = "5000";
// scrypt NHẸ cho test (~1 MiB, vài mili giây mỗi lần băm) thay vì 32 MiB. Tham số thật vẫn có 1 test riêng
// trong test/password.test.ts. Production từ chối tham số yếu thế này (config.ts).
process.env.SCRYPT_LOG_N = "10";
process.env.SCRYPT_R = "8";
process.env.SCRYPT_P = "1";
process.env.PASSWORD_MIN_LENGTH = "12";

if (!process.env.POSTGRES_DB.endsWith("_test")) {
  throw new Error(`Từ chối chạy test: database "${process.env.POSTGRES_DB}" không kết thúc bằng _test`);
}
// Phiên đăng nhập: cố định để test không phụ thuộc .env (cookie Secure -> tên "__Host-sid")
process.env.SESSION_TTL_DAYS = "30";
process.env.SESSION_IDLE_DAYS = "7";
process.env.SESSION_COOKIE_SECURE = "true";
// Chống dò mật khẩu: ngưỡng RẤT CAO cho test chung (nhiều test cố tình đăng nhập sai liên tục từ cùng 127.0.0.1,
// vd test đo thời gian trả lời). Test chống dò dùng ngưỡng nhỏ riêng: test/helpers/env-throttle.ts
process.env.AUTH_THROTTLE_WINDOW_MINUTES = "15";
process.env.AUTH_THROTTLE_DELAY_AFTER = "100000";
process.env.AUTH_THROTTLE_LOCK_AFTER = "200000";
process.env.AUTH_THROTTLE_IP_MAX_EMAILS = "100000";
process.env.AUTH_THROTTLE_REGISTER_MAX_PER_IP = "100000";
process.env.AUTH_THROTTLE_ACCOUNT_ALERT_FAILURES = "100000";
