-- 007: phiên đăng nhập (sessions) — phase 5 bước 2
--
-- Cookie của khách chỉ chứa một chuỗi ngẫu nhiên (token). Bảng này lưu SHA-256 của token, KHÔNG lưu token:
-- lộ DB thì kẻ xấu cũng không dùng được phiên của ai (giống lý do không lưu mật khẩu thật).
-- User "app" có SELECT/INSERT/UPDATE (002), KHÔNG có DELETE -> đăng xuất = đặt revoked_at, không xóa dòng.

CREATE TABLE sessions (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       BIGINT      NOT NULL REFERENCES users(id),

  -- SHA-256 dạng hex của token trong cookie. Mỗi lần tra phiên đều tìm theo cột này.
  token_hash    TEXT        NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),

  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Lần cuối phiên được dùng (cập nhật thưa, tối đa 1 lần/giờ). Hạn "không dùng quá N ngày" tính từ đây,
  -- N lấy từ cấu hình (SESSION_IDLE_DAYS) chứ không lưu trong DB -> đổi được không cần migration.
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Hạn tuyệt đối (SESSION_TTL_DAYS lúc tạo). Quá hạn này thì dùng thường xuyên cũng phải đăng nhập lại.
  expires_at    TIMESTAMPTZ NOT NULL,
  -- Đăng xuất / bị thu hồi. NULL = còn hiệu lực.
  revoked_at    TIMESTAMPTZ,

  CONSTRAINT uq_sessions_token_hash UNIQUE (token_hash),
  CONSTRAINT session_expires_after_created CHECK (expires_at > created_at),
  CONSTRAINT session_revoked_after_created CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

-- Tra phiên theo token đã có index của uq_sessions_token_hash. Chưa có luồng nào tìm theo user_id
-- ("đăng xuất mọi thiết bị" chưa làm) nên chưa thêm index đó.
