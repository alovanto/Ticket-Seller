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

**Việc cụ thể từng bước nhỏ, đánh dấu tiến độ: §11** (danh sách việc). Bắt đầu từ việc đầu tiên chưa có ✅.

**Luật cho AI agent / người tiếp tục:** đi **đúng thứ tự** ở §2. **Chưa được viết code frontend** khi wireframe
(7.2) chưa được người dùng duyệt. Các điểm ở §10 **còn ghi "chờ"** thì phải hỏi người dùng, không tự quyết.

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
| 5 | Đơn không kèm **trạng thái lần thanh toán mới nhất** (phát hiện 2026-12-13) | Sau `202`, FE hỏi lại `GET /api/orders/:id` chỉ thấy đơn `held`: không phân biệt được "đang xác nhận" với "đối soát đã kết luận `failed`, hãy thử thẻ khác" → màn hình treo "Đang xác nhận…" mãi | Đơn trả kèm `latest_payment: { status, failure_code } \| null`. **Bắt buộc** |

Mục 1, 2, 3, 5 chỉ **đọc** dữ liệu; vẫn phải có test, giữ luật lọc theo `user_id` (đơn người khác → 404).

**Trạng thái màn hình phát sinh từ backend (phát hiện 2026-12-13):** đồng hồ đếm ngược về 0 nhưng đơn có payment
`processing` thì worker **cố ý không nhả vé** (tiền có thể đã bị trừ), đơn vẫn `held`. Màn hình thanh toán **không**
được báo "Giữ chỗ đã hết hạn" lúc đó, mà báo "Hết giờ giữ chỗ, thanh toán của bạn đang được xác nhận". Chỉ báo hết hạn
khi server trả `status = expired`. Luật chung: FE không tự kết luận trạng thái từ đồng hồ, chỉ từ server.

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

## 10. Điểm chốt với người dùng

| # | Điểm | Trạng thái |
| --- | --- | --- |
| 1 | Duyệt user flow (§3) và cấu trúc nội dung (§4) | ⏳ chờ (việc 7.1.1 → 7.1.5 ở §11) |
| 2 | Bổ sung API §5: mục 1, 2, 5 (đề xuất: có), mục 3 (tùy chọn) | ⏳ chờ (việc 7.1.4) |
| 3 | Phục vụ trang: **Nginx đứng trước** (file tĩnh + chuyển `/api` vào Fastify) | ✅ chốt 2026-12-13 |
| 4 | **JS thuần (ES modules), không bước build, kiểm tra kiểu bằng `// @ts-check` + JSDoc** với `tsc` đã có trong `api/` | ✅ chốt 2026-12-13 |
| 5 | Ai viết DOM: (A) AI viết, người dùng đọc; (B) AI dựng khung + `api.js`, người dùng viết phần hiển thị; (C) người dùng viết hết. Đề xuất: **A cho 1–2 màn hình đầu, sau đó B** | ⏳ chờ (hỏi trước việc 7.5.1) |
| 6 | Test giao diện: bằng tay trước (đề xuất), tự động sau | ⏳ chờ |
| 7 | Phong cách giao diện (người dùng có thể gửi ảnh tham khảo) | ⏳ chờ (hỏi ở việc 7.2.1) |
| 8 | Thanh toán `202` → FE **hỏi lại theo chu kỳ (polling)**, không WebSocket/SSE | ✅ chốt 2026-12-13 |

Lý do của 3, 4, 8: `Design.md` §12.2.

## 11. Danh sách việc nhỏ (làm lần lượt từ trên xuống)

**Cách dùng:** mỗi lần chỉ làm **một** việc. Xong việc nào thì đổi `⬜` thành `✅` (kèm ngày). Mỗi việc có cột
**"Xong khi"**: chưa thấy đúng điều đó thì chưa sang việc sau. Một việc thường mất 10–40 phút.
**Ai:** *Bạn* = người dùng tự làm · *AI* = AI làm, người dùng xem lại · *Cùng* = AI hướng dẫn, người dùng gõ / bấm.
Các nhóm 7.10 → 7.13 mới chia thô; sẽ chia nhỏ tiếp trước khi bắt đầu nhóm đó.
**Commit:** gom theo nhóm (cuối mỗi nhóm có việc "chốt nhóm"), chỉ khi người dùng bảo.

