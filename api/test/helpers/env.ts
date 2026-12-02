// PHẢI được import ĐẦU TIÊN trong mọi file test (trước mọi thứ đọc config).
// Trỏ toàn bộ test sang database RIÊNG, để chạy test không xóa dữ liệu dev.
process.env.POSTGRES_DB = process.env.TEST_POSTGRES_DB || "ticket_seller_test";
process.env.NODE_ENV = "test";
// app.inject() mặc định gửi "Host: localhost:80"
process.env.ALLOWED_HOSTS = "localhost:80";
// Giả lập một frontend hợp lệ để test chống CSRF
process.env.ALLOWED_ORIGINS = "https://ticket.example";
// Cố định luật nghiệp vụ, để test không phụ thuộc .env của từng máy
process.env.MAX_ACTIVE_HOLDS_PER_USER = "2";

if (!process.env.POSTGRES_DB.endsWith("_test")) {
  throw new Error(`Từ chối chạy test: database "${process.env.POSTGRES_DB}" không kết thúc bằng _test`);
}
