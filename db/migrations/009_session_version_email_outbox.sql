-- 009: nối phiên với mật khẩu + hộp thư đi — phase 5 bước 5a (đổi mật khẩu, đăng xuất mọi thiết bị)
--
-- session_version: "mã ổ khóa" của tài khoản. Mỗi phiên ghi lại mã lúc nó được tạo. Đổi mật khẩu hoặc
-- đăng xuất mọi thiết bị = tăng mã của users -> MỌI phiên mang mã cũ tự hết hiệu lực trong MỘT câu UPDATE,
-- kể cả phiên vừa được tạo chen ngang đúng lúc đổi (không phải đi tìm và thu hồi từng dòng).
-- Mặc định 1 ở cả hai bảng -> user và phiên đã có trước migration này vẫn khớp nhau, không ai bị đăng xuất.

ALTER TABLE users
  ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1 CHECK (session_version >= 1);

ALTER TABLE sessions
  ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1 CHECK (session_version >= 1);

-- Hộp thư đi (transactional outbox). Thư được GHI trong CÙNG transaction với việc cần báo
-- (vd đổi mật khẩu): việc thành công thì chắc chắn có thư chờ gửi, việc ROLLBACK thì không có thư nhầm.
-- Chưa có ai gửi: phase 7 thêm vòng lặp vào worker, gửi xong thì đặt sent_at (user "app" không có DELETE).
CREATE TABLE email_outbox (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users(id),
  -- Địa chỉ LÚC xảy ra sự việc: sau này có tính năng đổi email thì thư cảnh báo vẫn tới email cũ
  -- (kẻ chiếm tài khoản đổi email rồi đổi mật khẩu -> chủ thật vẫn được báo).
  to_email    TEXT        NOT NULL,
  -- Loại thư. Thêm loại mới = migration mới, để không ai ghi bừa một loại mà phase 7 không biết gửi.
  kind        TEXT        NOT NULL CHECK (kind IN ('password_changed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ,
  CONSTRAINT outbox_sent_after_created CHECK (sent_at IS NULL OR sent_at >= created_at)
);

-- Phase 7: worker lấy thư CHƯA gửi theo thứ tự (FOR UPDATE SKIP LOCKED, giống nhả vé).
-- Index một phần: chỉ chứa thư chưa gửi, nhỏ mãi dù bảng lớn dần.
CREATE INDEX idx_email_outbox_unsent ON email_outbox (id) WHERE sent_at IS NULL;
