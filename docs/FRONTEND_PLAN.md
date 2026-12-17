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
| 7.1 | User flow + cấu trúc nội dung (§3, §4 file này) | ✅ Duyệt 2026-12-14 |
| 7.2 | Wireframe + cây DOM + 5 trạng thái cho từng màn hình (§6), mockup màu (§7) | ✅ Duyệt 2026-12-15 |
| 7.3 | API còn thiếu (§5) | ✅ Xong 2026-12-15 |
| 7.4 | Nginx đứng trước | ✅ Xong 2026-12-15 |
| 7.5 | Lớp nền frontend | ✅ Xong 2026-12-16 |
| 7.6 | Trang chủ + chi tiết sự kiện | ✅ Xong 2026-12-16, người dùng đã duyệt |
| 7.7 | Đăng nhập, đăng ký | ✅ Xong 2026-12-16. AI viết, người dùng duyệt (người dùng chọn 2026-12-16: "cứ code tiếp") |
| 7.8 | Giữ chỗ và thanh toán | 🔶 Xong 2026-12-17, chờ người dùng duyệt chốt nhóm |
| 7.9 | Vé của tôi và Tài khoản | ✅ Xong 2026-12-17 |
| 7.10 → 7.13 | Xem §2 | ⏳ Chưa làm |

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
   ├─ id lạ / sự kiện nháp → 404 → "Không tìm thấy sự kiện" + nút về trang chủ
   ├─ loại vé price = null → "Chưa mở bán", không có ô số lượng
   └─ loại vé còn 0 → "Hết vé", khóa ô số lượng
```
- **(A1, chốt 2026-12-14)** Danh sách ẩn sự kiện đã bắt đầu, nhưng trang chi tiết thì không (ai giữ link cũ vẫn vào
  được). FE **không** tự so `starts_at` với đồng hồ máy khách; cứ hiện nút, server từ chối bằng
  `409 EVENT_ALREADY_STARTED` thì báo "Sự kiện đã bắt đầu, không bán vé nữa" và ẩn nút.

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
   ├─ 422 IDEMPOTENCY_KEY_REUSED ──► không nên xảy ra nếu làm đúng luật B1; nếu gặp: sinh mã mới, báo "thử lại"
   └─ mạng lỗi / 503 ──► gửi lại CÙNG mã (giỏ vé không đổi)

Trang thanh toán ── đếm ngược theo expires_at CỦA SERVER ── chọn thẻ (giả) ── bấm "Thanh toán"
   ▼ POST /api/orders/:id/pay
   ├─ 201 ──► "Thành công" ──► Vé của tôi
   ├─ 202 đang xử lý ──► "Đang xác nhận…" ── polling GET /api/orders/:id, đọc latest_payment (§5 mục 5)
   │      ├─ latest_payment = succeeded (đơn paid) ──► "Thành công"
   │      └─ latest_payment = failed ──► "Thanh toán không thành công, thử thẻ khác" (mã MỚI)
   ├─ 402 thẻ bị từ chối ──► "Thẻ bị từ chối, thử thẻ khác" (lần thử mới = mã MỚI)
   ├─ 409 PAYMENT_IN_PROGRESS ──► "Đơn đang được thanh toán ở nơi khác, chờ kết quả" ── chuyển sang polling
   ├─ 409 ORDER_ALREADY_PAID ──► KHÔNG báo lỗi: "Đơn đã được thanh toán" ──► Vé của tôi
   ├─ 409 ORDER_EXPIRED ──► "Giữ chỗ đã hết hạn" + nút chọn lại vé
   └─ đồng hồ về 0 ──► hỏi lại server; chỉ báo hết hạn khi server nói expired (§5: còn processing = "đang xác nhận")
```
- **(B1, chốt 2026-12-14) Mã chống trùng (`Idempotency-Key`):** giỏ vé (hoặc thẻ) **không đổi** thì gửi lại **cùng
  mã**; giỏ vé **đổi** thì **sinh mã mới**. Nếu không, khách sửa số lượng sau lỗi mạng sẽ nhận
  `422 IDEMPOTENCY_KEY_REUSED` (server đúng: cùng mã mà nội dung khác).
- **(B2, chốt 2026-12-14)** Số lượng đã chọn giữ qua bước đăng nhập bằng `sessionStorage` (không phải bí mật; mất khi
  đóng tab là chấp nhận được). Token phiên **không bao giờ** nằm ở đây, chỉ ở cookie `HttpOnly`.
- **(B3, chốt 2026-12-14)** Mở 2 tab cùng thanh toán: tab kia **đang** trả → `PAYMENT_IN_PROGRESS`, chờ; tab kia
  **đã** trả → `ORDER_ALREADY_PAID`, coi là thành công.

**Luồng C: Tài khoản**
```
Đăng ký ── 201 (KHÔNG có cookie) ──► FE tự gọi /login (khỏi gõ lại) ──► về trang đang dở
   ├─ 409 EMAIL_TAKEN ──► "Email đã có tài khoản" + link Đăng nhập
   ├─ 400 INVALID_EMAIL ──► báo dưới ô email
   ├─ 400 PASSWORD_TOO_SHORT / PASSWORD_TOO_LONG ──► báo dưới ô mật khẩu (12–128 ký tự)
   └─ 429 ──► "Thử lại sau N giây"
Đăng nhập ── 401 INVALID_CREDENTIALS ──► "Sai email hoặc mật khẩu" (một câu chung, không nói sai cái nào)
          └─ 429 TOO_MANY_ATTEMPTS ──► "Thử lại sau N giây" (đọc Retry-After), khóa nút đến hết giờ
Tài khoản ── Đổi mật khẩu (nhập mật khẩu cũ + mới) ──► 204 (+ cookie mới) ──► "Đã đổi, các thiết bị khác đã bị đăng xuất"
          │    ├─ 403 INVALID_CURRENT_PASSWORD ──► "Mật khẩu hiện tại không đúng"
          │    ├─ 400 PASSWORD_UNCHANGED / TOO_SHORT / TOO_LONG ──► báo dưới ô mật khẩu mới
          │    ├─ 409 PASSWORD_CHANGED_CONCURRENTLY ──► "Mật khẩu vừa được đổi ở nơi khác" ──► đăng nhập lại
          │    └─ 429 ──► "Thử lại sau N giây"
          ── Đăng xuất / Đăng xuất mọi thiết bị (204) ──► về trang chủ, header thành "Đăng nhập"
```