### Nhóm 7.1: Duyệt user flow và nội dung (chỉ đọc, chưa code)

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.1.1 | Đọc luồng A (khám phá) và luồng B (mua vé) ở §3 | Bạn | Ghi được góp ý, hoặc nói "ổn" |
| ⬜ | 7.1.2 | Đọc luồng C (tài khoản), D (vé) và "luật chung mọi màn hình" ở §3 | Bạn | Như trên |
| ⬜ | 7.1.3 | Đọc bảng cấu trúc nội dung §4: mỗi màn hình hiện gì, lấy từ API nào | Bạn | Như trên |
| ⬜ | 7.1.4 | Chốt các API còn thiếu §5 (mục 1, 2, 5 bắt buộc; mục 3 tùy chọn) | Bạn | §10 điểm 2 thành ✅ |
| ⬜ | 7.1.5 | AI sửa §3–§5 theo góp ý; bạn duyệt lần cuối | AI → Bạn | §10 điểm 1 thành ✅, §0 dòng 7.1 thành ✅ |

### Nhóm 7.2: Wireframe, mỗi màn hình một việc (AI vẽ thành artifact, bạn duyệt)

Mỗi màn hình gồm: khung bằng ký tự, cây DOM, 5 trạng thái (đang tải · rỗng · lỗi · có dữ liệu · không có quyền),
bảng mã lỗi → câu hiển thị.

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.2.1 | Khung chung: thanh điều hướng, vùng thông báo nổi, cách hiển thị "đang tải" / "lỗi" dùng chung. Chốt phong cách (§10 điểm 7) | AI → Bạn | Bạn duyệt |
| ⬜ | 7.2.2 | Trang chủ (danh sách sự kiện) | AI → Bạn | Bạn duyệt |
| ⬜ | 7.2.3 | Chi tiết sự kiện (bảng loại vé, ô số lượng, tổng tạm tính, nút Giữ chỗ) | AI → Bạn | Bạn duyệt |
| ⬜ | 7.2.4 | Đăng nhập, Đăng ký (gồm 429 "thử lại sau N giây") | AI → Bạn | Bạn duyệt |
| ⬜ | 7.2.5 | Thanh toán: đồng hồ, 201 / 202 / 402, "hết giờ nhưng đang xác nhận" (§5) | AI → Bạn | Bạn duyệt |
| ⬜ | 7.2.6 | Vé của tôi + Đơn của tôi | AI → Bạn | Bạn duyệt |
| ⬜ | 7.2.7 | Tài khoản (đổi mật khẩu, đăng xuất mọi thiết bị, `SESSION_REVOKED`) | AI → Bạn | Bạn duyệt |
| ⬜ | 7.2.8 | Chốt nhóm: ghi wireframe vào §6, bảng tổng mã lỗi → câu hiển thị | AI → Bạn | §0 dòng 7.2 thành ✅. **Từ đây mới được viết code FE** |

### Nhóm 7.3: API còn thiếu (backend, chỉ đọc, mỗi API một việc)

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.3.1 | `GET /api/orders`: đơn của người gọi, mới nhất trước, có giới hạn số dòng | AI | Test: chỉ thấy đơn của mình, chưa đăng nhập → 401. `npm run check` đạt |
| ⬜ | 7.3.2 | Đơn trả kèm `event_id`, `event_name` (cả `GET /api/orders/:id` và danh sách) | AI | Test đạt; schema response có trường mới |
| ⬜ | 7.3.3 | Đơn trả kèm `latest_payment` (§5 mục 5) | AI | Test: sau đối soát `failed`, đơn vẫn `held` nhưng `latest_payment.status = failed` |
| ⬜ | 7.3.4 | (Tùy chọn, nếu 7.1.4 chọn) `min_price` trong danh sách sự kiện | AI | Test đạt |
| ⬜ | 7.3.5 | Bạn tự gọi thử các API mới bằng `curl` theo hướng dẫn | Cùng | Bạn thấy đúng JSON như wireframe cần |
| ⬜ | 7.3.6 | Chốt nhóm: README, playbook | AI | `npm run check` "✔ Tất cả đạt." |

