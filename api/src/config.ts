// Đọc + kiểm tra toàn bộ cấu hình từ biến môi trường, MỘT lần, lúc khởi động.
// Thiếu biến bắt buộc -> ném lỗi ngay (fail fast), không đợi tới lúc có request.
import { isIP } from "node:net";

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

// Địa chỉ của các proxy được tin. CHỈ nhận địa chỉ IP cụ thể: "true", "*" hay cả dải mạng nghĩa là
// tin luôn lời khai IP của người lạ -> lớp chống dò mật khẩu vô dụng, nên dừng ngay lúc khởi động.
function trustedProxies(): string[] {
  const list = lowercaseList("TRUSTED_PROXIES", ["127.0.0.1"]);
  const bad = list.find((ip) => isIP(ip) === 0);
  if (bad !== undefined) {
    throw new Error(`TRUSTED_PROXIES chỉ nhận địa chỉ IP cụ thể, phân tách bằng dấu phẩy; "${bad}" không hợp lệ.`);
  }
  return list;
}

const serverPort = optionalInt("PORT", 3000);
// Cổng Nginx mở cho trình duyệt (docker-compose.yml đọc cùng biến này)
const webPort = optionalInt("WEB_PORT", 8088);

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

// Giới hạn thời gian ở phía Postgres cho MỌI kết nối của API và worker (không áp cho lệnh quản trị:
// migration tạo index có thể chạy lâu hợp lệ). Đổi trong .env, không cần sửa code.
const dbLockTimeoutMs = optionalInt("DB_LOCK_TIMEOUT_MS", 2_000);
const dbStatementTimeoutMs = optionalInt("DB_STATEMENT_TIMEOUT_MS", 5_000);
const dbIdleInTransactionTimeoutMs = optionalInt("DB_IDLE_IN_TRANSACTION_TIMEOUT_MS", 10_000);
// Chờ khóa xảy ra BÊN TRONG một câu lệnh. Nếu lock >= statement thì statement_timeout luôn nổ trước,
// lock_timeout thành vô dụng mà không ai biết -> từ chối khởi động thay vì chạy với cấu hình vô nghĩa.
if (dbLockTimeoutMs >= dbStatementTimeoutMs) {
  throw new Error(
    `DB_LOCK_TIMEOUT_MS (${dbLockTimeoutMs}) phải nhỏ hơn DB_STATEMENT_TIMEOUT_MS (${dbStatementTimeoutMs}).`,
  );
}

// ---------------------------------------------------------------------------
// Băm mật khẩu bằng scrypt (phase 5). Tham số đọc từ env, KHÔNG cố định trong code:
// mỗi chuỗi hash tự ghi lại tham số đã dùng, nên đổi tham số về sau vẫn kiểm tra được hash cũ.
//   N = 2^logN: độ "tốn" CPU + RAM; r: kích thước khối; p: số lần chạy song song.
//   RAM mỗi lần băm ≈ 128 * N * r byte (mặc định 2^15 * 8 * 128 = 32 MiB).
// ---------------------------------------------------------------------------
const scryptLogN = optionalInt("SCRYPT_LOG_N", 15);
const scryptR = optionalInt("SCRYPT_R", 8);
const scryptP = optionalInt("SCRYPT_P", 3);
const passwordMinLength = optionalInt("PASSWORD_MIN_LENGTH", 12);

