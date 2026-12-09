// Tài khoản người dùng (phase 5): đăng ký. Không biết gì về HTTP.
import { pool } from "../db.ts";
import { config } from "../config.ts";
import { AppError } from "../errors.ts";
import { hashPassword, passwordLength } from "../auth/password.ts";

export const PASSWORD_MAX_LENGTH = 128; // chặn chuỗi khổng lồ; câu mật khẩu dài cỡ nào cũng dư

export type UserView = { id: number; email: string; created_at: Date };

// Khớp đúng các CHECK trong migration 006: ASCII in được (không dấu, không khoảng trắng),
// đúng một @, có dấu chấm sau @. Kiểm tra ở đây để trả 400 dễ hiểu thay vì để DB báo lỗi 500.
const ASCII_PRINTABLE = /^[!-~]+$/;
const EMAIL_SHAPE = /^[^@]+@[^@]+\.[^@]+$/;

// "  An@Gmail.COM " -> "an@gmail.com". Gọi ở MỌI chỗ nhận email (đăng ký, đăng nhập) để không lệch nhau.
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function validEmail(email: string): boolean {
  return email.length >= 3 && email.length <= 254 && ASCII_PRINTABLE.test(email) && EMAIL_SHAPE.test(email);
}

// Luật mật khẩu theo NIST SP 800-63B (người dùng chọn): chỉ xét ĐỘ DÀI, không bắt chữ hoa/số/ký tự đặc biệt
// (luật đó sinh ra "Matkhau@123" — nằm trong top mật khẩu bị dò đầu tiên). Cho phép dấu cách, tiếng Việt có dấu.
// Đếm SAU khi chuẩn hóa Unicode: cùng một chữ "ệ" gõ bằng bộ gõ nào cũng tính là 1 ký tự.
function checkPasswordPolicy(password: string): void {
  const len = passwordLength(password);
  if (len < config.auth.passwordMinLength) {
    throw new AppError(400, "PASSWORD_TOO_SHORT",
      `Mật khẩu cần ít nhất ${config.auth.passwordMinLength} ký tự (có thể dùng cả câu, có dấu cách)`);
  }
  if (len > PASSWORD_MAX_LENGTH) {
    throw new AppError(400, "PASSWORD_TOO_LONG", `Mật khẩu tối đa ${PASSWORD_MAX_LENGTH} ký tự`);
  }
}

export async function registerUser(input: { email: string; password: string }): Promise<UserView> {
  const email = normalizeEmail(input.email);
  if (!validEmail(email)) {
    throw new AppError(400, "INVALID_EMAIL", "Email không hợp lệ (chỉ nhận email không dấu, dạng ten@mien.com)");
  }
  checkPasswordPolicy(input.password);

  // Băm TRƯỚC, ngoài mọi transaction: tốn ~100ms + nhiều MB RAM, không được giữ kết nối DB trong lúc đó.
  // Email trùng cũng vẫn băm -> thời gian trả lời như nhau, không dùng thời gian để đoán được gì thêm.
  const passwordHash = await hashPassword(input.password);

  // KHÔNG "SELECT xem email có chưa rồi mới INSERT": 2 request song song cùng thấy "chưa có" -> 2 tài khoản.
  // INSERT thẳng, để UNIQUE ở DB phân xử, bắt lỗi trùng.
  try {
    const { rows } = await pool.query<UserView>(
      "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email, created_at",
      [email, passwordHash],
    );
    return rows[0] as UserView;
  } catch (err) {
    const e = err as { code?: string; constraint?: string };
    if (e.code === "23505" && e.constraint === "uq_users_email") {
      // Đánh đổi đã chọn: báo thẳng (lộ email đã có tài khoản, như Shopee/Facebook). Dò hàng loạt qua
      // đây sẽ bị chặn bằng giới hạn tần suất ở bước 4.
      throw new AppError(409, "EMAIL_TAKEN", "Email này đã được đăng ký");
    }
    throw err;
  }
}