**Luồng D: Xem vé:** Vé của tôi → danh sách vé nhóm theo sự kiện (QR ở bước 7.13). `GET /api/tickets` đã trả đủ
`event_name`, `venue`, `starts_at` nên nhóm được, không cần API mới. Chưa có vé → "Bạn chưa có vé nào" + link trang chủ.

**Luật chung mọi màn hình:**
- **Khách (chưa đăng nhập) là trạng thái bình thường, không phải lỗi.** Lúc mở trang, FE gọi `GET /api/auth/me`:
  401 nghĩa là "khách", **không** chuyển trang (nếu không, khách vào trang chủ sẽ bị đá sang Đăng nhập).
- 401 `UNAUTHENTICATED` **ở trang hoặc hành động cần đăng nhập** (giữ chỗ, thanh toán, vé, tài khoản) → về Đăng nhập,
  nhớ trang đang dở.
- 401 `SESSION_REVOKED` → "Bạn đã bị đăng xuất do thay đổi bảo mật" → Đăng nhập.
- 503 `SERVER_BUSY` → "Hệ thống đang bận, thử lại sau N giây" (đọc `Retry-After`).
- 500 hoặc lỗi lạ → "Có lỗi xảy ra" + **mã yêu cầu** (`request_id`) để khách báo lại; không hiện chi tiết kỹ thuật.
- Mất mạng (không có phản hồi) → "Không kết nối được máy chủ", có nút thử lại.
- **FE hiển thị câu của chính mình theo `error.code`**, không in nguyên `error.message` của server (phát hiện
  2026-12-14: câu `SOLD_OUT` của server ghi id nội bộ "Loại vé 3 chỉ còn 2 vé…"). `code` lạ → câu chung + `request_id`.
- **"Quay lại trang đang dở" chỉ nhận đường dẫn nội bộ `#/...`**. Nhận địa chỉ ngoài (`?next=https://evil.com`)
  là lỗi **open redirect**.

## 4. Cấu trúc nội dung (bản nháp 7.1)

**Thanh điều hướng (mọi trang):** Logo/Trang chủ · Vé của tôi · [email + Tài khoản] hoặc [Đăng nhập]

| Màn hình | URL | Nội dung, theo thứ tự ưu tiên | Dữ liệu từ |
| --- | --- | --- | --- |
| Trang chủ | `#/` | Mỗi sự kiện: tên, ngày giờ (giờ VN), địa điểm, [giá thấp nhất ❌] | `GET /api/events`: có `name`, `venue`, `starts_at`; **không có giá** |
| Chi tiết | `#/events/:id` | Tên, ngày giờ, địa điểm → bảng loại vé (tên, giá, còn lại, ô số lượng) → tổng tạm tính → nút Giữ chỗ → ghi chú "giữ 10 phút" | `GET /api/events/:id`: `price` (có thể `null` = chưa bán), `available_qty`. Tổng tạm tính chỉ để hiển thị, server tính lại |
| Thanh toán | `#/orders/:id` | **Đồng hồ đếm ngược** → tên sự kiện → dòng vé (tên, số lượng, đơn giá) → tổng → chọn thẻ → nút Thanh toán; đang chờ: "Đang xác nhận…" | `GET /api/orders/:id`: `items`, `total`, `expires_at`, `status` có sẵn; **thiếu** tên sự kiện (§5 mục 2) và `latest_payment` (§5 mục 5) |
| Đơn của tôi | `#/orders` | Đơn mới nhất trước: tên sự kiện, tổng, trạng thái; đơn đang giữ → nút "Thanh toán tiếp" | **Chưa có API** (§5 mục 1) |
| Vé của tôi | `#/tickets` | Nhóm theo sự kiện → từng vé: loại, mã vé, trạng thái | `GET /api/tickets`: đủ (có `event_name`, `venue`, `starts_at`) |
| Đăng nhập / Đăng ký | `#/login`, `#/register` | Email, mật khẩu, nút, link chuyển qua lại; gợi ý "12–128 ký tự" | `POST /api/auth/login`, `/register` |
| Tài khoản | `#/account` | Email, ngày tạo → link "Đơn của tôi" → đổi mật khẩu → đăng xuất / đăng xuất mọi thiết bị | `GET /api/auth/me`, `POST /api/auth/password`, `/logout`, `/logout-all` |

Thanh điều hướng thêm mục **Đơn của tôi** (khi đã đăng nhập).

## 5. API còn thiếu (phát hiện khi làm 7.1) — chốt 2026-12-14: làm cả mục 1, 2, 3, 5

| # | Thiếu | Hậu quả | Đề xuất |
| --- | --- | --- | --- |
| 1 | Không có API liệt kê **đơn của tôi** | Đóng tab trang thanh toán thì không tìm lại được đơn đang giữ; nhánh `TOO_MANY_ACTIVE_HOLDS` không chỉ được tới đơn nào | `GET /api/orders?limit=20&before=<id>` (đơn của người gọi, mới nhất trước), **phân trang bằng con trỏ** (keyset), trả `next_cursor` hoặc `null`. **Bắt buộc** (chốt con trỏ 2026-12-15) |
| 2 | Đơn không kèm **tên sự kiện** | Tải lại trang thanh toán thì không biết đang trả cho sự kiện nào | Thêm `event_id`, `event_name` vào đơn. **Bắt buộc** |
| 3 | Danh sách sự kiện **không có giá** | Thẻ sự kiện không hiện "Từ … đ" | Thêm `min_price` (`null` khi chưa loại vé nào có giá). **Làm** (người dùng chọn) |
| 4 | Danh sách thẻ thanh toán giả | FE phải ghi cứng `pm_card_visa`… | Chấp nhận ghi cứng (chỉ là cổng giả) |
| 5 | Đơn không kèm **trạng thái lần thanh toán mới nhất** (phát hiện 2026-12-13) | Sau `202`, FE hỏi lại `GET /api/orders/:id` chỉ thấy đơn `held`: không phân biệt được "đang xác nhận" với "đối soát đã kết luận `failed`, hãy thử thẻ khác" → màn hình treo "Đang xác nhận…" mãi | Đơn trả kèm `latest_payment: { status, failure_code } \| null`. **Bắt buộc** |

