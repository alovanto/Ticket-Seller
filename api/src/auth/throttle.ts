// Chống dò mật khẩu (phase 5 bước 4). Không biết gì về HTTP ngoài việc ném AppError 429.
//
// Người dùng chọn: LÀM CHẬM + KHÓA TẠM theo cặp (email + IP), không khóa cứng cả tài khoản.
//   A. Cặp (email + IP): sai >= delayAfter lần (kể từ lần đúng gần nhất, trong khung windowMinutes) -> phải chờ
//      1s, 2s, 4s... (tối đa 60s) sau lần sai cuối; sai >= lockAfter -> khóa tạm cặp đó windowMinutes phút.
//      Chủ thật ở IP khác KHÔNG bị ảnh hưởng -> kẻ xấu không khóa được tài khoản người khác.
//   B. Theo IP: sai trên >= ipMaxEmails email KHÁC NHAU -> chặn IP đó (credential stuffing: 1 máy thử danh sách
//      email + mật khẩu lộ từ trang khác). Đăng ký: >= registerMaxPerIp lần -> chặn (dò email qua 409 EMAIL_TAKEN).
//   C. Theo tài khoản: >= accountAlertFailures lần sai / 1 giờ từ MỌI IP -> KHÔNG chặn, chỉ báo động + thư cảnh báo.
//
// Bốn quyết định quan trọng:
//  1. "Bắt chờ" = trả 429 + Retry-After NGAY, không để server ngủ: server ngủ 4s mỗi request thì kẻ xấu gửi
//     1.000 request là cạn tài nguyên -> lớp phòng thủ biến thành vũ khí.
//  2. Kiểm tra TRƯỚC khi băm scrypt: bị chặn thì không tốn ~100ms CPU + 32 MiB RAM.
//  3. GHI SỔ TRƯỚC, ĐẾM SAU (beginAttempt): đếm trước rồi mới ghi thì 100 request bắn cùng lúc cùng thấy
//     "mới sai 4 lần" và cùng lọt (đọc -> kiểm tra -> ghi). Ghi trước: request thứ k đếm sau khi đã ghi, thấy
//     ít nhất k-1 lần khác đang chờ (pending, tính như lần sai) -> tối đa delayAfter request đi tiếp. Không cần khóa,
//     không giữ transaction trong lúc băm.
//  4. Đếm theo EMAIL, không theo user_id: email không tồn tại bị chặn y như email có thật.
import { isIPv4, isIPv6 } from "node:net";
import { config } from "../config.ts";
import { pool } from "../db.ts";
import { AppError } from "../errors.ts";

export type AttemptKind = "login" | "change_password" | "register";

const MAX_DELAY_SECONDS = 60;
// Mã lỗi nghĩa là "đoán sai": tính là một lần thử thất bại. Lỗi khác (vd 500) để nguyên 'pending'
// (vẫn bị đếm trong khung giờ, nên không lách được bằng cách cố tình gây lỗi).
const GUESS_FAILURES = new Set(["INVALID_CREDENTIALS", "INVALID_CURRENT_PASSWORD"]);

const t = () => config.auth.throttle;

// IPv4 (kể cả dạng IPv6 bọc IPv4 "::ffff:1.2.3.4") -> nguyên địa chỉ.
// IPv6 -> dải /64: một nhà mạng cấp cho MỘT khách cả dải /64 (2^64 địa chỉ), đếm từng địa chỉ thì kẻ xấu
// đổi địa chỉ mỗi lần thử là thoát.
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1] as string;
  if (isIPv4(ip)) return ip;
  if (isIPv6(ip)) return `${ipv6Prefix64(ip)}::/64`;
  return (ip || "unknown").slice(0, 64);
}

function ipv6Prefix64(ip: string): string {
  const addr = ip.split("%")[0] as string; // bỏ zone id (fe80::1%eth0)
  const [head = "", tail] = addr.split("::");
  const h = head ? head.split(":") : [];
  const tl = tail ? tail.split(":") : [];
  const groups = (parts: string[]) => parts.reduce((n, p) => n + (p.includes(".") ? 2 : 1), 0);
  const zeros = tail === undefined ? 0 : 8 - groups(h) - groups(tl);
  const full = [...h, ...Array<string>(zeros).fill("0"), ...tl];
  return full.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":");
}

function tooManyAttempts(retryAfterSeconds: number): AppError {
  const s = Math.max(1, Math.ceil(retryAfterSeconds));
  // CÙNG một câu cho mọi luật và mọi email (có thật hay không): không lộ thêm thông tin nào
  return new AppError(429, "TOO_MANY_ATTEMPTS", `Bạn đã thử quá nhiều lần. Vui lòng thử lại sau ${s} giây`, {
    "retry-after": String(s),
  });
}

// ---------------------------------------------------------------------------
// ① Ghi sổ lần thử (pending) rồi đếm. Bị chặn -> đánh dấu 'blocked' và ném 429. Được đi -> trả id lần thử.
// ---------------------------------------------------------------------------
export async function beginAttempt(kind: AttemptKind, email: string, ip: string): Promise<number> {
  const key = ipKey(ip);
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO auth_attempts (kind, email, ip_key) VALUES ($1, $2, $3) RETURNING id",
    [kind, email, key],
  );
  const id = (rows[0] as { id: number }).id;

  const retryAfter = kind === "register" ? await registerRetryAfter(id, key) : await guessRetryAfter(id, email, key);
  if (retryAfter !== null) {
    await pool.query("UPDATE auth_attempts SET outcome = 'blocked' WHERE id = $1", [id]);
    throw tooManyAttempts(retryAfter);
  }
  return id;
}