### Nhóm 7.4: Nginx đứng trước (hạ tầng)

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.4.1 | Tạo `web/index.html` chỉ có chữ "Hello" | Bạn | File tồn tại |
| ⬜ | 7.4.2 | Thêm service `nginx` vào `docker-compose.yml` (image ghim phiên bản, chỉ nghe `127.0.0.1:8080`), chỉ phục vụ `web/` | AI → Cùng chạy | Mở `http://localhost:8080` thấy "Hello" |
| ⬜ | 7.4.3 | Nối `/api/` từ Nginx vào Fastify (bẫy mạng Docker: `127.0.0.1` trong container không phải máy mình). Thử, rồi trình bày cách nối để bạn chọn. **Không** mở API ra `0.0.0.0` | AI → Bạn chọn | Gọi `http://localhost:8080/api/events` nhận được **phản hồi của Fastify** (dự kiến là 400 `INVALID_HOST`: đúng, đó là bẫy ở việc sau) |
| ⬜ | 7.4.4 | Bẫy Host/Origin: thêm `localhost:8080` vào `ALLOWED_HOSTS` / `ALLOWED_ORIGINS` (`.env.example`, README) | AI | `/api/events` qua 8080 trả 200; POST từ Origin lạ vẫn 403 (test) |
| ⬜ | 7.4.5 | Bẫy IP thật: Fastify chỉ tin header IP khi request đến từ Nginx; Nginx **ghi đè** `X-Forwarded-For` | AI | Test: client tự gửi `X-Forwarded-For` giả → bị bỏ qua; chống dò mật khẩu đếm đúng IP |
| ⬜ | 7.4.6 | Kiểm tra bằng tay qua DevTools (tab Network): request đi qua 8080, đăng nhập được, cookie có `HttpOnly` | Cùng | Bạn tự thấy cả 3 điều |
| ⬜ | 7.4.7 | Chốt nhóm: README (lệnh bật Nginx), playbook | AI | `npm run check` đạt |

### Nhóm 7.5: Lớp nền frontend (mỗi file một việc)

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.5.0 | Hỏi §10 điểm 5 (ai viết DOM) | Bạn | §10 điểm 5 thành ✅ |
| ⬜ | 7.5.1 | Cấu hình `@ts-check` cho `web/` + đưa vào `npm run check`, kèm bước **quét `innerHTML`/`eval`…** trong `web/` | AI | Cố tình viết sai kiểu → check đỏ; cố tình thêm `innerHTML` → check đỏ |
| ⬜ | 7.5.2 | `index.html` + `css/style.css` (biến màu, chữ, khoảng cách) | theo §10.5 | Trang trắng có khung, F5 không lỗi Console |
| ⬜ | 7.5.3 | `js/dom.js`: hàm tạo thẻ an toàn (chỉ `textContent`) | theo §10.5 | Thử đưa chuỗi `<img src=x onerror=alert(1)>` vào → hiện ra **chữ**, không chạy |
| ⬜ | 7.5.4 | `js/format.js`: tiền VND, ngày giờ Việt Nam | theo §10.5 | `1500000` → "1.500.000 ₫"; giờ đúng múi Việt Nam |
| ⬜ | 7.5.5 | `js/api.js`: nơi duy nhất gọi `fetch`; lỗi chung 401 / 429 / 503; gắn `Idempotency-Key` | theo §10.5 | Gọi `/api/events` in ra Console; tắt API → nhận lỗi gọn, không văng |
| ⬜ | 7.5.6 | `js/router.js`: `#/...` → hàm vẽ màn hình; đường lạ → trang 404 | theo §10.5 | Gõ `#/abc` thấy trang 404 |
| ⬜ | 7.5.7 | `js/state.js`: ai đang đăng nhập (gọi `/api/auth/me`) | theo §10.5 | Console in ra user hoặc "chưa đăng nhập" |
| ⬜ | 7.5.8 | Thanh điều hướng (header) | theo §10.5 | Hiện đúng "Đăng nhập" hoặc email |
| ⬜ | 7.5.9 | Chốt nhóm | AI | `npm run check` đạt |

### Nhóm 7.6: Màn hình đầu tiên chạy xuyên suốt

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.6.1 | Trang chủ: gọi API, vẽ thẻ sự kiện | theo §10.5 | Thấy đúng các sự kiện trong DB |
| ⬜ | 7.6.2 | Trang chủ: 4 trạng thái còn lại (đang tải, rỗng, lỗi) | Cùng | Tắt API → thấy thông báo lỗi; mạng chậm (DevTools) → thấy "đang tải" |
| ⬜ | 7.6.3 | Chi tiết sự kiện: thông tin + bảng loại vé; id lạ → 404 | theo §10.5 | `#/events/999999` thấy "Không tìm thấy sự kiện" |
| ⬜ | 7.6.4 | Ô chọn số lượng + tổng tạm tính (chưa giữ chỗ) | theo §10.5 | Tổng đổi khi đổi số lượng; không quá 10 |
| ⬜ | 7.6.5 | Kiểm tra bằng tay theo danh sách + chốt nhóm | Cùng | Đủ mục; `npm run check` đạt |