Mục 1, 2, 3, 5 chỉ **đọc** dữ liệu; vẫn phải có test, giữ luật lọc theo `user_id` (đơn người khác → 404).

**Trạng thái màn hình phát sinh từ backend (phát hiện 2026-12-13):** đồng hồ đếm ngược về 0 nhưng đơn có payment
`processing` thì worker **cố ý không nhả vé** (tiền có thể đã bị trừ), đơn vẫn `held`. Màn hình thanh toán **không**
được báo "Giữ chỗ đã hết hạn" lúc đó, mà báo "Hết giờ giữ chỗ, thanh toán của bạn đang được xác nhận". Chỉ báo hết hạn
khi server trả `status = expired`. Luật chung: FE không tự kết luận trạng thái từ đồng hồ, chỉ từ server.

## 6. Wireframe (bước 7.2): đã duyệt, nằm trong repo

**Bản vẽ: `docs/wireframes/`** (7 file HTML tĩnh, mở bằng trình duyệt; mục lục + **danh sách tự kiểm tra**
trong `docs/wireframes/README.md`). Đây là nguồn sự thật về giao diện cho người và AI agent: code trong `web/`
phải khớp nội dung bản vẽ. Bản gốc vẽ trên canvas artifact riêng tư của chủ repo; bản trong repo là bản chính thức
(chép 2026-12-15). Mỗi màn hình có: khung xương, cây DOM, dữ liệu từ API, 5 trạng thái, bảng mã lỗi → câu hiển thị,
luật riêng, "cố ý chưa làm".

**Luật đã chốt khi vẽ (tóm tắt, chi tiết trong từng file):**

| Màn hình | Luật |
| --- | --- |
| Mọi màn hình | Câu hiển thị do FE viết theo `error.code`; `GET /api/auth/me` trả 401 = khách (không chuyển trang); "đang tải" chỉ hiện sau 300 ms; thông báo thành công tự ẩn 5 giây, thông báo lỗi phải bấm đóng; nút cao ≥ 44px |
| Trang chủ | Danh sách dạng hàng, không ảnh, **không** hiện số vé; `min_price` null → "Chưa có giá"; không tìm kiếm / lọc / phân trang (chưa cần) |
| Chi tiết sự kiện | Nút − / +; "+" tắt khi bằng số còn lại hoặc tổng 10 vé; tạm tính chỉ để hiển thị; số vé tự cập nhật mỗi 30 giây ± ngẫu nhiên **chỉ khi tab đang mở**, cập nhật ngay khi quay lại tab; `SOLD_OUT` → tải lại số vé, giảm số đã chọn |
| Đăng nhập, Đăng ký | `form method="post"`; **không** `maxlength` ô mật khẩu; `autocomplete` đúng (`username`, `current-password`, `new-password`); không ô nhập lại mật khẩu, không luật chữ hoa/số; `next` chỉ nhận mẫu `#/[A-Za-z0-9/_-]*`; đăng ký xong tự gọi `/login` |
| Thanh toán | Máy trạng thái 6 bộ mặt chọn từ `order.status` + `latest_payment` + giờ hết hạn; đồng hồ trừ độ lệch lấy từ header `Date`; về 0 thì hỏi lại server, không tự báo hết hạn; polling 3 giây (30 giây đầu) rồi 10 giây, ngừng khi tab ẩn; mất mạng → gửi lại **cùng** mã, 402 → mã **mới** |
| Đơn, Vé của tôi | Đơn: phân trang con trỏ 20 đơn, nút "Xem thêm"; trạng thái đơn dùng chung một hàm với trang thanh toán. Vé: nhóm theo sự kiện; **mã vé che mặc định** (bearer credential), không nằm trên URL, không lưu `localStorage` |
| Tài khoản | Đổi mật khẩu phải nhập mật khẩu hiện tại; đăng xuất mọi thiết bị có khung xác nhận ngay dưới nút; chưa làm: đổi email, danh sách thiết bị, 2FA |

**Chi tiết quyết khi code 7.6 (bản vẽ không ghi hoặc hai bản vẽ khác nhau):**
- "Sắp hết" (màu nhấn) = còn dưới 10 vé, tức không đủ một đơn tối đa.
- Nút − / + "tắt" bằng `aria-disabled`, không bằng `disabled`: người dùng bàn phím không bị mất con trỏ khi chạm giới hạn.
- Điện thoại vẫn có link "← Tất cả sự kiện" (theo mockup 08; wireframe 03 không vẽ). Dưới 350px, số còn lại xuống dòng riêng.
- Phần đầu trang chi tiết theo wireframe 03 (ngày giờ là một dòng chữ), chưa dùng khối ngày lớn màu xanh của mockup 08.

**Chi tiết quyết khi code 7.7 (bản vẽ không ghi):**
- Ô trống: "Vui lòng nhập email." / "Vui lòng nhập mật khẩu." Đăng nhập **không** báo "mật khẩu quá ngắn" (luật có thể đã đổi sau khi tài khoản cũ được tạo).
- Dòng nhắc khi có `next`: trang sự kiện → "Đăng nhập để tiếp tục giữ chỗ."; trang khác → "Bạn cần đăng nhập để xem trang này."
- Email mang từ Đăng ký sang Đăng nhập bằng biến trong bộ nhớ, không qua URL (URL nằm lại trong lịch sử trình duyệt).
- Request đăng nhập **không** bị hủy khi rời trang: server vẫn có thể đã cấp phiên, phải nhận trả lời để thanh điều hướng vẽ đúng.
- Đăng xuất mà mất mạng: báo "Bạn CHƯA được đăng xuất", giữ nguyên trạng thái. Cookie `HttpOnly` chỉ server xóa được.
- Trang công khai không biết ngay khi tab khác đăng xuất: thanh điều hướng còn email cũ tới lần bấm vào trang cần đăng nhập. Chấp nhận được vì server chặn mọi request.

