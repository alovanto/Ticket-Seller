# Kế hoạch Phase 7: Frontend (SPA) và bảo mật phía trình duyệt

> **Đây là tài liệu thiết kế (giữ lại lâu dài), không phải file tạm** như `AGENTS.md` / playbook.
> Bổ sung cho `Design.md` (đặc tả lõi). Không thay thế kiến trúc nào đã có: backend, bất biến, luật bảo mật
> giữ nguyên. Frontend chỉ **hiển thị và gửi request**; mọi luật (giá, số vé, quyền) vẫn do server quyết.
>
> Ngày lập: 2026-12-11. Người dùng chọn: **làm Phase 7 trước Phase 6 (Redis)**. Xem `Design.md` §10, §12.2.

---

## 0. Trạng thái

| Bước | Nội dung | Trạng thái |
| --- | --- | --- |
| 7.1 | User flow + cấu trúc nội dung (§3, §4 file này) | 📝 **Bản nháp, chờ người dùng duyệt** |
| 7.2 | Wireframe + cây DOM + 5 trạng thái cho từng màn hình (§6) | ⏳ Chưa làm. Chỉ làm sau khi 7.1 được duyệt |
| 7.3 → 7.13 | Xem §2 | ⏳ Chưa làm |

**Luật cho AI agent / người tiếp tục:** đi **đúng thứ tự** ở §2. **Chưa được viết code frontend** khi wireframe
(7.2) chưa được người dùng duyệt. Các điểm ở §10 là **chưa chốt**: phải hỏi người dùng, không tự quyết.

---

## 1. Vì sao đổi thứ tự (Phase 7 trước Phase 6)

- Lượng người dùng hiện tại nhỏ, Postgres gánh tốt: Redis (Phase 6) **chưa giải quyết vấn đề cụ thể nào**.
- Người dùng muốn sớm học phần trình duyệt: cách trang được tải và vẽ, DOM, XSS, CSP, CSRF nhìn từ phía trình duyệt,
  và đọc JS như một pentester.
- Phase 6 không bị bỏ: làm **sau** Phase 7, nội dung giữ nguyên như `Design.md` §10.

## 2. Quy trình: thứ tự bắt buộc

Giống backend làm "thiết kế bảng DB → hợp đồng API → lớp nền → endpoint đầu tiên → các endpoint còn lại",
frontend làm theo thứ tự sau. **Viết DOM không phải một bước riêng**: nó nằm trong mỗi bước làm màn hình
(giống viết SQL nằm trong mỗi endpoint).

| # | Bước | Tương đương backend | Ra sản phẩm gì | Xong khi |
| --- | --- | --- | --- | --- |
| 7.1 | **User flow + cấu trúc nội dung** | Thiết kế bảng DB: hệ thống có những **thứ** gì | §3, §4: người dùng làm gì, theo thứ tự nào, mỗi màn hình chứa thông tin gì, lấy từ API nào | Người dùng duyệt |
| 7.2 | **Wireframe** (khung xương, chưa màu) + **cây DOM** + **5 trạng thái** mỗi màn hình | Hợp đồng API + danh sách mã lỗi | §6: bản vẽ bằng ký tự | Người dùng duyệt |
| 7.3 | **Bổ sung API còn thiếu** (§5), nếu được duyệt | Endpoint mới | Backend, chỉ đọc dữ liệu, có test | `npm run check` đạt |
| 7.4 | **Hạ tầng**: Nginx phục vụ `web/` + chuyển `/api` vào Fastify; API đọc đúng IP thật (`TRUST_PROXY`) | Docker Postgres | Trang "Hello" gọi `/api/events` | Test: client tự gửi header IP thì bị bỏ qua |
| 7.5 | **Lớp nền FE**: `index.html`, `style.css` (biến màu/chữ/khoảng cách), `dom.js`, `api.js`, `router.js`, `state.js`, `format.js` | `config.ts`, `db.ts`, `errors.ts`, `app.ts` | Code mọi màn hình dùng chung | |
| 7.6 | **Màn hình đầu tiên chạy xuyên suốt**: danh sách sự kiện → chi tiết | Endpoint đầu tiên `GET /api/events` | Chứng minh Nginx → API → DB → DOM thông suốt | Kiểm tra bằng tay theo danh sách |
| 7.7 | Đăng nhập / đăng ký | | | |
| 7.8 | Giữ chỗ + thanh toán (đếm ngược, 202, 402, hết hạn) | | | |
| 7.9 | Vé của tôi + Tài khoản (đổi mật khẩu, đăng xuất mọi thiết bị) | | | |
| 7.10 | **Phòng lab XSS** (người dùng tự làm, AI hướng dẫn) — §8 | Phá thử | | |
| 7.11 | **Header bảo mật**: CSP, chống nhúng iframe, `nosniff`, `Referrer-Policy`; trang "kẻ xấu" ở cổng khác để thử CSRF, clickjacking | `security.ts` | | Test header |
| 7.12 | **Gửi email**: Mailpit (hộp thư giả khi dev) + worker đọc `email_outbox` | Worker phase 4 | Thư "mật khẩu vừa đổi" có thời điểm, IP, mã sự kiện | |
| 7.13 | **Vé + QR có chữ ký** (chống làm giả), email kèm vé | | | |

