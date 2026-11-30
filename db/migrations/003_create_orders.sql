-- 003: đơn hàng (orders) và các dòng trong đơn (order_items)
--
-- Vòng đời đơn: held (đang giữ chỗ, chờ trả tiền) -> paid | expired | cancelled
-- User "app" tự có SELECT/INSERT/UPDATE nhờ ALTER DEFAULT PRIVILEGES ở 002.

CREATE TABLE orders (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  -- Phase 5 mới có bảng users -> tạm chưa có khóa ngoại. Đến lúc đó thêm
  -- REFERENCES users(id) bằng một migration mới.
  user_id          BIGINT      NOT NULL CHECK (user_id > 0),

  status           TEXT        NOT NULL DEFAULT 'held'
                   CHECK (status IN ('held', 'paid', 'expired', 'cancelled')),

  -- Tổng tiền tính ở SERVER từ giá trong DB, không bao giờ nhận từ client
  total            NUMERIC(12, 0) NOT NULL CHECK (total >= 0),

  -- Mã chống tạo đơn trùng: client tự sinh 1 mã cho mỗi lần bấm "Giữ chỗ".
  -- Bấm lại / mạng lag gửi lại cùng mã -> trả về đơn cũ, không tạo đơn mới.
  idempotency_key  TEXT        NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 100),

  -- "Vân tay" của nội dung yêu cầu: sha256 (64 ký tự hex) của danh sách vé đã chuẩn hóa.
  -- Gửi lại CÙNG mã nhưng KHÁC nội dung -> API báo lỗi 422, không trả nhầm đơn cũ.
  request_hash     TEXT        NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),

  expires_at       TIMESTAMPTZ NOT NULL,   -- quá giờ này mà chưa trả tiền -> worker nhả vé
  paid_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Một user không thể có 2 đơn cùng mã -> chặn đơn trùng ngay ở tầng DB
  CONSTRAINT uq_orders_user_idempotency UNIQUE (user_id, idempotency_key),

  -- Đã trả tiền <=> có thời điểm trả tiền (không thể paid mà thiếu paid_at, và ngược lại)
  CONSTRAINT paid_status_matches_paid_at CHECK ((status = 'paid') = (paid_at IS NOT NULL)),

  CONSTRAINT expires_after_created CHECK (expires_at > created_at)
);

-- Worker (phase 4) cứ 30s hỏi: "đơn held nào đã quá hạn?"
-- Index MỘT PHẦN: chỉ chứa đơn held -> nhỏ, nhanh, không phình theo đơn paid/expired
CREATE INDEX idx_orders_held_expires ON orders (expires_at) WHERE status = 'held';

-- "Đơn của tôi", mới nhất trước
CREATE INDEX idx_orders_user_created ON orders (user_id, created_at DESC);


CREATE TABLE order_items (
  id              BIGINT  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  -- Khóa ngoại: dòng trong đơn phải thuộc một đơn có thật, một loại vé có thật.
  -- KHÔNG có ON DELETE CASCADE: không thể xóa loại vé / sự kiện đã có người mua
  -- -> lịch sử bán hàng không bao giờ bị mất theo.
  order_id        BIGINT  NOT NULL REFERENCES orders(id),
  ticket_type_id  BIGINT  NOT NULL REFERENCES ticket_types(id),

  qty             INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 10),

  -- Giá CHỤP LẠI lúc mua. Sau này ban tổ chức đổi giá thì đơn cũ vẫn đúng số tiền.
  unit_price      NUMERIC(12, 0) NOT NULL CHECK (unit_price >= 0),

  -- Mỗi loại vé chỉ xuất hiện 1 dòng trong 1 đơn (muốn 3 vé Gold thì qty = 3)
  CONSTRAINT uq_order_items_order_type UNIQUE (order_id, ticket_type_id)
);

-- Tra "loại vé này đang nằm trong những đơn nào" (worker nhả vé, thống kê)
CREATE INDEX idx_order_items_ticket_type ON order_items (ticket_type_id);