**Chi tiết quyết khi code 7.8.1–7.8.3 (bản vẽ không ghi):**
- Mất mạng hoặc 503: web tự gửi lại 2 lần (sau 1 giây, 3 giây, cộng một khoảng ngẫu nhiên, và không sớm hơn `Retry-After`), cùng mã, cùng nội dung chụp lúc bấm. Vẫn hỏng thì nút thành "Thử lại", bấm là gửi lại cùng mã.
- Trình duyệt cũng **tự gửi lại** POST khi kết nối đứt (thấy khi thử bằng Edge): mã chống trùng cần cả khi code không tự gửi lại.
- Mã chỉ nhớ trong bộ nhớ của trang. Mất mạng rồi F5 thì lần bấm sau là mã mới: có thể thành 2 đơn, bị chặn bởi giới hạn 2 đơn đang giữ.
- Nút "Giữ chỗ" tắt bằng `aria-disabled` như nút − / +. Trong lúc gửi, nút − / + cũng tắt.
- Luôn hỏi server rồi mới chuyển sang Đăng nhập (chờ 401), không đoán theo tên đang nhớ: tab khác có thể vừa đăng nhập.
- Giỏ lưu trong `sessionStorage` bị xóa ngay khi đọc lại, không tự hiện lại ở lần mua sau.
- Rời trang lúc đang gửi: không hủy request, xong thì báo "Đã giữ chỗ: đơn #N", không kéo người dùng về.

**Chi tiết quyết khi code 7.8.4–7.8.7 (bản vẽ không ghi):**
- Độ lệch giờ lấy lúc **nhận** trả lời (không lấy giữa lúc gửi và nhận: thanh toán có thể mất 10 giây), cập nhật ở mọi request, bỏ qua chênh lệch dưới 1 giây.
- Bỏ mã chống trùng chỉ khi server trả lời rõ (4xx). Mất mạng hoặc 5xx thì giữ: tiền có thể đã bị trừ.
- `ORDER_EXPIRED` → đọc lại đơn rồi mới báo. Server xét giờ trước khi xét thanh toán đang chạy, nên tab khác có thể đang trả dở: lúc đó hiện bộ mặt ⑥, không nói "chưa bị trừ tiền".
- Gửi lại 2 lần vẫn mất mạng: đọc lại đơn; server chưa ghi nhận gì thì nút thành "Thử lại" (cùng mã).
- Đang xác nhận: đồng hồ vẫn chạy nhưng bỏ câu "Sau đó vé được trả lại", vì worker không nhả vé lúc này.
- Đang chờ khách trả tiền: không hỏi định kỳ, chỉ hỏi khi quay lại tab hoặc hết giờ.
- Câu trả lời cũ về muộn (hỏi trước khi bấm Thanh toán) bị bỏ, không đè lên kết quả mới.
- Rời trang lúc đang trả: không hủy, kết quả hiện bằng thông báo nổi.
- Worker không chạy thì đơn quá giờ đứng ở "Đang kiểm tra đơn…" (đúng thiết kế: chỉ server được nói hết hạn).
- Câu "Vé vẫn đang được giữ." (bộ mặt ④) nằm chung khung với câu lỗi thẻ: trên điện thoại, đồng hồ đã bị cuộn khuất lúc đó (sửa ở 7.8.8).
- Điện thoại hẹp, số tiền dài: nút "Giữ chỗ" xuống dòng riêng thay vì đè lên số tiền (sửa ở 7.8.8).

**Chi tiết quyết khi code 7.9 (bản vẽ không ghi):**
- Đơn đã trả ghi "Đã thanh toán · **đặt lúc** …": API chỉ có `created_at`, không có giờ trả tiền, nên không được viết như thể đó là giờ trả.
- Danh sách đơn hỏi lại từng đơn đang chờ (`GET /api/orders/:id`), không tải lại cả danh sách. Đơn về 0 mà server chưa kết luận ("Đang kiểm tra đơn") cũng được hỏi lại.
- Cả hàng bấm được nhưng chỉ có một thẻ `<a>` (CSS kéo rộng vùng bấm).
- "Đã diễn ra" = quá 12 giờ sau giờ bắt đầu (DB không có giờ kết thúc). Vé chưa soát của sự kiện cũ vẫn xem được mã.
- Đổi mật khẩu mà mất mạng: báo "chưa rõ đã đổi hay chưa, thử mật khẩu mới trước", không báo thất bại.
- Form đổi mật khẩu có ô `username` ẩn để trình quản lý mật khẩu cập nhật đúng tài khoản.
- Đăng nhập lại thì tự gỡ thông báo "Bạn đã bị đăng xuất".
- Rà lại 2026-12-17 bằng Edge trên hệ thống thật (hai máy, nhiều tab, mất mạng, 429 thật, bề rộng 320–1100px): sửa thông báo nổi che thanh điều hướng, và sự kiện đã diễn ra chỉ mờ tên thay vì cả khối.

## 7. Kiến trúc frontend (đề xuất, chờ chốt §10)

```
Trình duyệt ──► http://localhost:8088 ──► [Nginx]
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
không lộ IP người xem. Font **tự host** trong `web/fonts/` (trước đây ghi "font hệ điều hành", đổi khi chọn hướng C).

**Hướng thị giác: C "Áp phích"** (chốt 2026-12-15, bản vẽ `docs/wireframes/08-mockup-mau.html`). Trắng, đen, **một** màu nhấn;
chữ rất to, đường kẻ dày, góc vuông; không gradient, không đổ bóng, không emoji.

| Biến | Giá trị | Dùng cho |
| --- | --- | --- |
| nền trang / nền ngoài | `#ffffff` / `#f0f0ec` | |
| mực | `#0a0a0a` | chữ, đường kẻ 3px (khối) và 1px (hàng) |
| chữ phụ | `#555555` | ghi chú, gợi ý |
| màu nhấn | `#1d3cff` | **chỉ**: nút chính, link, ngày sự kiện, "sắp hết", viền focus |
| font | Be Vietnam Pro 400 / 600 / 800, dự phòng `system-ui` | 800 cho tiêu đề, giá, số lượng. Tiêu đề `line-height` ≥ 1.15: thấp hơn thì dấu tiếng Việt chồng (Ế, Ỗ) dính dòng bên cạnh |