Mỗi bước xong: tóm tắt, hỏi 2–3 câu thiết kế hệ thống, **dừng chờ** người dùng (luật chung trong `AGENTS.md`).

## 3. User flow (bản nháp 7.1)

**Vai:** Khách (chưa đăng nhập): xem sự kiện, đăng ký, đăng nhập. Người dùng (đã đăng nhập): thêm giữ chỗ,
thanh toán, xem vé, quản lý tài khoản. Ban tổ chức / quản trị: **ngoài phạm vi** (phase 10).

**Luồng A: Khám phá**
```
Trang chủ (danh sách) ──► Chi tiết sự kiện
   └─ không có sự kiện nào → trạng thái rỗng "Chưa có sự kiện mở bán"
Chi tiết
   └─ id lạ / sự kiện nháp → 404 → "Không tìm thấy sự kiện" + nút về trang chủ
```

**Luồng B: Mua vé (luồng chính)**
```
Chi tiết ── chọn số lượng từng loại (tổng ≤ 10) ── bấm "Giữ chỗ"
   │
   ├─ chưa đăng nhập ──► Đăng nhập ──► quay lại ĐÚNG sự kiện này (số lượng đã chọn vẫn còn)
   │
   ▼ POST /api/orders (Idempotency-Key sinh lúc bấm)
   ├─ 201 ──► Trang thanh toán
   ├─ 409 SOLD_OUT ──► "Loại vé này vừa hết" + tải lại số còn lại
   ├─ 409 TOO_MANY_ACTIVE_HOLDS ──► "Bạn đang giữ 2 đơn chưa trả" + link tới các đơn đó   ← cần API §5 mục 1
   ├─ 409 EVENT_ALREADY_STARTED ──► "Sự kiện đã bắt đầu"
   └─ mạng lỗi / 503 ──► gửi lại CÙNG mã

Trang thanh toán ── đếm ngược theo expires_at CỦA SERVER ── chọn thẻ (giả) ── bấm "Thanh toán"
   ▼ POST /api/orders/:id/pay
   ├─ 201 ──► "Thành công" ──► Vé của tôi
   ├─ 202 đang xử lý ──► "Đang xác nhận…" ── hỏi lại trạng thái đơn mỗi vài giây
   ├─ 402 thẻ bị từ chối ──► "Thẻ bị từ chối, thử thẻ khác" (lần thử mới = mã MỚI)
   └─ hết giờ / đơn expired ──► "Giữ chỗ đã hết hạn" + nút chọn lại vé
```

**Luồng C: Tài khoản**
```
Đăng ký ── 201 ──► FE tự gọi /login (khỏi gõ lại) ──► về trang đang dở
   ├─ 409 EMAIL_TAKEN ──► "Email đã có tài khoản" + link Đăng nhập
   └─ 400 mật khẩu ngắn/dài ──► báo ngay dưới ô nhập
Đăng nhập ── 401 ──► "Sai email hoặc mật khẩu"  |  429 ──► "Thử lại sau N giây" (từ Retry-After)
Tài khoản ── Đổi mật khẩu ──► 204 ──► "Đã đổi, các thiết bị khác đã bị đăng xuất"
          ── Đăng xuất / Đăng xuất mọi thiết bị ──► về trang chủ
```

**Luồng D: Xem vé:** Vé của tôi → danh sách vé nhóm theo sự kiện (QR ở bước 7.13).

**Luật chung mọi màn hình:**
- 401 `UNAUTHENTICATED` → về Đăng nhập, nhớ trang đang dở.
- 401 `SESSION_REVOKED` → "Bạn đã bị đăng xuất do thay đổi bảo mật".
- 503 `SERVER_BUSY` → "Hệ thống đang bận, thử lại".
- **"Quay lại trang đang dở" chỉ nhận đường dẫn nội bộ `#/...`**. Nhận địa chỉ ngoài (`?next=https://evil.com`)
  là lỗi **open redirect**.

## 4. Cấu trúc nội dung (bản nháp 7.1)

**Thanh điều hướng (mọi trang):** Logo/Trang chủ · Vé của tôi · [email + Tài khoản] hoặc [Đăng nhập]

