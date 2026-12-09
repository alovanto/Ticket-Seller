// Phiên đăng nhập (phase 5 bước 2): tạo, tra, thu hồi. Không biết gì về HTTP ngoài việc đọc/ghi cookie.
//
// Cookie chỉ chứa token ngẫu nhiên 32 byte. DB lưu SHA-256 của token. Token đã đủ ngẫu nhiên (2^256 khả năng)
// nên băm NHANH là đủ, không cần scrypt: scrypt chậm là để chống dò mật khẩu do NGƯỜI đặt (dễ đoán).
import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.ts";
import { pool } from "../db.ts";
import { AppError } from "../errors.ts";

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 byte base64url
// Cập nhật last_seen_at tối đa 1 lần/giờ: hạn "7 ngày không dùng" không cần chính xác tới giây,
// còn ghi DB ở MỌI request thì rất tốn (mỗi lần xem trang lại thành một lần ghi).
const TOUCH_INTERVAL = "1 hour";

export type SessionUser = { sessionId: number; user: { id: number; email: string; created_at: Date } };

const s = () => config.auth.session;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Tạo phiên mới (gọi khi đăng nhập đúng). Trả token THẬT để đặt vào cookie; DB chỉ giữ bản băm.
export async function createSession(userId: number): Promise<string> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  await pool.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3))`,
    [userId, hashToken(token), s().ttlDays],
  );
  return token;
}

function readToken(request: FastifyRequest): string | null {
  const token = request.cookies[s().cookieName];
  // Cookie sai định dạng thì coi như không có: khỏi tốn một câu SQL cho rác
  return token && TOKEN_PATTERN.test(token) ? token : null;
}

// Tra phiên của request: còn hạn tuyệt đối, chưa quá hạn "không dùng", chưa bị thu hồi.
// Không có / không hợp lệ -> null (route nào bắt buộc đăng nhập thì dùng requireUser).
export async function getSessionUser(request: FastifyRequest): Promise<SessionUser | null> {
  const token = readToken(request);
  if (!token) return null;

  const { rows } = await pool.query<{ session_id: number; id: number; email: string; created_at: Date; needs_touch: boolean }>(
    `SELECT s.id AS session_id, u.id, u.email, u.created_at,
            s.last_seen_at < now() - $3::interval AS needs_touch
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
        AND s.last_seen_at > now() - make_interval(days => $2)`,
    [hashToken(token), s().idleDays, TOUCH_INTERVAL],
  );
  const row = rows[0];
  if (!row) return null;

  if (row.needs_touch) {
    // Điều kiện lặp lại trong WHERE: 2 request song song cùng thấy "cần cập nhật" thì chỉ 1 câu thật sự ghi
    await pool.query(
      "UPDATE sessions SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - $2::interval",
      [row.session_id, TOUCH_INTERVAL],
    );
  }
  return { sessionId: row.session_id, user: { id: row.id, email: row.email, created_at: row.created_at } };
}

export async function requireUser(request: FastifyRequest): Promise<SessionUser> {
  const user = await getSessionUser(request);
  if (!user) throw new AppError(401, "UNAUTHENTICATED", "Bạn chưa đăng nhập hoặc phiên đã hết hạn");
  return user;
}

// Thu hồi phiên mà request đang mang (đăng xuất, hoặc trước khi cấp phiên mới lúc đăng nhập lại).
// Không có cookie / phiên đã thu hồi: không làm gì (đăng xuất 2 lần vẫn ổn).
export async function revokeRequestSession(request: FastifyRequest): Promise<void> {
  const token = readToken(request);
  if (!token) return;
  await pool.query(
    "UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
    [hashToken(token)],
  );
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(s().cookieName, token, {
    httpOnly: true, // JavaScript trên trang KHÔNG đọc được -> lỗi XSS sau này cũng không lấy được phiên
    secure: s().cookieSecure, // chỉ gửi qua HTTPS
    sameSite: "lax", // trang lạ không gửi kèm cookie khi POST sang (lớp thứ 2 chống CSRF, sau security.ts)
    path: "/",
    maxAge: s().ttlDays * 24 * 60 * 60, // giây; hạn thật vẫn do DB quyết định
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(s().cookieName, { httpOnly: true, secure: s().cookieSecure, sameSite: "lax", path: "/" });
}