// Trần bộ nhớ: tham số gõ nhầm (vd SCRYPT_LOG_N=25) sẽ đòi 4 GiB RAM cho MỖI lần đăng nhập -> sập server
const SCRYPT_MAX_MEMORY_BYTES = 256 * 1024 * 1024;
if (scryptLogN < 10 || scryptLogN > 20 || scryptR > 32 || scryptP > 16) {
  throw new Error("Tham số scrypt ngoài khoảng cho phép: SCRYPT_LOG_N 10–20, SCRYPT_R 1–32, SCRYPT_P 1–16.");
}
if (128 * 2 ** scryptLogN * scryptR > SCRYPT_MAX_MEMORY_BYTES) {
  throw new Error(`Tham số scrypt cần hơn ${SCRYPT_MAX_MEMORY_BYTES / 1024 / 1024} MiB RAM mỗi lần băm, quá lớn.`);
}
// Sàn an toàn của OWASP: N*r*p >= 2^13 * 8 * 10 (các bộ tham số tương đương 2^17/8/1, 2^15/8/3, 2^13/8/10).
// Chỉ ÉP trên production: dev/test được dùng tham số nhẹ cho nhanh (test đặt SCRYPT_LOG_N=10).
// Production luôn "đóng chặt" (fail closed): cấu hình yếu thì từ chối khởi động.
if (process.env.NODE_ENV === "production" && 2 ** scryptLogN * scryptR * scryptP < 2 ** 13 * 8 * 10) {
  throw new Error("Tham số scrypt quá yếu cho production (cần N*r*p >= 2^13*8*10, vd 2^15/8/3).");
}
// NIST SP 800-63B: tối thiểu 8; dự án chọn 12 (người dùng quyết, 2026-12-09)
if (passwordMinLength < 8 || passwordMinLength > 64) {
  throw new Error(`PASSWORD_MIN_LENGTH phải trong khoảng 8–64, đang là ${passwordMinLength}.`);
}

// Phiên đăng nhập (phase 5 bước 2). Người dùng chọn: tối đa 30 ngày, và hết hạn nếu 7 ngày không dùng.
const sessionTtlDays = optionalInt("SESSION_TTL_DAYS", 30);
const sessionIdleDays = optionalInt("SESSION_IDLE_DAYS", 7);
if (sessionIdleDays > sessionTtlDays) {
  throw new Error(`SESSION_IDLE_DAYS (${sessionIdleDays}) không được lớn hơn SESSION_TTL_DAYS (${sessionTtlDays}).`);
}
// Chống dò mật khẩu (phase 5 bước 4). Người dùng chọn: làm chậm + khóa tạm theo cặp (email + IP),
// không khóa cứng cả tài khoản (khóa cứng = ai cũng khóa được tài khoản người khác bằng cách cố tình gõ sai).
const throttleWindowMinutes = optionalInt("AUTH_THROTTLE_WINDOW_MINUTES", 15);
const throttleDelayAfter = optionalInt("AUTH_THROTTLE_DELAY_AFTER", 5);
const throttleLockAfter = optionalInt("AUTH_THROTTLE_LOCK_AFTER", 10);
if (throttleDelayAfter >= throttleLockAfter) {
  throw new Error(
    `AUTH_THROTTLE_DELAY_AFTER (${throttleDelayAfter}) phải NHỎ HƠN AUTH_THROTTLE_LOCK_AFTER (${throttleLockAfter}).`,
  );
}
const throttleIpMaxEmails = optionalInt("AUTH_THROTTLE_IP_MAX_EMAILS", 20);
const throttleRegisterMaxPerIp = optionalInt("AUTH_THROTTLE_REGISTER_MAX_PER_IP", 10);
const throttleAccountAlertFailures = optionalInt("AUTH_THROTTLE_ACCOUNT_ALERT_FAILURES", 50);

// Cookie chỉ gửi qua HTTPS. Dev trên http://localhost vẫn chạy (trình duyệt coi localhost là an toàn).
// Tắt (=false) chỉ để thử trên máy khác qua http trong mạng nội bộ; production BẮT BUỘC bật.
const sessionCookieSecure = oneOf("SESSION_COOKIE_SECURE", ["true", "false"] as const, "true") === "true";
if (process.env.NODE_ENV === "production" && !sessionCookieSecure) {
  throw new Error("SESSION_COOKIE_SECURE=false không được phép trên production.");
}