| Màn hình | URL | Nội dung, theo thứ tự ưu tiên | Dữ liệu từ |
| --- | --- | --- | --- |
| Trang chủ | `#/` | Mỗi sự kiện: tên, ngày giờ (giờ VN), địa điểm, [giá thấp nhất ❌] | `GET /api/events`: có `name`, `venue`, `starts_at`; **không có giá** |
| Chi tiết | `#/events/:id` | Tên, ngày giờ, địa điểm → bảng loại vé (tên, giá, còn lại, ô số lượng) → tổng tạm tính → nút Giữ chỗ → ghi chú "giữ 10 phút" | `GET /api/events/:id`: `price` (có thể `null` = chưa bán), `available_qty`. Tổng tạm tính chỉ để hiển thị, server tính lại |
| Thanh toán | `#/orders/:id` | **Đồng hồ đếm ngược** → [tên sự kiện ❌] → dòng vé (tên, số lượng, đơn giá) → tổng → chọn thẻ → nút Thanh toán | `GET /api/orders/:id`: `items`, `total`, `expires_at`, `status`; **không có tên sự kiện** |
| Vé của tôi | `#/tickets` | Nhóm theo sự kiện → từng vé: loại, mã vé, trạng thái | `GET /api/tickets`: đủ |
| Đăng nhập / Đăng ký | `#/login`, `#/register` | Email, mật khẩu, nút, link chuyển qua lại; gợi ý "tối thiểu 12 ký tự" | `POST /api/auth/login`, `/register` |
| Tài khoản | `#/account` | Email, ngày tạo → [đơn đang giữ ❌] → đổi mật khẩu → đăng xuất / đăng xuất mọi thiết bị | `GET /api/auth/me`, `POST /api/auth/password`, `/logout`, `/logout-all` |

## 5. API còn thiếu (phát hiện khi làm 7.1) — chờ người dùng chốt

| # | Thiếu | Hậu quả | Đề xuất |
| --- | --- | --- | --- |
| 1 | Không có API liệt kê **đơn của tôi** | Đóng tab trang thanh toán thì không tìm lại được đơn đang giữ; nhánh `TOO_MANY_ACTIVE_HOLDS` không chỉ được tới đơn nào | `GET /api/orders` (đơn của người gọi, mới nhất trước). **Bắt buộc** |
| 2 | Đơn không kèm **tên sự kiện** | Tải lại trang thanh toán thì không biết đang trả cho sự kiện nào | Thêm `event_id`, `event_name` vào đơn. **Bắt buộc** |
| 3 | Danh sách sự kiện **không có giá** | Thẻ sự kiện không hiện "Từ … đ" | Thêm `min_price`. Tùy chọn |
| 4 | Danh sách thẻ thanh toán giả | FE phải ghi cứng `pm_card_visa`… | Chấp nhận ghi cứng (chỉ là cổng giả) |

Cả 3 mục đầu chỉ **đọc** dữ liệu; vẫn phải có test, giữ luật lọc theo `user_id` (đơn người khác → 404).

## 6. Wireframe (bước 7.2, chưa làm)

Mỗi màn hình sẽ có đủ 4 phần:
1. **Khung xương** bằng ký tự (chưa màu sắc).
2. **Cây DOM** tương ứng (thẻ nào, dữ liệu nào vào đâu) để lúc viết code không phải nghĩ lại.
3. **5 trạng thái:** đang tải · rỗng · lỗi · có dữ liệu · không có quyền.
4. **Mã lỗi API → câu hiển thị.**

Ví dụ một khối (minh họa cách vẽ):
```
┌─────────────────────────────┐        div.event-card
│ Rock Night 2026             │         ├─ h2   tên sự kiện      ← textContent
│ Mỹ Đình · 20:00 08/01/2027  │         ├─ p    địa điểm · giờ   ← đổi sang giờ VN
│                 [Xem vé →]  │         └─ a    "Xem vé →"       ← href = #/events/{id}
└─────────────────────────────┘
```

## 7. Kiến trúc frontend (đề xuất, chờ chốt §10)

```
Trình duyệt ──► http://localhost:8080 ──► [Nginx]
                                            ├─ /         → file tĩnh trong web/
                                            └─ /api/...  → Fastify (127.0.0.1:3000) → Postgres
```
Trang và API **cùng origin**: cookie phiên, `SameSite` và lớp chặn CSRF hiện có chạy nguyên vẹn, không cần CORS.
Khi đứng sau Nginx, API phải bật proxy tin cậy để thấy **IP thật** (chống dò mật khẩu đếm theo IP): chỉ tin header
IP do Nginx gửi, client tự gửi thì bỏ qua.

