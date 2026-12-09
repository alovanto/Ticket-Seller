-- 008: gắn đơn hàng và thanh toán với tài khoản thật — phase 5 bước 3
--
-- Phase 2–4, user_id do client tự khai qua header X-User-Id nên chưa thể có khóa ngoại (chưa có bảng users).
-- Từ bước 3, user_id chỉ lấy từ phiên đăng nhập. Khóa ngoại là lớp thứ hai ở DB: dù code có lỗi,
-- không bao giờ có đơn / thanh toán của "người không tồn tại".
--
-- Không thêm index cho user_id: orders đã có idx_orders_user_created (user_id, ...) và payments đã có
-- uq_payments_user_idempotency (user_id, ...). Postgres chỉ cần index phía tham chiếu khi XÓA user,
-- mà user "app" không có quyền DELETE.
--
-- Khi chèn đơn, Postgres tự khóa nhẹ dòng users (FOR KEY SHARE). Khóa này KHÔNG chặn
-- "UPDATE users SET password_hash" (băm lại lúc đăng nhập), nên không đổi thứ tự khóa của hệ thống.

ALTER TABLE orders
  ADD CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users(id);

ALTER TABLE payments
  ADD CONSTRAINT fk_payments_user FOREIGN KEY (user_id) REFERENCES users(id);
