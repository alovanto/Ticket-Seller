// Tài khoản người dùng (phase 5): đăng ký. Không biết gì về HTTP.
import { pool } from "../db.ts";
import { config } from "../config.ts";
import { AppError } from "../errors.ts";
import { hashPassword, passwordLength, verifyPassword } from "../auth/password.ts";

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

// ---------------------------------------------------------------------------
// ĐĂNG NHẬP: kiểm tra email + mật khẩu. Đúng -> trả user; sai -> MỘT lỗi chung cho mọi trường hợp.
// ---------------------------------------------------------------------------
const invalidCredentials = () => new AppError(401, "INVALID_CREDENTIALS", "Sai email hoặc mật khẩu");

// Hash "mồi" để băm khi email KHÔNG tồn tại. Không có nó: email lạ trả lời sau ~2ms, email có thật sau
// ~100ms (vì phải băm) -> kẻ xấu đo thời gian là biết email nào có tài khoản, rồi chỉ dò mật khẩu các email đó.
// Tạo lười một lần, bằng tham số HIỆN TẠI để thời gian băm giống hệt người dùng thật.
let dummyHash: Promise<string> | null = null;
// Gọi sẵn lúc khởi động (routes/auth.ts) để lần đăng nhập ĐẦU TIÊN với email lạ không chậm gấp đôi.
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword("khong-phai-mat-khau-cua-ai-ca");
  return dummyHash;
}

export async function authenticate(input: { email: string; password: string }): Promise<UserView> {
  // Không kiểm tra định dạng email ở đây: email sai định dạng cũng chỉ là "không tìm thấy",
  // đi đúng con đường (và thời gian) đó.
  const email = normalizeEmail(input.email);
  const { rows } = await pool.query<UserView & { password_hash: string }>(
    "SELECT id, email, created_at, password_hash FROM users WHERE email = $1",
    [email],
  );
  const found = rows[0];

  if (!found) {
    await verifyPassword(input.password, await getDummyHash());
    throw invalidCredentials();
  }

  const { ok, needsRehash } = await verifyPassword(input.password, found.password_hash);
  if (!ok) throw invalidCredentials();

  if (needsRehash) {
    // Tham số scrypt đã được nâng trong config -> băm lại theo tham số mới (chỉ làm được lúc này, vì đây là
    // lúc DUY NHẤT server có mật khẩu thật). Điều kiện password_hash = hash cũ: nếu đúng lúc đó người dùng
    // vừa đổi mật khẩu ở chỗ khác thì không ghi đè lên mật khẩu mới.
    const upgraded = await hashPassword(input.password);
    await pool.query("UPDATE users SET password_hash = $2 WHERE id = $1 AND password_hash = $3", [
      found.id,
      upgraded,
      found.password_hash,
    ]);
  }
  return { id: found.id, email: found.email, created_at: found.created_at };
}