Độ tương phản các cặp chữ chính đều ≥ 6,6 : 1 (WCAG cần 4,5). Tải font và Pico.css: **hỏi người dùng trước** (7.5.2);
tên biến `--pico-*` đã đối chiếu với Pico 2.1.1 (đúng hết). **Nâng phiên bản** Pico hoặc font: tải từ npm, đối chiếu sha512,
đọc qua (không `@import`, không `url()` ra ngoài), đổi tên file theo phiên bản.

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
| 1 | Duyệt user flow (§3) và cấu trúc nội dung (§4) | ✅ chốt 2026-12-14 |
| 2 | Bổ sung API §5: làm cả mục 1, 2, 3, 5 | ✅ chốt 2026-12-14 |
| 3 | Phục vụ trang: **Nginx đứng trước** (file tĩnh + chuyển `/api` vào Fastify) | ✅ chốt 2026-12-13 |
| 4 | **JS thuần (ES modules), không bước build, kiểm tra kiểu bằng `// @ts-check` + JSDoc** với `tsc` đã có trong `api/` | ✅ chốt 2026-12-13 |
| 5 | Ai viết DOM: (A) AI viết, người dùng đọc; (B) AI dựng khung + `api.js`, người dùng viết phần hiển thị; (C) người dùng viết hết. Đề xuất: **A cho 1–2 màn hình đầu, sau đó B** | ⏳ chờ (hỏi trước việc 7.5.1) |
| 6 | Test giao diện: bằng tay trước (đề xuất), tự động sau | ⏳ chờ |
| 7 | Phong cách giao diện: **gọn, nhiều chữ, dạng danh sách, không ảnh** (backend chưa có ảnh sự kiện) | ✅ chốt 2026-12-14 |
| 8 | Thanh toán `202` → FE **hỏi lại theo chu kỳ (polling)**, không WebSocket/SSE | ✅ chốt 2026-12-13 |
| 9 | CSS: **Pico.css (bản classless, chỉ CSS, không JS) tự lưu trong `web/css/vendor/`** + CSS riêng cho phần đặc thù. Ghim phiên bản, ghi nguồn + giấy phép, **không** nhúng CDN, đọc qua file trước khi đưa vào repo. Yêu cầu của người dùng: giao diện **có cá tính, không đơn điệu, không giống giao diện AI quen thuộc** | ✅ chốt 2026-12-14 (tải file ở việc 7.5.2, hỏi lại trước khi tải) |

Lý do của 3, 4, 8: `Design.md` §12.2.

## 11. Danh sách việc nhỏ (làm lần lượt từ trên xuống)

**Cách dùng:** mỗi lần chỉ làm **một** việc. Xong việc nào thì đổi `⬜` thành `✅` (kèm ngày). Mỗi việc có cột
**"Xong khi"**: chưa thấy đúng điều đó thì chưa sang việc sau. Một việc thường mất 10–40 phút.
Ký hiệu: ⬜ chưa làm · 🔶 AI đã làm, chờ người dùng duyệt · ✅ xong.
**Ai:** *Bạn* = người dùng tự làm · *AI* = AI làm, người dùng xem lại · *Cùng* = AI hướng dẫn, người dùng gõ / bấm.
Các nhóm 7.10 → 7.13 mới chia thô; sẽ chia nhỏ tiếp trước khi bắt đầu nhóm đó.
**Commit:** gom theo nhóm (cuối mỗi nhóm có việc "chốt nhóm"), chỉ khi người dùng bảo.

### Nhóm 7.1: Duyệt user flow và nội dung (chỉ đọc, chưa code)

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-14 | 7.1.1 | Đọc luồng A (khám phá) và luồng B (mua vé) ở §3 | Bạn | Ghi được góp ý, hoặc nói "ổn". *AI rà với backend, thêm A1, B1–B3; người dùng duyệt* |
| ✅ 2026-12-14 | 7.1.2 | Đọc luồng C (tài khoản), D (vé) và "luật chung mọi màn hình" ở §3 | Bạn | Như trên. *AI đã rà và sửa (2026-12-14), chờ người dùng duyệt* |
| ✅ 2026-12-14 | 7.1.3 | Đọc bảng cấu trúc nội dung §4: mỗi màn hình hiện gì, lấy từ API nào | Bạn | Như trên. *AI đã rà và sửa (2026-12-14), chờ người dùng duyệt* |
| ✅ 2026-12-14 | 7.1.4 | Chốt các API còn thiếu §5 (mục 1, 2, 5 bắt buộc; mục 3 tùy chọn) | Bạn | §10 điểm 2 thành ✅ |
| ✅ 2026-12-14 | 7.1.5 | AI sửa §3–§5 theo góp ý; bạn duyệt lần cuối | AI → Bạn | §10 điểm 1 thành ✅, §0 dòng 7.1 thành ✅ |

### Nhóm 7.2: Wireframe, mỗi màn hình một việc (AI vẽ thành artifact, bạn duyệt)

Bản vẽ đã duyệt: `docs/wireframes/` (xem §6). Canvas gốc (riêng tư): https://claude.ai/artifact/Nbo5ssMWReeesqdUESX5vV
Mỗi màn hình gồm: khung bằng ký tự, cây DOM, 5 trạng thái (đang tải · rỗng · lỗi · có dữ liệu · không có quyền),
bảng mã lỗi → câu hiển thị.

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-14 | 7.2.1 | Khung chung: thanh điều hướng, vùng thông báo nổi, cách hiển thị "đang tải" / "lỗi" dùng chung. Chốt phong cách (§10 điểm 7) | AI → Bạn | Bạn duyệt |
| ✅ 2026-12-14 | 7.2.2 | Trang chủ (danh sách sự kiện) | AI → Bạn | Bạn duyệt. Chốt: **không** hiện nhãn số vé trên trang chủ (chỉ ở trang chi tiết) |
| ✅ 2026-12-14 | 7.2.3 | Chi tiết sự kiện (bảng loại vé, ô số lượng, tổng tạm tính, nút Giữ chỗ) | AI → Bạn | Bạn duyệt. Chọn số lượng bằng nút − / +; số vé tự cập nhật mỗi 30 giây khi tab đang mở, ngừng khi tab ẩn, cập nhật ngay khi quay lại tab |
| ✅ 2026-12-14 | 7.2.4 | Đăng nhập, Đăng ký (gồm 429 "thử lại sau N giây") | AI → Bạn | Bạn duyệt |
| ✅ 2026-12-14 | 7.2.5 | Thanh toán: đồng hồ, 201 / 202 / 402, "hết giờ nhưng đang xác nhận" (§5) | AI → Bạn | Bạn duyệt |
| ✅ 2026-12-15 | 7.2.6 | Vé của tôi + Đơn của tôi | AI → Bạn | Bạn duyệt |
| ✅ 2026-12-15 | 7.2.7 | Tài khoản (đổi mật khẩu, đăng xuất mọi thiết bị, `SESSION_REVOKED`) | AI → Bạn | Bạn duyệt |
| ✅ 2026-12-15 | 7.2.9 | **Mockup có màu** trang chi tiết sự kiện: 2–3 hướng thị giác (font, màu, nhịp khoảng cách) trên nền Pico.css, tránh kiểu giao diện AI quen thuộc (nền gradient tím, thẻ bo tròn đổ bóng, emoji) | AI → Bạn | Bạn chọn một hướng; ghi biến màu/chữ vào §7 *Chọn hướng C "Áp phích" (người dùng giao AI chọn), xem §7 và `docs/wireframes/08-mockup-mau.html`* |
| ✅ 2026-12-15 | 7.2.8 | Chốt nhóm: ghi wireframe vào §6, bảng tổng mã lỗi → câu hiển thị | AI → Bạn | §0 dòng 7.2 thành ✅. **Từ đây mới được viết code FE** |