export const config = {
  server: {
    host: process.env.HOST || "127.0.0.1", // chỉ nghe trên máy mình
    port: serverPort,
    // Nginx nối vào API từ địa chỉ nào. Chỉ khi request đến từ đây thì X-Forwarded-For mới được dùng làm request.ip.
    trustedProxies: trustedProxies(),
  },
  security: {
    // Header Host được chấp nhận (chống DNS rebinding). Khi deploy: tên miền thật.
    allowedHosts: lowercaseList("ALLOWED_HOSTS", [
      `127.0.0.1:${serverPort}`,
      `localhost:${serverPort}`,
      `127.0.0.1:${webPort}`, // qua Nginx
      `localhost:${webPort}`,
    ]),
    // Origin được gửi request GHI (POST/PUT/PATCH/DELETE) — chống CSRF.
    // Trang web do Nginx phục vụ ở webPort nên origin của nó phải có ở đây.
    allowedOrigins: lowercaseList("ALLOWED_ORIGINS", [
      `http://127.0.0.1:${serverPort}`,
      `http://localhost:${serverPort}`,
      `http://127.0.0.1:${webPort}`,
      `http://localhost:${webPort}`,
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
  // Đăng ký / đăng nhập (phase 5)
  auth: {
    scrypt: { logN: scryptLogN, r: scryptR, p: scryptP },
    // Độ dài tối thiểu của mật khẩu, tính theo ký tự SAU khi chuẩn hóa Unicode (NFKC)
    passwordMinLength,
    session: {
      ttlDays: sessionTtlDays, // sống tối đa bao lâu kể từ lúc đăng nhập
      idleDays: sessionIdleDays, // không dùng quá bao lâu thì hết hạn
      cookieSecure: sessionCookieSecure,
      // Tiền tố "__Host-": trình duyệt CHỈ nhận cookie này khi có Secure, Path=/ và không có Domain
      // -> trang con khác (vd evil.ticket.vn) không ghi đè được cookie phiên. Không Secure thì không dùng được tiền tố.
      cookieName: sessionCookieSecure ? "__Host-sid" : "sid",
    },
    throttle: {
      // Chỉ đếm các lần thử trong khung này. Cũng là thời gian khóa tạm (tính từ lần sai cuối).
      windowMinutes: throttleWindowMinutes,
      // Cặp (email + IP) sai từ bấy nhiêu lần (kể từ lần đúng gần nhất) -> phải chờ 1s, 2s, 4s... (tối đa 60s)
      delayAfter: throttleDelayAfter,
      // ... sai tới bấy nhiêu lần -> khóa tạm cặp đó (IP khác vẫn đăng nhập được)
      lockAfter: throttleLockAfter,
      // Một IP sai trên bấy nhiêu email KHÁC NHAU -> chặn IP đó (credential stuffing)
      ipMaxEmails: throttleIpMaxEmails,
      // Một IP đăng ký bấy nhiêu lần trong khung -> chặn (dò email nào đã có tài khoản qua 409 EMAIL_TAKEN)
      registerMaxPerIp: throttleRegisterMaxPerIp,
      // Một tài khoản bị sai bấy nhiêu lần trong 1 giờ từ MỌI IP -> KHÔNG khóa, chỉ báo động + gửi thư cảnh báo
      accountAlertFailures: throttleAccountAlertFailures,
    },
  },
  // Không cho một truy vấn giữ chặt kết nối mãi: pool chỉ có 10 kết nối, 10 request kẹt là API đứng hình
  dbTimeouts: {
    // Chờ khóa (dòng, advisory lock) tối đa bao lâu. Quá -> hủy câu lệnh, ROLLBACK, API trả 503
    lockMs: dbLockTimeoutMs,
    // Một câu SQL chạy tối đa bao lâu (thiếu index, dữ liệu phình to...)
    statementMs: dbStatementTimeoutMs,
    // Mở transaction rồi đứng yên (bug quên COMMIT) tối đa bao lâu -> Postgres cắt kết nối, nhả khóa
    idleInTransactionMs: dbIdleInTransactionTimeoutMs,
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
