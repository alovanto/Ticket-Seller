-- 010: sổ ghi mọi lần thử đăng nhập / đổi mật khẩu / đăng ký — phase 5 bước 4 (chống dò mật khẩu)
--
-- Đăng nhập và đổi mật khẩu ghi CHUNG một sổ, đếm CHUNG một bộ đếm: sai mật khẩu hiện tại khi đổi mật khẩu
-- cũng là một lần dò mật khẩu.
--
-- Ghi theo EMAIL (đã chuẩn hóa), không theo user_id: email không tồn tại cũng bị đếm y như email có thật,
-- nên nhìn cách bị chặn không đoán được email nào có tài khoản.
--
-- Dữ liệu cá nhân (email, IP) và tăng mãi: chỉ cần giữ ~30 ngày. User "app" không có DELETE (đúng thiết kế),
-- việc dọn sẽ là lệnh quản trị riêng chạy bằng user admin (phase 9). Xem playbook §6.12.

CREATE TABLE auth_attempts (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        TEXT        NOT NULL CHECK (kind IN ('login', 'change_password', 'register')),
  -- Email đã chuẩn hóa (trim + lowercase). Có thể sai định dạng (khách gõ gì đăng nhập bằng nấy).
  email       TEXT        NOT NULL CHECK (length(email) <= 320),
  -- IPv4 nguyên địa chỉ; IPv6 rút về dải /64 (một người dùng thường nắm cả dải, đổi địa chỉ trong dải rất dễ)
  ip_key      TEXT        NOT NULL CHECK (length(ip_key) BETWEEN 1 AND 64),
  -- pending: đã ghi sổ, đang kiểm tra mật khẩu. Ghi sổ TRƯỚC rồi mới đếm -> 100 request bắn cùng lúc
  --          thấy nhau, không cùng lọt qua (xem api/src/auth/throttle.ts).
  -- blocked: bị chặn, KHÔNG kiểm tra mật khẩu và KHÔNG tính là lần sai (người thật thử lại lúc đang bị chặn
  --          không bị kéo dài thời gian chặn).
  outcome     TEXT        NOT NULL DEFAULT 'pending'
                          CHECK (outcome IN ('pending', 'success', 'failure', 'blocked')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Luật cặp (email + IP)
CREATE INDEX idx_auth_attempts_email_ip ON auth_attempts (email, ip_key, created_at);
-- Luật theo IP (nhiều email khác nhau, đăng ký hàng loạt)
CREATE INDEX idx_auth_attempts_ip ON auth_attempts (ip_key, created_at);
-- Luật theo tài khoản (tổng số lần sai từ mọi IP)
CREATE INDEX idx_auth_attempts_email ON auth_attempts (email, created_at);

-- Thư cảnh báo "tài khoản đang bị thử mật khẩu nhiều lần" đi qua hộp thư đi (migration 009)
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_kind_check
  CHECK (kind IN ('password_changed', 'suspicious_login_attempts'));
