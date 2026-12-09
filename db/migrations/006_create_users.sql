-- 006: tài khoản người dùng (users) — phase 5 bước 1
--
-- Chưa nối orders/payments vào bảng này: đó là bước 3 (bỏ X-User-Id), migration riêng.
-- User "app" tự có SELECT/INSERT/UPDATE nhờ ALTER DEFAULT PRIVILEGES ở 002 (KHÔNG có DELETE).

CREATE TABLE users (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  -- Lưu dạng ĐÃ CHUẨN HÓA (bỏ khoảng trắng, viết thường): "An@Gmail.com" và "an@gmail.com"
  -- là MỘT người. Code chuẩn hóa trước khi ghi; CHECK dưới đây là lớp chặn cuối nếu code quên.
  email          TEXT        NOT NULL,

  -- Chỉ chuỗi băm scrypt có muối ($scrypt$ln=..,r=..,p=..$muối$băm), KHÔNG BAO GIỜ là mật khẩu thật.
  password_hash  TEXT        NOT NULL,

  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Một email chỉ một tài khoản. Hai người đăng ký cùng lúc: UNIQUE phân xử, người sau nhận 409.
  CONSTRAINT uq_users_email UNIQUE (email),
  CONSTRAINT email_is_normalized CHECK (email = lower(btrim(email))),
  CONSTRAINT email_length CHECK (length(email) BETWEEN 3 AND 254),
  -- Chỉ nhận email ASCII (không dấu, không khoảng trắng): lower() của JS và Postgres giống hệt nhau
  -- trên ASCII, còn với chữ có dấu có thể khác -> tránh 2 lớp chuẩn hóa cãi nhau.
  CONSTRAINT email_is_ascii CHECK (email ~ '^[!-~]+$'),
  CONSTRAINT email_shape CHECK (email ~ '^[^@]+@[^@]+\.[^@]+$'),
  -- Chặn lỡ tay ghi mật khẩu thật vào cột này
  CONSTRAINT password_is_hashed CHECK (password_hash ~ '^\$scrypt\$ln=\d+,r=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$')
);

-- Không cần index thêm: tra theo email (đăng nhập) đã có index của uq_users_email.
