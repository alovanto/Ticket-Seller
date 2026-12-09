-- 005: lịch đối soát cho payment kẹt 'processing' — phase 4
--
-- Worker đối soát hỏi lại cổng thanh toán về các payment 'processing' đã cũ. Nó KHÔNG được giữ khóa DB
-- trong lúc gọi cổng (gọi mạng có thể mất vài giây). Nên nó "nhận việc" bằng cách ghi lịch hỏi lần sau
-- (next_check_at) rồi COMMIT ngay, sau đó mới gọi cổng. Worker chết giữa chừng thì tới giờ đó
-- worker khác tự nhận lại việc (kiểu "thuê việc có hạn" — lease). Không cần khóa nào kéo dài.
--
-- Mỗi lần hỏi không ra kết quả thì lịch giãn dần (30 giây, 1 phút, 2 phút... tối đa 1 giờ: backoff),
-- để không dội thêm tải vào một cổng đang có sự cố. Hỏi quá nhiều lần thì worker báo động cho người.
--
-- Chỉ THÊM cột (không đổi dữ liệu cũ): payment cũ nhận check_attempts = 0, next_check_at = NULL.
-- User "app" đã có UPDATE trên bảng payments (002), không cần cấp thêm quyền.

ALTER TABLE payments
  -- Đã hỏi lại cổng bao nhiêu lần. Chỉ worker đối soát tăng số này.
  ADD COLUMN check_attempts INT NOT NULL DEFAULT 0
    CONSTRAINT payment_check_attempts_not_negative CHECK (check_attempts >= 0),
  -- Lần hỏi lại tiếp theo. NULL = chưa hỏi lần nào: worker tính từ created_at + khoảng chờ an toàn
  -- (cấu hình RECONCILE_GRACE_MS ở code, không cố định trong DB để chỉnh được không cần migration).
  ADD COLUMN next_check_at TIMESTAMPTZ;

-- Không cần index mới: worker chỉ quét các payment 'processing', đã có index một phần
-- idx_payments_processing_created (004) chứa đúng tập đó, thường chỉ vài dòng.
