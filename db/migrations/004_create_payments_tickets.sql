-- 004: thanh toán (payments) và vé (tickets) — phase 3
--
-- Luồng thanh toán 3 bước (giống hệ thống thật, chỉ cổng thanh toán là giả lập):
--   1) INSERT payments (status = 'processing')                 -> COMMIT
--   2) gọi cổng thanh toán, NGOÀI transaction (gọi mạng có thể mất vài giây)
--   3) succeeded -> payments 'succeeded' + orders 'paid' + sinh tickets (cùng 1 transaction)
--      failed    -> payments 'failed' (đơn vẫn 'held', khách thử lại bằng Idempotency-Key MỚI)
--
-- Đơn hàng vẫn đi thẳng held -> paid. Trạng thái "đang xử lý" nằm ở payments.status,
-- không cần 'pending' ở orders (xem Design.md §12).
-- User "app" tự có SELECT/INSERT/UPDATE nhờ ALTER DEFAULT PRIVILEGES ở 002 (không có DELETE).

CREATE TABLE payments (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  -- KHÔNG có ON DELETE CASCADE: dữ liệu tiền bạc không bao giờ bị xóa theo đơn
  order_id         BIGINT      NOT NULL REFERENCES orders(id),

  -- Người trả tiền. Dùng để giới hạn phạm vi Idempotency-Key theo từng người
  -- (phase 5 có bảng users thì thêm REFERENCES bằng migration mới, như orders).
  user_id          BIGINT      NOT NULL CHECK (user_id > 0),

  -- Số tiền và đơn vị tiền CHỤP LẠI lúc thanh toán (lấy từ orders.total, không từ client)
  amount           NUMERIC(12, 0) NOT NULL CHECK (amount >= 0),
  currency         TEXT        NOT NULL DEFAULT 'VND' CHECK (currency ~ '^[A-Z]{3}$'),

  -- Cổng thanh toán đã xử lý lần này: 'fake' (giả lập), sau này 'vnpay', 'stripe'...
  -- Đổi cổng không phải đổi cấu trúc bảng.
  provider         TEXT        NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  -- Mã giao dịch phía cổng thanh toán: dùng để đối soát, hoàn tiền, tra cứu với ngân hàng
  provider_ref     TEXT        CHECK (length(provider_ref) BETWEEN 1 AND 200),

  status           TEXT        NOT NULL DEFAULT 'processing'
                   CHECK (status IN ('processing', 'succeeded', 'failed')),
  -- Lý do thất bại do cổng trả về (vd card_declined, insufficient_funds). Dạng mã cho máy đọc.
  failure_code     TEXT        CHECK (failure_code ~ '^[a-z][a-z0-9_]{1,50}$'),

  -- Chống trùng, giống orders: client sinh 1 mã cho MỖI lần bấm "Thanh toán"
  idempotency_key  TEXT        NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 100),
  request_hash     TEXT        NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),

  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at     TIMESTAMPTZ,            -- lúc có kết quả cuối (succeeded / failed)

  CONSTRAINT uq_payments_user_idempotency UNIQUE (user_id, idempotency_key),
  CONSTRAINT uq_payments_provider_ref UNIQUE (provider, provider_ref),

  -- Thất bại <=> có lý do thất bại
  CONSTRAINT payment_failed_has_code CHECK ((status = 'failed') = (failure_code IS NOT NULL)),
  -- Còn đang xử lý <=> chưa có thời điểm hoàn tất
  CONSTRAINT payment_processing_not_completed CHECK ((status = 'processing') = (completed_at IS NULL)),
  -- Thành công thì phải có mã giao dịch của cổng (để đối soát được)
  CONSTRAINT payment_succeeded_has_ref CHECK (status <> 'succeeded' OR provider_ref IS NOT NULL),
  CONSTRAINT payment_completed_after_created CHECK (completed_at IS NULL OR completed_at >= created_at)
);

-- ★ CHỐT CHỐNG TRỪ TIỀN 2 LẦN ★
-- Mỗi đơn chỉ có TỐI ĐA MỘT payment đang xử lý HOẶC đã thành công.
-- Hai request thanh toán cùng một đơn (kể cả khác Idempotency-Key) chạy song song:
-- request sau bị DB từ chối (23505) ngay ở bước 1 -> không bao giờ gọi cổng thanh toán lần 2.
-- Các lần 'failed' không nằm trong index -> thất bại bao nhiêu lần cũng được thử lại.
CREATE UNIQUE INDEX uq_payments_order_active ON payments (order_id)
  WHERE status IN ('processing', 'succeeded');

-- Các lần thanh toán của một đơn (xem lịch sử, hỗ trợ khách hàng)
CREATE INDEX idx_payments_order ON payments (order_id);

-- Worker đối soát (phase 4): "payment nào kẹt ở processing quá lâu?"
-- Index MỘT PHẦN: chỉ chứa payment đang xử lý -> nhỏ, không phình theo lịch sử
CREATE INDEX idx_payments_processing_created ON payments (created_at) WHERE status = 'processing';


CREATE TABLE tickets (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  order_id         BIGINT      NOT NULL,
  ticket_type_id   BIGINT      NOT NULL,

  -- Mã vé in thành QR: 128 bit ngẫu nhiên, base64url = đúng 22 ký tự.
  -- KHÔNG dùng id tự tăng làm mã (có vé số 100 là đoán được vé số 101).
  -- Soát vé: máy quét gửi mã lên -> tra theo cột này (UNIQUE cũng tạo luôn index).
  code             TEXT        NOT NULL CHECK (code ~ '^[A-Za-z0-9_-]{22}$'),

  status           TEXT        NOT NULL DEFAULT 'issued'
                   CHECK (status IN ('issued', 'checked_in')),
  checked_in_at    TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT uq_tickets_code UNIQUE (code),

  -- Khóa ngoại KÉP: vé chỉ sinh được cho loại vé THỰC SỰ nằm trong đơn đó
  -- (trỏ tới UNIQUE (order_id, ticket_type_id) của order_items).
  -- Code lỡ sinh vé Premium cho đơn chỉ mua Gold -> DB từ chối.
  CONSTRAINT fk_tickets_order_item FOREIGN KEY (order_id, ticket_type_id)
    REFERENCES order_items (order_id, ticket_type_id),

  -- Đã soát <=> có thời điểm soát
  CONSTRAINT ticket_checked_in_has_time CHECK ((status = 'checked_in') = (checked_in_at IS NOT NULL))
);

-- "Vé của tôi" = vé thuộc các đơn của tôi -> tìm vé theo đơn
CREATE INDEX idx_tickets_order ON tickets (order_id);