// Đăng nhập + đổi mật khẩu: luật B (IP) rồi luật A (cặp). Trả số giây phải chờ, hoặc null nếu được đi.
async function guessRetryAfter(id: number, email: string, key: string): Promise<number | null> {
  const { rows } = await pool.query<{ n: number; last_ago: number | null; emails: number }>(
    `WITH last_ok AS (
       SELECT max(created_at) AS at FROM auth_attempts
        WHERE email = $1 AND ip_key = $2 AND kind IN ('login', 'change_password') AND outcome = 'success'
          AND created_at > now() - make_interval(mins => $3)
     ),
     pair AS (
       -- pending tính như lần sai: đó là các request đang chạy song song (xem quyết định 3)
       SELECT count(*)::int AS n, max(a.created_at) AS last_at
         FROM auth_attempts a, last_ok
        WHERE a.email = $1 AND a.ip_key = $2 AND a.kind IN ('login', 'change_password')
          AND a.outcome IN ('failure', 'pending') AND a.id <> $4
          AND a.created_at > now() - make_interval(mins => $3)
          AND (last_ok.at IS NULL OR a.created_at > last_ok.at)
     ),
     ip AS (
       SELECT count(DISTINCT email)::int AS emails FROM auth_attempts
        WHERE ip_key = $2 AND kind IN ('login', 'change_password')
          AND outcome IN ('failure', 'pending') AND id <> $4
          AND created_at > now() - make_interval(mins => $3)
     )
     -- last_ago: lần sai cuối cách đây bao nhiêu giây (giờ của DB: một đồng hồ chung cho mọi tiến trình)
     SELECT pair.n, extract(epoch FROM now() - pair.last_at)::float8 AS last_ago, ip.emails FROM pair, ip`,
    [email, key, t().windowMinutes, id],
  );
  const { n, last_ago, emails } = rows[0] as { n: number; last_ago: number | null; emails: number };
  const window = t().windowMinutes * 60;
  const ago = last_ago ?? 0;

  if (emails >= t().ipMaxEmails) return window; // B: IP này đang rải mật khẩu lên nhiều tài khoản
  if (n >= t().lockAfter) return window - ago; // A: khóa tạm tới khi lần sai cuối ra khỏi khung giờ
  if (n >= t().delayAfter) {
    const wait = Math.min(2 ** (n - t().delayAfter), MAX_DELAY_SECONDS) - ago; // 1s, 2s, 4s... sau lần sai cuối
    if (wait > 0) return wait;
  }
  return null;
}

async function registerRetryAfter(id: number, key: string): Promise<number | null> {
  const { rows } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM auth_attempts
      WHERE ip_key = $1 AND kind = 'register' AND outcome <> 'blocked' AND id <> $2
        AND created_at > now() - make_interval(mins => $3)`,
    [key, id, t().windowMinutes],
  );
  return (rows[0]?.n ?? 0) >= t().registerMaxPerIp ? t().windowMinutes * 60 : null;
}

// ---------------------------------------------------------------------------
// ② Ghi kết quả. Lần sai -> kiểm tra luật C (báo động theo tài khoản). Trả true nếu vừa ghi thư cảnh báo.
// ---------------------------------------------------------------------------
async function finishAttempt(
  id: number,
  email: string,
  outcome: "success" | "failure",
  checkAlert = false,
): Promise<boolean> {
  await pool.query("UPDATE auth_attempts SET outcome = $2 WHERE id = $1", [id, outcome]);
  if (outcome === "success" || !checkAlert) return false;

  // Chỉ khi email là tài khoản có thật; tối đa 1 thư / giờ (NOT EXISTS). Hai request cùng vượt ngưỡng đúng lúc
  // có thể ghi 2 thư: chấp nhận được (thư cảnh báo trùng còn hơn mất thư, xem "ít nhất một lần").
  const { rowCount } = await pool.query(
    `INSERT INTO email_outbox (user_id, to_email, kind)
     SELECT u.id, u.email, 'suspicious_login_attempts' FROM users u
      WHERE u.email = $1
        AND (SELECT count(*) FROM auth_attempts
              WHERE email = $1 AND kind IN ('login', 'change_password') AND outcome = 'failure'
                AND created_at > now() - interval '1 hour') >= $2
        AND NOT EXISTS (SELECT 1 FROM email_outbox o
                         WHERE o.user_id = u.id AND o.kind = 'suspicious_login_attempts'
                           AND o.created_at > now() - interval '1 hour')`,
    [email, t().accountAlertFailures],
  );
  return rowCount === 1;
}

// ---------------------------------------------------------------------------
// Bọc một hành động cần chống dò: ghi sổ + kiểm tra -> chạy fn -> ghi kết quả.
// ---------------------------------------------------------------------------
export async function throttled<T>(
  attempt: { kind: AttemptKind; email: string; ip: string; onAlert?: () => void },
  fn: () => Promise<T>,
): Promise<T> {
  const id = await beginAttempt(attempt.kind, attempt.email, attempt.ip);
  let result: T;
  try {
    result = await fn();
  } catch (err) {
    // Đăng ký: mọi lần thử bị từ chối (409 EMAIL_TAKEN, 400) đều đã được đếm theo IP, ghi 'failure' cho rõ.
    const guessFailed = err instanceof AppError && (attempt.kind === "register" || GUESS_FAILURES.has(err.code));
    if (guessFailed && (await finishAttempt(id, attempt.email, "failure", attempt.kind !== "register"))) {
      attempt.onAlert?.();
    }
    throw err;
  }
  await finishAttempt(id, attempt.email, "success");
  return result;
}
