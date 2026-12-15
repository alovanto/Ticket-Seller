# Wireframe Phase 7 (đã duyệt)

Bản **khung xương, chưa màu** của mọi màn hình frontend. Đã được người dùng duyệt ngày 2026-12-14 → 2026-12-15.
Mở file `.html` bằng trình duyệt để xem (không cần server, không tải gì từ Internet). AI agent đọc thẳng mã nguồn.

> **Đây là bản vẽ, không phải code.** Không chép HTML/CSS ở đây vào `web/`. Code trong `web/` phải khớp
> **nội dung** của bản vẽ: bố cục, cây DOM, dữ liệu lấy từ đâu, 5 trạng thái, bảng mã lỗi → câu hiển thị, luật.
> Màu, font, khoảng cách thật theo `08-mockup-mau.html` và `docs/FRONTEND_PLAN.md` §7, không theo màu xám ở file 01–07.

| File | Màn hình | URL | Điểm chính |
| --- | --- | --- | --- |
| [01-khung-chung.html](01-khung-chung.html) | Khung chung | mọi trang | Bố cục header / thông báo nổi / main / footer; 3 dạng thanh điều hướng; 5 trạng thái; bảng lỗi chung |
| [02-trang-chu.html](02-trang-chu.html) | Trang chủ | `#/` | Danh sách dạng hàng, không ảnh; không hiện số vé |
| [03-chi-tiet-su-kien.html](03-chi-tiet-su-kien.html) | Chi tiết sự kiện | `#/events/:id` | Bảng loại vé, nút − / +, tạm tính, Giữ chỗ; cập nhật số vé 30 giây khi tab mở |
| [04-dang-nhap-dang-ky.html](04-dang-nhap-dang-ky.html) | Đăng nhập, Đăng ký | `#/login`, `#/register` | 429 đếm lùi; không `maxlength` ô mật khẩu; `next` chỉ nhận `#/...` |
| [05-thanh-toan.html](05-thanh-toan.html) | Thanh toán | `#/orders/:id` | Máy trạng thái 6 bộ mặt; đồng hồ theo giờ server; luật mã chống trùng |
| [06-don-va-ve-cua-toi.html](06-don-va-ve-cua-toi.html) | Đơn của tôi, Vé của tôi | `#/orders`, `#/tickets` | Phân trang con trỏ; mã vé che mặc định |
| [07-tai-khoan.html](07-tai-khoan.html) | Tài khoản | `#/account` | Đổi mật khẩu (nhập lại mật khẩu cũ), đăng xuất mọi thiết bị có xác nhận |
| [08-mockup-mau.html](08-mockup-mau.html) | **Mockup màu** (trang chi tiết sự kiện) | — | Hướng C "Áp phích": nguồn cho màu, chữ, đường kẻ của **mọi** màn hình |

## Danh sách tự kiểm tra khi viết hoặc duyệt code một màn hình

Mở wireframe của màn hình đó, đi từng mục. Mục nào "không" là chưa xong.

1. **Bố cục và nội dung**: đủ các khối, đúng thứ tự ưu tiên, đúng câu chữ như bản vẽ.
2. **Cây DOM**: thẻ HTML đúng như phần "Cây DOM" (thẻ chuẩn `form`, `label`, `table`, `button`, `a href`;
   `aria-*`, `role` như ghi chú). Nút bấm là `<button>`, link là `<a href>`, không gắn `onclick` vào `div`.
3. **Dữ liệu**: mỗi trường lấy từ đúng API trong bảng "Dữ liệu"; mọi chữ từ API vào trang **chỉ** bằng
   `textContent` qua `dom.js` (không `innerHTML`).
4. **5 trạng thái**: đang tải (sau 300 ms), rỗng, lỗi, có dữ liệu, không có quyền (hoặc ghi rõ "không áp dụng").
   Thử thật từng trạng thái: tắt API, dữ liệu rỗng, chưa đăng nhập, DevTools giả mạng chậm.
5. **Bảng lỗi**: mỗi mã lỗi hiện đúng câu, đúng chỗ, làm đúng việc tiếp theo. Câu do FE viết theo `error.code`,
   không in `error.message` của server.
6. **Luật riêng của màn hình** (phần "Luật", "Cố ý chưa làm"): ví dụ mã chống trùng, polling, che mã vé, `next`.
7. **Điện thoại** (dưới 600px): bố cục như bản vẽ điện thoại, nút cao ≥ 44px.

Thay đổi thiết kế sau khi đã duyệt: sửa file wireframe tương ứng **và** ghi lý do vào `docs/FRONTEND_PLAN.md` §6.
