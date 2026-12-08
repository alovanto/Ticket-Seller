// Đọc + kiểm tra toàn bộ cấu hình từ biến môi trường, MỘT lần, lúc khởi động.
// Thiếu biến bắt buộc -> ném lỗi ngay (fail fast), không đợi tới lúc có request.

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(
      `Thiếu biến môi trường ${name}. Kiểm tra file .env ở thư mục gốc (copy từ .env.example).`,
    );
  }
  return value;
}

function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Biến môi trường ${name} phải là số nguyên dương, đang là "${raw}".`);
  }
  return n;
}

// Số nguyên >= 0 (cho phép 0, vd độ trễ giả lập)
function optionalNonNegativeInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`Biến môi trường ${name} phải là số nguyên >= 0, đang là "${raw}".`);
  }
  return n;
}

// Chỉ nhận một trong các giá trị cho phép (gõ sai -> dừng ngay, không chạy với cấu hình lạ)
function oneOf<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new Error(`Biến môi trường ${name} phải là một trong: ${allowed.join(", ")}; đang là "${raw}".`);
  }
  return raw as T;
}

// Mật khẩu: bắt buộc, đủ dài, và KHÔNG phải giá trị mẫu copy từ .env.example
const MIN_SECRET_LENGTH = 16;
const PLACEHOLDER_MARK = "doi_mat_khau"; // .env.example dùng chữ này cho mọi mật khẩu mẫu

function secret(name: string): string {
  const value = required(name);
  if (value.toLowerCase().includes(PLACEHOLDER_MARK)) {
    throw new Error(`${name} vẫn là mật khẩu MẪU từ .env.example — hãy đặt mật khẩu thật.`);
  }
  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(`${name} quá ngắn (${value.length} ký tự), cần ít nhất ${MIN_SECRET_LENGTH}.`);
  }
  return value;
}

// Tên user DB của API — phải khớp với db/migrations/002_create_app_role.sql
export const APP_DB_ROLE = "app";

function dbTarget() {
  return {
    host: process.env.POSTGRES_HOST || "127.0.0.1",
    port: optionalInt("POSTGRES_PORT", 5432),
    database: required("POSTGRES_DB"),
  };
}

// Danh sách phân tách bằng dấu phẩy, vd "a.com:443,b.com". Viết thường để so sánh.
function lowercaseList(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

const serverPort = optionalInt("PORT", 3000);

export const config = {
  server: {
    host: process.env.HOST || "127.0.0.1", // chỉ nghe trên máy mình
    port: serverPort,
  },
  security: {
    // Header Host được chấp nhận (chống DNS rebinding). Khi deploy: tên miền thật.
    allowedHosts: lowercaseList("ALLOWED_HOSTS", [`127.0.0.1:${serverPort}`, `localhost:${serverPort}`]),
    // Origin được gửi request GHI (POST/PUT/PATCH/DELETE) — chống CSRF.
    // Khi có frontend: thêm địa chỉ của frontend vào đây.
    allowedOrigins: lowercaseList("ALLOWED_ORIGINS", [
      `http://127.0.0.1:${serverPort}`,
      `http://localhost:${serverPort}`,
    ]),
  },
  // Luật nghiệp vụ chỉnh được không cần sửa code (đổi .env rồi khởi động lại API)
  orders: {
    // Mỗi người tối đa bao nhiêu đơn ĐANG GIỮ CHỖ cùng lúc (chống bot giữ vé không trả tiền)
    maxActiveHoldsPerUser: optionalInt("MAX_ACTIVE_HOLDS_PER_USER", 2),
  },
  payments: {
    // Cổng thanh toán đang dùng. Hiện chỉ có "fake" (giả lập); phase 10 thêm cổng thật
    // bằng một adapter mới (api/src/payments/), service và route không đổi.
    provider: oneOf("PAYMENT_PROVIDER", ["fake"] as const, "fake"),
    // Đơn vị tiền của toàn hệ thống (ISO 4217). Giá trong DB hiện tính bằng đồng.
    currency: "VND",
    // Cổng giả: thời gian "ngân hàng xử lý" (ms), để chạy thử thấy giống thật
    fakeLatencyMs: optionalNonNegativeInt("FAKE_PAYMENT_LATENCY_MS", 300),
  },
  // Worker nền (npm run worker) — phase 4
  worker: {
    // Bao lâu quét đơn quá hạn một lần (ms). Chỉ quyết định vé QUAY LẠI KHO chậm tối đa bao lâu,
    // không ảnh hưởng tính đúng: thanh toán tự so expires_at, không chờ worker.
    intervalMs: optionalInt("WORKER_INTERVAL_MS", 5000),
  },
  // API kết nối bằng user "app" quyền tối thiểu — KHÔNG cần mật khẩu admin
  db: {
    ...dbTarget(),
    user: APP_DB_ROLE,
    password: secret("APP_DB_PASSWORD"),
  },
} as const;

// Chỉ các lệnh quản trị (db:migrate / db:seed / db:reset) gọi hàm này.
// API server không bao giờ gọi -> tiến trình API không cần biết mật khẩu admin.
export function adminDbConfig() {
  const password = secret("POSTGRES_PASSWORD");
  if (password === config.db.password) {
    throw new Error("APP_DB_PASSWORD phải KHÁC POSTGRES_PASSWORD.");
  }
  return { ...dbTarget(), user: required("POSTGRES_USER"), password };
}
