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

// Chỉ nhận một trong các giá trị cho phép (gõ sai -> dừng ngay, không chạy với cấu hình lạ)
function oneOf<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new Error(`Biến môi trường ${name} phải là một trong: ${allowed.join(", ")}; đang là "${raw}".`);
  }
  return raw as T;
}

// Địa chỉ http(s) hợp lệ (sai -> dừng ngay lúc khởi động, không đợi tới lần thanh toán đầu tiên)
function optionalHttpUrl(name: string, fallback: string): string {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Biến môi trường ${name} không phải địa chỉ URL hợp lệ: "${raw}".`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Biến môi trường ${name} phải bắt đầu bằng http:// hoặc https://, đang là "${raw}".`);
  }
  return raw;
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

// Thanh toán và đối soát: đọc riêng để kiểm tra quan hệ giữa hai giá trị (bên dưới)
const gatewayTimeoutMs = optionalInt("PAYMENT_GATEWAY_TIMEOUT_MS", 10_000);
const reconcileGraceMs = optionalInt("RECONCILE_GRACE_MS", 120_000);
// Worker chỉ đụng tới payment 'processing' đã cũ hơn graceMs. Khoảng này phải dài hơn HẲN thời gian
// API chờ cổng trả lời, để không "đóng cửa" một lần thanh toán đang diễn ra bình thường.
if (reconcileGraceMs < 3 * gatewayTimeoutMs) {
  throw new Error(
    `RECONCILE_GRACE_MS (${reconcileGraceMs}) phải ít nhất gấp 3 lần PAYMENT_GATEWAY_TIMEOUT_MS (${gatewayTimeoutMs}).`,
  );
}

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
    // Địa chỉ cổng giả (tiến trình riêng: npm run fake-gateway). API và worker cùng gọi tới đây.
    fakeGatewayUrl: optionalHttpUrl("FAKE_GATEWAY_URL", "http://127.0.0.1:4010"),
    // Chờ cổng trả lời tối đa bao lâu (ms). Quá -> "không biết kết quả" (202), không treo request mãi.
    gatewayTimeoutMs,
  },
  // Worker nền (npm run worker) — phase 4
  worker: {
    // Bao lâu quét đơn quá hạn một lần (ms). Chỉ quyết định vé QUAY LẠI KHO chậm tối đa bao lâu,
    // không ảnh hưởng tính đúng: thanh toán tự so expires_at, không chờ worker.
    intervalMs: optionalInt("WORKER_INTERVAL_MS", 5000),
  },
  // Đối soát payment kẹt 'processing' (worker nền, phase 4)
  reconciliation: {
    // Bao lâu quét một lần (ms)
    intervalMs: optionalInt("RECONCILE_INTERVAL_MS", 10_000),
    // Payment phải cũ hơn bấy nhiêu (ms) mới bị đối soát: chừa thời gian cho lần thanh toán đang diễn ra
    graceMs: reconcileGraceMs,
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