### Nhóm 7.3: API còn thiếu (backend, chỉ đọc, mỗi API một việc)

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-15 | 7.3.1 | `GET /api/orders`: đơn của người gọi, mới nhất trước, **phân trang bằng con trỏ**: `limit` (mặc định 20, tối đa 50), `before` = id đơn cuối đã thấy; `WHERE user_id = $1 AND id < $2 ORDER BY id DESC`; trả `next_cursor` | AI | Test: chỉ thấy đơn của mình (sửa con trỏ thành id người khác cũng không lộ gì), chưa đăng nhập → 401, có đơn mới chen vào giữa 2 lần lấy thì không lặp, không sót. `npm run check` đạt. *Không thêm index: đo trên 200.000 đơn, khách 2.000 đơn mất 0,4 ms với index sẵn có* |
| ✅ 2026-12-15 | 7.3.2 | Đơn trả kèm `event_id`, `event_name` (cả `GET /api/orders/:id` và danh sách) | AI | Test đạt; schema response có trường mới. *Tên là tên hiện tại của sự kiện, không chụp lại như giá* |
| ✅ 2026-12-15 | 7.3.3 | Đơn trả kèm `latest_payment` (§5 mục 5) | AI | Test: sau đối soát `failed`, đơn vẫn `held` nhưng `latest_payment.status = failed`. *`failure_code` là mã chữ thường (`card_declined`), khác mã lỗi 402 viết hoa (`CARD_DECLINED`): FE dùng chung một bảng câu chữ, đổi về một kiểu trước khi tra* |
| ✅ 2026-12-15 | 7.3.4 | `min_price` trong danh sách sự kiện (đã chọn ở 7.1.4) | AI | Test đạt. *Tính mọi loại vé có giá, kể cả loại đã hết (người dùng chọn 2026-12-15)* |
| ⏭️ dời | 7.3.5 | Bạn tự gọi thử các API mới bằng `curl` theo hướng dẫn | Cùng | Bạn thấy đúng JSON như wireframe cần *Dời: thử trên giao diện thật ở 7.8 và 7.9* |
| ✅ 2026-12-15 | 7.3.6 | Chốt nhóm: README, playbook | AI | `npm run check` "✔ Tất cả đạt." |

### Nhóm 7.4: Nginx đứng trước (hạ tầng)

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-15 | 7.4.1 | Tạo `web/index.html` chỉ có chữ "Hello" | Bạn | File tồn tại *AI tạo* |
| ✅ 2026-12-15 | 7.4.2 | Thêm service `nginx` vào `docker-compose.yml` (image ghim phiên bản, chỉ nghe `127.0.0.1:8088`), chỉ phục vụ `web/` | AI → Cùng chạy | Mở `http://localhost:8088` thấy "Hello" *Đổi cổng 8080 → 8088 (`WEB_PORT`): 8080 hay bị chương trình khác chiếm, vd Burp Suite* |
| ✅ 2026-12-15 | 7.4.3 | Nối `/api/` từ Nginx vào Fastify (bẫy mạng Docker: `127.0.0.1` trong container không phải máy mình). Thử, rồi trình bày cách nối để bạn chọn. **Không** mở API ra `0.0.0.0` | AI → Bạn chọn | Gọi `http://localhost:8088/api/events` nhận được **phản hồi của Fastify** (dự kiến là 400 `INVALID_HOST`: đúng, đó là bẫy ở việc sau) *Nối qua `host.docker.internal:3000`; API vẫn chỉ nghe `127.0.0.1`* |
| ✅ 2026-12-15 | 7.4.4 | Bẫy Host/Origin: thêm `localhost:8088` vào `ALLOWED_HOSTS` / `ALLOWED_ORIGINS` (`.env.example`, README) | AI | `/api/events` qua 8088 trả 200; POST từ Origin lạ vẫn 403 (test) *Thành mặc định trong `config.ts`, không cần sửa `.env`* |
| ✅ 2026-12-15 | 7.4.5 | Bẫy IP thật: Fastify chỉ tin header IP khi request đến từ Nginx; Nginx **ghi đè** `X-Forwarded-For` | AI | Test: client tự gửi `X-Forwarded-For` giả → bị bỏ qua; chống dò mật khẩu đếm đúng IP *`TRUSTED_PROXIES` (mặc định `127.0.0.1`), test `trusted-proxy.test.ts`. Giới hạn trên Docker Desktop: Nginx thấy mọi khách là IP cổng mạng Docker (`172.x.0.1`), không sao vì chỉ máy mình vào được; khi deploy phải kiểm tra lại Nginx thấy IP thật* |
| ✅ 2026-12-15 | 7.4.6 | Kiểm tra bằng tay qua DevTools (tab Network): request đi qua 8088, đăng nhập được, cookie có `HttpOnly` | Cùng | Bạn tự thấy cả 3 điều *Người dùng đã mở trang và API qua 8088; phần cookie dời sang 7.7 (khi có form đăng nhập)* |
| ✅ 2026-12-15 | 7.4.7 | Chốt nhóm: README (lệnh bật Nginx), playbook | AI | `npm run check` đạt |

