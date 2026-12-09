// Đăng nhập nhanh cho test đơn hàng / thanh toán (phase 5 bước 3).
// Ghi thẳng user + phiên vào DB rồi trả header cookie, bỏ qua /register và /login: 270+ test mà test nào
// cũng băm scrypt rồi gọi /login thì chậm, và các test đó không kiểm tra đăng nhập (login.test.ts lo việc đó).
// Cookie vẫn đi qua ĐÚNG đường tra phiên thật (requireUser), không có "cửa sau" nào trong code chính.
import { createHash } from "node:crypto";
import { hashPassword } from "../../src/auth/password.ts";
import { hashToken } from "../../src/auth/session.ts";
import { config } from "../../src/config.ts";
import { adminPool } from "./db.ts";

let passwordHash: Promise<string> | null = null;

// Token cố định theo id (43 ký tự base64url, đúng định dạng token thật): gọi asUser(7) song song
// 100 lần vẫn chỉ ra MỘT phiên, và test vẫn viết "user 7, user 8" như trước.
export function tokenFor(userId: number): string {
  return createHash("sha256").update(`test-session-${userId}`).digest("base64url");
}

// Tạo user với ĐÚNG id cho trước (dữ liệu mẫu của test gọi user 7, 8, 900...).
// Lưu ý: id chèn tay không đẩy bộ đếm identity; test nào vừa dùng helper này vừa /register thì dùng id lớn.
export async function ensureUser(userId: number): Promise<void> {
  passwordHash ??= hashPassword("mat khau test khong dung toi");
  await adminPool.query(
    `INSERT INTO users (id, email, password_hash) OVERRIDING SYSTEM VALUE
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    // KHÔNG ghi "ON CONFLICT (id)": 20 request song song cùng tạo user 7 thì có lúc va vào uq_users_email
    // trước pkey -> lỗi 23505. Không chỉ định ràng buộc = bỏ qua trùng ở BẤT KỲ ràng buộc UNIQUE nào.
    [userId, `user${userId}@test.example`, await passwordHash],
  );
}

// Header cookie của một phiên còn hạn cho user này
export async function asUser(userId: number): Promise<Record<string, string>> {
  await ensureUser(userId);
  await adminPool.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')
     ON CONFLICT (token_hash) DO NOTHING`,
    [userId, hashToken(tokenFor(userId))],
  );
  return { cookie: `${config.auth.session.cookieName}=${tokenFor(userId)}` };
}
