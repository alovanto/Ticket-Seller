// Phiên đăng nhập (phase 5 bước 2): tạo, tra, thu hồi. Không biết gì về HTTP ngoài việc đọc/ghi cookie.
//
// Cookie chỉ chứa token ngẫu nhiên 32 byte. DB lưu SHA-256 của token. Token đã đủ ngẫu nhiên (2^256 khả năng)
// nên băm NHANH là đủ, không cần scrypt: scrypt chậm là để chống dò mật khẩu do NGƯỜI đặt (dễ đoán).
import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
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

const newToken = () => randomBytes(TOKEN_BYTES).toString("base64url");

// Tạo phiên mới khi đăng nhập đúng. Trả token THẬT để đặt vào cookie (DB chỉ giữ bản băm),
// hoặc null nếu mật khẩu vừa bị đổi ngay lúc đang đăng nhập.
//
// verifiedPasswordHash: hash mà đăng nhập VỪA kiểm tra mật khẩu đúng. Phiên chỉ được tạo nếu users vẫn đang
// mang đúng hash đó, và phiên lấy session_version NGAY TRONG câu này. Hai trường hợp chen ngang với đổi mật khẩu:
//  - đổi mật khẩu COMMIT trước câu này -> hash đã khác -> 0 dòng -> không tạo phiên (null).
//  - câu này chạy trước khi đổi mật khẩu COMMIT -> phiên mang session_version CŨ -> đổi mật khẩu tăng version
//    -> phiên này tự chết ở getSessionUser. Không cần khóa: version được so ở MỌI request.
// Nếu chỉ "kiểm tra mật khẩu rồi INSERT" như trước, phiên tạo sau lúc đổi mật khẩu sẽ mang version MỚI
// dù được cấp bằng mật khẩu CŨ -> kẻ biết mật khẩu cũ vẫn ở lại trong tài khoản.
export async function createSession(userId: number, verifiedPasswordHash: string): Promise<string | null> {
  const token = newToken();
  const { rowCount } = await pool.query(
    `INSERT INTO sessions (user_id, token_hash, session_version, expires_at)
     SELECT u.id, $2, u.session_version, now() + make_interval(days => $3)
       FROM users u
      WHERE u.id = $1 AND u.password_hash = $4`,
    [userId, hashToken(token), s().ttlDays, verifiedPasswordHash],
  );
  return rowCount === 1 ? token : null;
}

// Tạo phiên BÊN TRONG một transaction đang chạy (đổi mật khẩu cấp phiên mới cho máy đang dùng),
// với session_version mà transaction đó vừa đặt.
export async function createSessionInTx(client: PoolClient, userId: number, sessionVersion: number): Promise<string> {
  const token = newToken();
  await client.query(
    `INSERT INTO sessions (user_id, token_hash, session_version, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
    [userId, hashToken(token), sessionVersion, s().ttlDays],
  );
  return token;
}

// Vô hiệu MỌI phiên của user (đổi mật khẩu, đăng xuất mọi thiết bị). Gọi trong transaction đang giữ dòng users.
//  ① tăng session_version: đây là thứ THẬT SỰ chặn truy cập (getSessionUser so version), bắt cả phiên
//    đang được tạo chen ngang mà câu ② chưa thấy.
//  ② đặt revoked_at cho các phiên đang mở: để lại dấu vết điều tra "phiên nào bị đóng lúc nào".
// Trả version mới, để cấp phiên mới (nếu cần) với đúng version đó.
export async function revokeAllSessionsInTx(client: PoolClient, userId: number): Promise<number> {
  const { rows } = await client.query<{ session_version: number }>(
    "UPDATE users SET session_version = session_version + 1 WHERE id = $1 RETURNING session_version",
    [userId],
  );
  const version = rows[0]?.session_version;
  if (version === undefined) throw new Error(`Không tìm thấy user ${userId}`);
  await client.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
  return version;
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
        AND s.session_version = u.session_version -- đổi mật khẩu / đăng xuất mọi nơi -> phiên cũ chết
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
  if (user) return user;
  if (await wasRevokedBySecurityChange(request)) {
    // Câu CHUNG cho cả đổi mật khẩu lẫn "đăng xuất mọi thiết bị": không nói đổi gì, lúc nào, ở máy nào.
    // Người cầm phiên này (có thể là kẻ xấu) vốn đã biết mình mất quyền vì nhận 401; báo lý do không cho họ thêm
    // lợi thế, nhưng giúp chủ thật hiểu chuyện gì xảy ra trên thiết bị cũ của mình.
    throw new AppError(401, "SESSION_REVOKED",
      "Phiên đăng nhập đã kết thúc do thay đổi bảo mật trên tài khoản. Vui lòng đăng nhập lại");
  }
  throw new AppError(401, "UNAUTHENTICATED", "Bạn chưa đăng nhập hoặc phiên đã hết hạn");
}

// Phiên có thật nhưng mang mã ổ khóa CŨ = bị vô hiệu do đổi mật khẩu / đăng xuất mọi thiết bị.
// (Tự đăng xuất hay hết hạn thì mã vẫn khớp -> không rơi vào đây -> UNAUTHENTICATED như cũ.)
// Chỉ chạy khi phiên đã không hợp lệ: request bình thường không tốn thêm câu SQL nào.
async function wasRevokedBySecurityChange(request: FastifyRequest): Promise<boolean> {
  const token = readToken(request);
  if (!token) return false;
  const { rows } = await pool.query(
    `SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.session_version < u.session_version`,
    [hashToken(token)],
  );
  return rows.length > 0;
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