### Nhóm 7.5: Lớp nền frontend (mỗi file một việc)

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-16 | 7.5.0 | Hỏi §10 điểm 5 (ai viết DOM) | Bạn | §10 điểm 5 thành ✅ *Tạm theo đề xuất A: AI viết 1–2 màn hình đầu, người dùng đọc. Hỏi lại trước 7.7* |
| ✅ 2026-12-16 | 7.5.1 | Cấu hình `@ts-check` cho `web/` + đưa vào `npm run check`, kèm bước **quét `innerHTML`/`eval`…** trong `web/` | AI | Cố tình viết sai kiểu → check đỏ; cố tình thêm `innerHTML` → check đỏ *`api/tsconfig.web.json` với `checkJs` áp cho mọi file (không cần `// @ts-check` từng file); quét ở `api/test/frontend-safety.test.ts`* |
| ✅ 2026-12-16 | 7.5.2 | `index.html` + `css/style.css` (biến màu, chữ, khoảng cách) | theo §10.5 | Trang trắng có khung, F5 không lỗi Console *Pico 2.1.1 (MIT) + Be Vietnam Pro 5.3.1 của Fontsource (OFL), đã đối chiếu sha512 với npm* |
| ✅ 2026-12-16 | 7.5.3 | `js/dom.js`: hàm tạo thẻ an toàn (chỉ `textContent`) | theo §10.5 | Thử đưa chuỗi `<img src=x onerror=alert(1)>` vào → hiện ra **chữ**, không chạy *Chặn cả `href="javascript:"` và thuộc tính `on...` dạng chuỗi* |
| ✅ 2026-12-16 | 7.5.4 | `js/format.js`: tiền VND, ngày giờ Việt Nam | theo §10.5 | `1500000` → "1.500.000 ₫"; giờ đúng múi Việt Nam |
| ✅ 2026-12-16 | 7.5.5 | `js/api.js`: nơi duy nhất gọi `fetch`; lỗi chung 401 / 429 / 503; gắn `Idempotency-Key` | theo §10.5 | Gọi `/api/events` in ra Console; tắt API → nhận lỗi gọn, không văng *502 của Nginx và mất mạng thành cùng một lỗi `NETWORK_ERROR`* |
| ✅ 2026-12-16 | 7.5.6 | `js/router.js`: `#/...` → hàm vẽ màn hình; đường lạ → trang 404 | theo §10.5 | Gõ `#/abc` thấy trang 404 *Tham số `:id` chỉ nhận số nguyên dương* |
| ✅ 2026-12-16 | 7.5.7 | `js/state.js`: ai đang đăng nhập (gọi `/api/auth/me`) | theo §10.5 | Console in ra user hoặc "chưa đăng nhập" *Mất mạng thì hỏi lại ở lần đổi trang sau* |
| ✅ 2026-12-16 | 7.5.8 | Thanh điều hướng (header) | theo §10.5 | Hiện đúng "Đăng nhập" hoặc email |
| ✅ 2026-12-16 | 7.5.9 | Chốt nhóm | AI | `npm run check` đạt |

### Nhóm 7.6: Màn hình đầu tiên chạy xuyên suốt

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-16 | 7.6.1 | Trang chủ: gọi API, vẽ thẻ sự kiện | theo §10.5 | Thấy đúng các sự kiện trong DB |
| ✅ 2026-12-16 | 7.6.2 | Trang chủ: 4 trạng thái còn lại (đang tải, rỗng, lỗi) | Cùng | Tắt API → thấy thông báo lỗi; mạng chậm (DevTools) → thấy "đang tải" *AI làm và thử cả các trạng thái bằng Edge chạy ẩn (người dùng giao)* |
| ✅ 2026-12-16 | 7.6.3 | Chi tiết sự kiện: thông tin + bảng loại vé; id lạ → 404 | theo §10.5 | `#/events/999999` thấy "Không tìm thấy sự kiện" |
| ✅ 2026-12-16 | 7.6.4 | Ô chọn số lượng + tổng tạm tính (chưa giữ chỗ) | theo §10.5 | Tổng đổi khi đổi số lượng; không quá 10 *Kèm tự cập nhật số vé mỗi 30 giây. Nút "Giữ chỗ" để việc 7.8.1: chưa có gì để nó làm* |
| ✅ 2026-12-16 | 7.6.5 | Kiểm tra bằng tay theo danh sách + chốt nhóm | Cùng | Đủ mục; `npm run check` đạt *AI đi hết danh sách bằng Edge chạy ẩn trên hệ thống thật (Nginx, API, DB), gồm tắt API, bàn phím, bề rộng 320–1100px* |

### Nhóm 7.7: Đăng nhập, đăng ký

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-16 | 7.7.1 | Form đăng nhập; sai → "Sai email hoặc mật khẩu" | theo §10.5 | Đăng nhập được, header đổi sang email *Cookie: `HttpOnly`, `Secure`, `SameSite=Lax`, JS không đọc được (bù phần dời từ 7.4.6)* |
| ✅ 2026-12-16 | 7.7.2 | 429 → "Thử lại sau N giây" (đọc `Retry-After`) | theo §10.5 | Sai nhiều lần thấy đếm giây |
| ✅ 2026-12-16 | 7.7.3 | Form đăng ký; 201 → tự đăng nhập; 409, 400 hiện dưới ô nhập | theo §10.5 | Đăng ký xong vào luôn |
| ✅ 2026-12-16 | 7.7.4 | "Quay lại trang đang dở" chỉ nhận đường `#/...` (chống open redirect) | theo §10.5 | Thử `next=https://example.com` → bị bỏ qua, về trang chủ |
| ✅ 2026-12-16 | 7.7.5 | Đăng xuất; mọi 401 → về Đăng nhập | theo §10.5 | Đăng xuất ở tab khác → tab này về Đăng nhập khi bấm gì đó *Nút nằm ở `#/account` (mới có khối Thông tin và Đăng xuất khỏi máy này; phần còn lại ở 7.9.3, 7.9.4). Trang cần đăng nhập đặt `needsLogin: true` trong `main.js`, router tự chuyển khi gặp 401* |

