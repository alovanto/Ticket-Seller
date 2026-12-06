-- Dữ liệu thử. Chạy lại bao nhiêu lần cũng được: xóa sạch rồi đổ lại.
BEGIN;

-- Xóa cả đơn hàng: CASCADE chỉ kéo theo bảng THAM CHIẾU TỚI các bảng được liệt kê
-- (order_items -> ticket_types), không kéo theo orders. Thiếu orders ở đây thì
-- sẽ còn lại các đơn "held" không có dòng vé nào.
TRUNCATE order_items, orders, ticket_types, events RESTART IDENTITY CASCADE;

-- 2 sự kiện đang mở bán + 1 sự kiện nháp (để kiểm tra API không lộ sự kiện nháp)
-- Ngày TƯƠNG ĐỐI so với lúc chạy seed: dữ liệu mẫu không bao giờ "hết hạn"
-- (sự kiện đã diễn ra thì không mua được vé và bị ẩn khỏi danh sách).
INSERT INTO events (name, venue, starts_at, status) VALUES
  ('Rock Night 2026',  'Sân vận động Mỹ Đình, Hà Nội',     now() + interval '30 days', 'on_sale'),
  ('Acoustic Chill',   'Nhà hát Hòa Bình, TP.HCM',         now() + interval '37 days', 'on_sale'),
  ('Tech Conf Hà Nội', 'Trung tâm Hội nghị Quốc gia',      now() + interval '45 days', 'draft');

-- 4 loại vé cho mỗi sự kiện.
-- Quy tắc: sự kiện đang mở bán (on_sale) thì MỌI loại vé phải có giá.
-- Sự kiện nháp (draft) để price = NULL: ban tổ chức chưa nhập giá.
INSERT INTO ticket_types (event_id, name, price, total_qty)
SELECT e.id,
       t.name,
       CASE WHEN e.status = 'on_sale' THEN t.price END,  -- draft -> NULL
       t.qty
FROM events e
CROSS JOIN (VALUES
  ('Premium',  2000000,  20),
  ('Gold',     1000000,  50),
  ('Silver',    500000, 100),
  ('Standard',  300000, 200)
) AS t(name, price, qty);

COMMIT;