### Nhóm 7.7: Đăng nhập, đăng ký

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.7.1 | Form đăng nhập; sai → "Sai email hoặc mật khẩu" | theo §10.5 | Đăng nhập được, header đổi sang email |
| ⬜ | 7.7.2 | 429 → "Thử lại sau N giây" (đọc `Retry-After`) | theo §10.5 | Sai nhiều lần thấy đếm giây |
| ⬜ | 7.7.3 | Form đăng ký; 201 → tự đăng nhập; 409, 400 hiện dưới ô nhập | theo §10.5 | Đăng ký xong vào luôn |
| ⬜ | 7.7.4 | "Quay lại trang đang dở" chỉ nhận đường `#/...` (chống open redirect) | theo §10.5 | Thử `next=https://example.com` → bị bỏ qua, về trang chủ |
| ⬜ | 7.7.5 | Đăng xuất; mọi 401 → về Đăng nhập | theo §10.5 | Đăng xuất ở tab khác → tab này về Đăng nhập khi bấm gì đó |

### Nhóm 7.8: Giữ chỗ và thanh toán

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.8.1 | Nút Giữ chỗ: sinh `Idempotency-Key` lúc bấm, khóa nút khi đang gửi | theo §10.5 | Bấm nhanh 2 lần → chỉ 1 đơn trong DB |
| ⬜ | 7.8.2 | Các lỗi 409 (`SOLD_OUT`, `TOO_MANY_ACTIVE_HOLDS`, `EVENT_ALREADY_STARTED`) | theo §10.5 | Mỗi lỗi hiện đúng câu |
| ⬜ | 7.8.3 | Trang thanh toán: tên sự kiện, dòng vé, tổng | theo §10.5 | Tải lại trang vẫn đủ thông tin |
| ⬜ | 7.8.4 | Đồng hồ đếm ngược theo `expires_at` **của server** | theo §10.5 | Chỉnh giờ máy tính sai → đồng hồ vẫn đúng |
| ⬜ | 7.8.5 | Thanh toán 201 → vé; 402 → "thử thẻ khác" (mã mới) | theo §10.5 | Thẻ bị từ chối rồi thẻ đúng → thành công |
| ⬜ | 7.8.6 | 202 → "Đang xác nhận…" + polling `latest_payment` | Cùng | Tắt cổng giả → 202; bật lại + worker → tự chuyển thành công hoặc thất bại |
| ⬜ | 7.8.7 | Hết giờ: `expired` → "Hết hạn"; còn `processing` → "đang xác nhận" (§5) | Cùng | Thử cả 2 tình huống |
| ⬜ | 7.8.8 | Kiểm tra bằng tay + chốt nhóm | Cùng | Đủ mục; `npm run check` đạt |

### Nhóm 7.9: Vé của tôi và Tài khoản

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ⬜ | 7.9.1 | Vé của tôi, nhóm theo sự kiện | theo §10.5 | Thấy vé vừa mua |
| ⬜ | 7.9.2 | Đơn của tôi (đơn đang giữ → link sang thanh toán) | theo §10.5 | Đóng tab rồi vẫn tìm lại được đơn |
| ⬜ | 7.9.3 | Đổi mật khẩu | theo §10.5 | Tab khác (phiên cũ) → "Bạn đã bị đăng xuất do thay đổi bảo mật" |
| ⬜ | 7.9.4 | Đăng xuất mọi thiết bị + chốt nhóm | theo §10.5 | Như trên; `npm run check` đạt |

### Nhóm 7.10 → 7.13 (chia thô, sẽ chia nhỏ trước khi làm)

| | Mã | Việc |
| --- | --- | --- |
| ⬜ | 7.10 | Lab XSS trên nhánh `lab/xss` (không merge): tự cài `innerHTML` → tấn công qua tên sự kiện, email, `#...` → thấy cookie `HttpOnly` vẫn không đọc được → vá |
| ⬜ | 7.11 | Header bảo mật (CSP, chống iframe, `nosniff`, `Referrer-Policy`) + trang "kẻ xấu" ở cổng khác thử CSRF, clickjacking |
| ⬜ | 7.12 | Gửi email: Mailpit + worker đọc `email_outbox` |
| ⬜ | 7.13 | Vé + QR có chữ ký |