### Nhóm 7.8: Giữ chỗ và thanh toán

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-16 | 7.8.1 | Nút Giữ chỗ: sinh `Idempotency-Key` lúc bấm, khóa nút khi đang gửi | theo §10.5 | Bấm nhanh 2 lần → chỉ 1 đơn trong DB *`js/idempotent.js` (dùng lại cho thanh toán). Thử làm mất trả lời liên tục: server nhận 8 lần gửi, DB 1 đơn* |
| ✅ 2026-12-16 | 7.8.2 | Các lỗi 409 (`SOLD_OUT`, `TOO_MANY_ACTIVE_HOLDS`, `EVENT_ALREADY_STARTED`) | theo §10.5 | Mỗi lỗi hiện đúng câu |
| ✅ 2026-12-16 | 7.8.3 | Trang thanh toán: tên sự kiện, dòng vé, tổng | theo §10.5 | Tải lại trang vẫn đủ thông tin *Chưa có đồng hồ (7.8.4) và nút Thanh toán (7.8.5)* |
| ✅ 2026-12-16 | 7.8.4 | Đồng hồ đếm ngược theo `expires_at` **của server** | theo §10.5 | Chỉnh giờ máy tính sai → đồng hồ vẫn đúng *`js/clock.js`: lệch lấy từ header `Date`. Thử máy nhanh và chậm 5 phút: vẫn khớp DB* |
| ✅ 2026-12-16 | 7.8.5 | Thanh toán 201 → vé; 402 → "thử thẻ khác" (mã mới) | theo §10.5 | Thẻ bị từ chối rồi thẻ đúng → thành công |
| ✅ 2026-12-16 | 7.8.6 | 202 → "Đang xác nhận…" + polling `latest_payment` | Cùng | Tắt cổng giả → 202; bật lại + worker → tự chuyển thành công hoặc thất bại *Thử tắt cổng giả rồi bật lại cùng worker: tự về thất bại hoặc thành công, không cần F5* |
| ✅ 2026-12-16 | 7.8.7 | Hết giờ: `expired` → "Hết hạn"; còn `processing` → "đang xác nhận" (§5) | Cùng | Thử cả 2 tình huống *Kèm ca 2 tab: tab kia đang trả thì không nói "chưa bị trừ tiền"* |
| 🔶 2026-12-17 | 7.8.8 | Kiểm tra bằng tay + chốt nhóm | Cùng | Đủ mục; `npm run check` đạt *AI đi hết danh sách bằng Edge chạy ẩn trên hệ thống thật (Nginx, API, cổng giả, worker, DB), gồm chờ hết 10 phút thật, tắt API và cổng giữa chừng, hai tab, bàn phím, bề rộng 320–1100px. Các lỗi hiếm (`EVENT_ALREADY_STARTED`, `ORDER_NOT_PAYABLE`, 503…) thử bằng câu trả lời giả trong trình duyệt* |

### Nhóm 7.9: Vé của tôi và Tài khoản

| | Mã | Việc | Ai | Xong khi |
| --- | --- | --- | --- | --- |
| ✅ 2026-12-17 | 7.9.1 | Vé của tôi, nhóm theo sự kiện | theo §10.5 | Thấy vé vừa mua *Mã che sẵn; khi còn che thì mã đầy đủ không có trong DOM* |
| ✅ 2026-12-17 | 7.9.2 | Đơn của tôi (đơn đang giữ → link sang thanh toán) | theo §10.5 | Đóng tab rồi vẫn tìm lại được đơn *Thử với 48 đơn: phân trang không trùng, không sót* |
| ✅ 2026-12-17 | 7.9.3 | Đổi mật khẩu | theo §10.5 | Tab khác (phiên cũ) → "Bạn đã bị đăng xuất do thay đổi bảo mật" *Thử bằng hai phiên: đổi ở máy này thì máy kia nhận `SESSION_REVOKED`, và ngược lại* |
| ✅ 2026-12-17 | 7.9.4 | Đăng xuất mọi thiết bị + chốt nhóm | theo §10.5 | Như trên; `npm run check` đạt *Kèm 503: nói rõ "CHƯA được đăng xuất"* |

### Nhóm 7.10 → 7.13 (chia thô, sẽ chia nhỏ trước khi làm)

| | Mã | Việc |
| --- | --- | --- |
| ⬜ | 9.x | (Ghi nhận, phase 9) `GET /api/tickets` chưa giới hạn số dòng: thêm phân trang con trỏ khi hardening |
| ⬜ | 7.10 | Lab XSS trên nhánh `lab/xss` (không merge): tự cài `innerHTML` → tấn công qua tên sự kiện, email, `#...` → thấy cookie `HttpOnly` vẫn không đọc được → vá |
| ⬜ | 7.11 | Header bảo mật (CSP, chống iframe, `nosniff`, `Referrer-Policy`) + trang "kẻ xấu" ở cổng khác thử CSRF, clickjacking |
| ⬜ | 7.12 | Gửi email: Mailpit + worker đọc `email_outbox`. Thêm thư **kết quả thanh toán**: ghi vào `email_outbox` trong cùng transaction với `recordGatewayResult` (chỗ duy nhất API và worker đối soát ghi kết quả), cần migration mới mở rộng `kind`. Nội dung thư có tên sự kiện: phải escape (XSS trong email). Kèm **giới hạn 30 phút** cho đơn có thanh toán chưa rõ kết quả (`Design.md` §12, 2026-12-17): hủy đơn, trả vé, gửi thư báo; sửa luôn bất biến 2 trong `AGENTS.md`, câu chữ bộ mặt ⑥ của trang thanh toán và wireframe 05, và câu "chưa bị trừ tiền" của đơn hết hạn (trang thanh toán, Đơn của tôi): đơn bị hủy theo luật này thì có thể ĐÃ bị trừ |
| ⬜ | 7.13 | Vé + QR có chữ ký. Kèm **cấp lại mã vé** (người dùng đồng ý 2026-12-17): nhập lại mật khẩu, mã cũ mất hiệu lực ngay. Đăng xuất mọi thiết bị chỉ chặn xem từ lúc đó, không cứu được mã đã bị chụp lại |