```
web/
  index.html            khung trang, 1 thẻ <script type="module">
  css/style.css         biến màu/chữ/khoảng cách + kiểu các thành phần
  js/main.js            khởi động: đọc URL → router
  js/router.js          URL (#/...) → hàm vẽ màn hình
  js/api.js             NƠI DUY NHẤT gọi fetch; xử lý chung 401/429/503; gắn Idempotency-Key
  js/dom.js             hàm tạo thẻ an toàn (chỉ textContent)
  js/state.js           ai đang đăng nhập
  js/format.js          tiền VND, ngày giờ giờ Việt Nam
  js/components/        header, thông báo nổi, đồng hồ đếm ngược, nút "đang xử lý"
  js/pages/             mỗi màn hình một file
```
Không dùng framework CSS, font hay JS từ CDN: CSP đóng chặt được, không phụ thuộc bên thứ ba (chuỗi cung ứng),
không lộ IP người xem. Dùng font hệ điều hành.

**"Race condition" phía frontend:**

| Tình huống | Cách làm |
| --- | --- |
| Bấm "Thanh toán" 2 lần | Khóa nút khi đang gửi **và** dùng cùng một `Idempotency-Key` |
| Mạng rớt giữa chừng | Gửi lại **cùng mã**; 202 thì hỏi lại trạng thái |
| Số vé trên màn hình đã cũ | Chỉ là gợi ý; server quyết; 409 `SOLD_OUT` thì báo nhẹ và tải lại |
| Đồng hồ máy khách sai | Đếm ngược theo `expires_at` của server |
| Đăng xuất ở tab khác | Mọi 401 → về trang đăng nhập |
| Giờ sự kiện | Hiển thị theo giờ Việt Nam (`Intl.DateTimeFormat`, `Asia/Ho_Chi_Minh`) |

## 8. Bảo mật frontend và phòng lab

**Luật cho code chính (nhánh `main`):**
- Dữ liệu từ API, URL, người dùng chỉ đưa vào trang bằng `textContent` / `createElement`.
  Cấm `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `setTimeout("chuỗi")`,
  `href = "javascript:..."`, gắn sự kiện bằng `setAttribute("on...")`.
- Không có bí mật trong JS (đường dẫn API lộ là bình thường; khóa bí mật thì không bao giờ).
- Không lưu token trong `localStorage` / `sessionStorage`: phiên chỉ nằm trong cookie `HttpOnly`.
- Kiểm tra form ở FE chỉ để báo lỗi sớm; server vẫn kiểm tra lại toàn bộ.

**Phòng lab XSS (bước 7.10):** người dùng tự cài lỗi, tự tấn công, rồi tự vá, trên **nhánh git riêng**
(`lab/...`). **Không bao giờ merge vào `main`.** Nguồn XSS có thật trong dự án:
- tên sự kiện (dữ liệu do người khác nhập);
- email: luật hiện tại cho phép chuỗi như `<svg/onload=alert(1)>@x.co` (ASCII hợp lệ, không có khoảng trắng):
  bài học "kiểm tra đầu vào không thay thế hiển thị an toàn";
- phần `#...` trên URL (DOM XSS).

Mở rộng tùy chọn (hướng OSWE, pentest hộp trắng): cùng nhánh lab, thêm lỗi phía server để tự khai thác và viết
script khai thác tự động: prototype pollution (hàm `merge`), SQLi do ghép chuỗi, token đặt lại mật khẩu bằng
`Math.random()`, path traversal trong server file tĩnh tự viết.

## 9. Kiểm thử

Trước mắt: **danh sách kiểm tra bằng tay** cho từng màn hình (đủ 5 trạng thái + mọi mã lỗi ở §3).
Tự động bằng trình duyệt thật (vd Playwright) cần cài thư viện: **hỏi người dùng trước**.

## 10. Điểm chờ người dùng chốt (không tự quyết)

1. Duyệt user flow (§3) và cấu trúc nội dung (§4).
2. Bổ sung API §5: mục 1, 2 (đề xuất: có), mục 3 (tùy chọn).
3. Phục vụ trang bằng **Nginx** (đề xuất, đúng `Design.md` §3) hay Fastify tự phục vụ (`@fastify/static`).
4. **JS thuần, không bước build** (đề xuất: code trong DevTools đúng y code đã viết) hay TypeScript + bundler.
5. Ai viết DOM: (A) AI viết, người dùng đọc; (B) AI dựng khung + `api.js`, người dùng viết phần hiển thị;
   (C) người dùng viết hết. Đề xuất: **A cho 1–2 màn hình đầu, sau đó B**.
6. Test giao diện: bằng tay trước (đề xuất), tự động sau.
7. Phong cách giao diện (người dùng có thể gửi ảnh tham khảo).
