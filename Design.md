# Thiết kế hệ thống Web bán vé

Nov 26, 2026 · @Ben EDOS

> Bản đặc tả full-chain cho web bán vé sự kiện. Bản học dùng **vé tự do (theo số lượng)** và **giả lập thanh toán**, để tập trung vào phần lõi: giao dịch nhất quán khi nhiều người mua cùng lúc.

> **Vai trò của file này:** đặc tả **lõi**, theo từ ngày tạo dự án; kiến trúc xây quanh nó.
> Đến phase nào thấy một điểm không ổn thì được điều chỉnh **đúng phần đó** (không refactor lại toàn bộ),
> và phải ghi vào **§12 Nhật ký điều chỉnh**. Phần có ở đây mà code chưa có là việc của phase sau.

## 1. Tổng quan & mục tiêu

Web bán vé sự kiện: người dùng xem sự kiện, chọn loại vé, giữ chỗ, thanh toán và nhận vé (mã/QR). Bản này làm **vé tự do theo số lượng** (còn/hết theo số lượng, chưa chọn ghế) và **giả lập thanh toán**.

Mục tiêu học tập: đây là một hệ **giao dịch** thật sự. Điểm khó và đáng giá nhất là **giữ dữ liệu luôn nhất quán khi nhiều người mua cùng lúc**: không bán quá số vé, không trừ tiền mà không xuất vé, không nhân đôi vé. Đây là bộ kỹ năng backend cốt lõi: transaction, khóa, idempotency và xử lý nền.

## 2. Phạm vi

**Trong phạm vi v1:**

- Xem danh sách sự kiện và loại vé còn lại
- Giữ chỗ tạm (hold) có hẹn giờ hết hạn
- Thanh toán giả lập (thành công/thất bại)
- Xuất vé + mã vé/QR, gửi email xác nhận
- Worker nhả vé khi hết giờ giữ chỗ
- Đăng nhập người dùng

**Để dành cho sau:**

- Chọn ghế (sơ đồ ghế)
- Cổng thanh toán thật + webhook + hoàn tiền
- Mã giảm giá, nhiều hạng vé phức tạp
- Trang quản trị cho ban tổ chức
- Check-in tại cửa bằng QR

**Cố tình bỏ:**

- Bán lại / chuyển nhượng vé
- Nhiều đơn vị tổ chức (multi-tenant)

## 3. Kiến trúc tổng thể

```
          Người dùng · SPA
                | HTTPS
                v
          Nginx (reverse proxy)
                |
                v
          API server --------> Thanh toán (giả lập)
             |                   (xác nhận trả tiền)
     +-------+--------+
     v       v        v
  Redis   Postgres  Hàng đợi
 (đếm vé) (chuẩn)      |
                        v
                   Worker nền
              (nhả vé hết hạn,
               ghi vé, gửi mail)
```

Đường đọc (xem vé còn lại) ưu tiên Redis; đường ghi (giữ chỗ, trừ vé) đi vào Postgres trong một transaction. Worker nền lo các việc chạy sau: nhả vé khi hết giờ giữ, gửi email xác nhận.

## 4. Thành phần hệ thống

| Thành phần | Vai trò |
| --- | --- |
| **Nginx** | Reverse proxy, HTTPS, phục vụ SPA, chuyển tiếp API |
| **API server** | Logic chính: auth, giữ chỗ, xác nhận thanh toán, xuất vé |
| **PostgreSQL** | Nguồn dữ liệu chuẩn; nơi diễn ra transaction giữ/trừ vé |
| **Redis** | Đếm vé còn lại tốc độ cao, khóa giữ chỗ, rate limit |
| **Hàng đợi** | Gửi email, các việc nền sau khi xuất vé |
| **Worker nền** | Nhả vé khi hold hết hạn; gửi email; dọn đơn rác |
| **Payment (giả lập)** | Trả về thành công/thất bại; sau thay bằng cổng thật |
| **SPA (frontend)** | Xem sự kiện, chọn vé, thanh toán, xem vé của mình |

## 5. Mô hình dữ liệu

```sql
events(
  id, name, starts_at, venue, status
)

ticket_types(
  id, event_id, name, price,
  total_qty, sold_qty          -- sold_qty <= total_qty luôn phải đúng
)

orders(
  id, user_id, status,         -- held | pending | paid | expired | cancelled
  total, created_at, expires_at
)

order_items(
  id, order_id, ticket_type_id, qty, unit_price
)

tickets(
  id, order_id, ticket_type_id, code, status  -- issued | checked_in
)
```

Bất biến quan trọng nhất: với mọi `ticket_type`, `sold_qty` (gồm cả vé đang giữ) không bao giờ được vượt `total_qty`. Mọi logic giao dịch xoay quanh việc bảo vệ bất biến này.

## 6. Vòng đời đơn hàng

```
   [Tạo đơn + giữ chỗ]
           |
           v
   +-----------------+   hết giờ (worker)   +-----------+
   |  HELD / PENDING | --------------------> |  EXPIRED  |  -> nhả vé về kho
   | (giữ, chờ trả) |                       +-----------+
   +--------+--------+
  thanh toán OK |
           v
   +-----------------+
   |      PAID       |  -> xuất vé + gửi mã/QR
   +-----------------+
```

Đơn mới tạo ở trạng thái giữ chỗ, có đồng hồ đếm ngược (expires\_at). Trả tiền kịp giờ thì chuyển sang PAID và vé được xuất. Quá giờ không trả thì worker nền chuyển sang EXPIRED và trả số vé về kho để người khác mua được. Đây chính là cơ chế giữ chỗ tạm, chống việc vé bị khóa vĩnh viễn khi ai đó bỏ ngang.

## 7. Chống bán quá vé (overselling)

Đây là phần lõi, quyết định hệ thống đúng hay sai.

**Tình huống:** còn 1 vé, hai người bấm mua cùng lúc. Nếu code ngây thơ (đọc thấy còn 1 rồi cho cả hai mua), bạn bán 2 vé cho 1 chỗ.

**Cách 1 — khóa dòng trong Postgres (dễ hiểu, nên dùng khi học):**

```sql
BEGIN;
-- trừ vé chỉ khi còn đủ; 0 dòng bị ảnh hưởng = hết vé -> ROLLBACK
UPDATE ticket_types
SET sold_qty = sold_qty + :qty
WHERE id = :ttid AND sold_qty + :qty <= total_qty;

-- tạo order trạng thái held + order_items
INSERT INTO orders (...) VALUES (...);
COMMIT;
```

Điều kiện `sold_qty + :qty <= total_qty` là chìa khóa: hai người cùng chạy thì Postgres xếp hàng, người sau thấy hết vé và bị từ chối.

**Cách 2 — bộ đếm nguyên tử trong Redis (nhanh hơn, cho lưu lượng lớn):**

Dùng `DECRBY` trừ số vé còn lại; nếu kết quả âm thì hoàn lại và báo hết. Nhanh vì không đụng DB, nhưng phức tạp hơn vì phải đồng bộ Redis với Postgres.

**Hai nguyên tắc kèm theo:**

- **Giữ chỗ (hold):** vé bị khóa khi bấm mua, có `expires_at`; quá giờ không trả tiền thì worker nhả ra.
- **Idempotency:** mỗi yêu cầu mua/thanh toán mang một mã duy nhất để bấm lại hay mạng lag không tạo đơn hoặc trừ tiền hai lần.

## 8. API endpoints

| Method | Đường dẫn | Mô tả | Auth |
| --- | --- | --- | --- |
| GET | `/api/events` | Danh sách sự kiện | Không |
| GET | `/api/events/:id` | Chi tiết + loại vé còn lại | Không |
| POST | `/api/orders` | Giữ chỗ, tạo đơn (held) | Có |
| POST | `/api/orders/:id/pay` | Thanh toán (giả lập) | Có |
| GET | `/api/orders` | Đơn của mình, phân trang bằng con trỏ (phase 7) | Có |
| GET | `/api/orders/:id` | Trạng thái đơn | Có |
| GET | `/api/tickets` | Vé đã mua của mình | Có |

Lưu ý: client chỉ gửi `ticket_type_id` và `qty`; **giá lấy từ server**, không bao giờ tin giá client gửi lên.

## 9. Bảo mật

- **Không tin giá từ client:** giá vé lấy từ DB theo `ticket_type_id`, không nhận số tiền client gửi.
- **Idempotency thanh toán:** dùng idempotency key để không trừ tiền hoặc xuất vé hai lần.
- **Chống bot gom vé:** rate limit theo user và IP; giới hạn số vé mỗi đơn; có thể thêm captcha khi bất thường.
- **Xác thực & phân quyền:** chỉ chủ đơn xem được vé của mình; mã vé khó đoán.
- **Chống giả vé:** mã QR có chữ ký hoặc tra cứu server, không chỉ là một con số.
- **Hạ tầng:** SSH key, firewall, Redis chỉ nghe nội bộ, không commit bí mật.

## 10. Lộ trình triển khai

Làm từ dưới lên, mỗi phase thêm một mắt xích.

1. **Danh mục** — tạo events, ticket\_types; API xem danh sách + vé còn lại.
2. **Giữ chỗ an toàn** — tạo order held bằng transaction + khóa dòng (phần quan trọng nhất).
3. **Thanh toán giả lập** — chuyển held → paid, xuất vé; idempotency.
4. **Worker hết hạn** — nhả vé khi hold quá giờ; trả `sold_qty` về.
5. **Auth** — đăng nhập, gắn đơn với người dùng.
6. **Redis** — cache vé còn lại; (tùy chọn) chuyển đếm vé sang Redis.
7. **Frontend SPA** — xem sự kiện, mua, xem vé.
8. **Deploy** — VPS, Nginx, HTTPS, chạy nền.
9. **Hardening** — rate limit, chống bot, firewall.
10. **(Mở rộng)** — cổng thanh toán thật, chọn ghế, trang quản trị.

> **Điều chỉnh thứ tự (2026-12-11, người dùng chọn):** làm **Phase 7 (Frontend) trước Phase 6 (Redis)**.
> Nội dung các phase giữ nguyên. Kế hoạch và thứ tự bước của Phase 7: `docs/FRONTEND_PLAN.md`. Lý do: §12.2.

> **Bổ sung cho các phase còn lại (2026-12-17, người dùng đồng ý).** Thứ tự: 7 → 6 → 8 → 9 → 10. Lý do: §12.2.
> - **Phase 6 bắt đầu bằng đo tải** (giả lập nhiều người mua cùng lúc trên DB test). Có số đo chỉ ra chỗ chậm rồi mới thêm Redis, và đo lại sau khi thêm.
> - **Trước khi mở công khai ở phase 8**, làm trước phần tối thiểu của phase 9: giới hạn số request ở Nginx và tường lửa. Phần còn lại (chống bot...) vẫn ở phase 9.
> - **Phase 8 có thêm CI/CD:** mỗi lần push, GitHub tự chạy kiểm tra kiểu, test, `npm audit`, quét bí mật; đạt hết mới được deploy.

## 11. Đánh đổi & câu hỏi cần quyết

Những điểm cần bạn quyết trước khi mình phác code:

- **Giữ chỗ bằng gì:** khóa dòng Postgres (đơn giản, dễ đúng — nên cho bản học) hay bộ đếm Redis (nhanh, phức tạp hơn)?
- **Thời gian giữ chỗ:** 5 hay 10 phút?
- **Thanh toán:** giả lập (tập trung phần lõi) hay cắm cổng thật luôn (phức tạp hơn nhiều)?
- **Loại vé:** vé tự do theo số lượng hay có chọn ghế (khó hơn hẳn)?
- **Ngôn ngữ backend:** Node.js hay Go?

Mặc định mình đề xuất: **khóa dòng Postgres + giữ 10 phút + thanh toán giả lập + vé tự do + Node.js** — nhẹ nhất để đi xuyên phần giao dịch. Bạn thấy hợp thì mình bắt đầu phase 1.

## 12. Quyết định đã chốt & nhật ký điều chỉnh

### 12.1 Trả lời các câu hỏi ở §11

| Câu hỏi | Đã chốt |
| --- | --- |
| Giữ chỗ bằng gì | Khóa dòng Postgres (`UPDATE ... WHERE sold_qty + qty <= total_qty` trong transaction) |
| Thời gian giữ chỗ | 10 phút |
| Thanh toán | Giả lập |
| Loại vé | Vé tự do theo số lượng |
| Ngôn ngữ backend | Node.js 24 + TypeScript, Fastify, SQL viết tay (không ORM) |

### 12.2 Nhật ký điều chỉnh / bổ sung so với đặc tả

Quy tắc: mỗi dòng ghi phase, điều chỉnh gì, vì sao. Chỉ sửa phần liên quan, không refactor lại toàn bộ.

| Phase | Điều chỉnh / bổ sung | Vì sao |
| --- | --- | --- |
| 1 | API kết nối DB bằng user `app` quyền tối thiểu (chỉ `SELECT/INSERT/UPDATE`); user admin chỉ dùng cho migrate/seed | Bổ sung §9: lỗi ở API (vd SQL injection) không xóa được dữ liệu hay bảng |
| 1 | Thêm `GET /health` (tiến trình sống) và `GET /ready` (DB trả lời được) | Giám sát khi deploy; DB sập không làm API bị khởi động lại liên tục |
| 2 | Chống tạo đơn trùng bằng cột `idempotency_key` + `request_hash` ngay trong `orders`, `UNIQUE (user_id, idempotency_key)` | Đủ cho tạo đơn, không cần bảng riêng. **Phase 3 xem lại** cho thanh toán |
| 2 | Mỗi người tối đa N đơn đang giữ chỗ (`MAX_ACTIVE_HOLDS_PER_USER`, mặc định 2), mỗi đơn tối đa 10 vé | Bổ sung §9 "chống bot gom vé": không có giới hạn này thì một người mở nhiều đơn giữ hết vé |
| 2 | Chặn request ghi từ trang lạ (CSRF), chặn Host lạ (DNS rebinding), chỉ nhận body JSON | Bổ sung §9 |
| 2 | Xác thực tạm bằng header `X-User-Id` (tắt trên production) cho tới phase 5 | Phase 2–4 cần biết "ai" mà chưa có đăng nhập |
| 2 | Chưa có trạng thái `pending` (§5, §6) | Chưa có thanh toán nên chưa cần. **Phase 3 quyết**: thêm `pending`, hay giữ `held → paid` một bước vì thanh toán giả lập chạy đồng bộ |
| 2 | Mọi response có header `X-Request-Id` (UUID do server sinh, **không** nhận từ client); body lỗi thêm `request_id`: `{ error: { code, message, request_id } }` | Bổ sung §8, §9: khách báo lỗi kèm mã -> tra đúng dòng log. Không nhận id từ client để chống làm bẩn log. Phase 8: nhận id từ Nginx (nguồn tin cậy) |
| 2 | Mọi route khai báo schema cho response (DTO ra), ghép từ các schema dùng chung ở `api/src/schemas/common.ts` | Bổ sung §9: chỉ các trường khai báo mới ra tới client, lỡ SELECT thừa cột cũng không lộ. Kiểu TypeScript vẫn viết tay; **xem lại từ phase 5** việc dùng TypeBox (viết schema một lần, tự suy ra kiểu) khi số endpoint tăng |
| 2 | Không bán vé khi sự kiện đã bắt đầu (`starts_at <= now()`): `409 EVENT_ALREADY_STARTED`; danh sách sự kiện ẩn sự kiện đã qua, xem chi tiết vẫn được | Bổ sung luật nghiệp vụ §7 còn thiếu: trước đây sự kiện đã qua mà vẫn `on_sale` thì vẫn giữ chỗ được. Ngừng bán đúng giờ bắt đầu; muốn đóng sớm hơn thì sau này thêm `sales_end_at` |
| 3 | Không thêm `pending` vào `orders`: đơn đi thẳng `held → paid`. Trạng thái "đang xử lý" nằm ở bảng **`payments`** mới (`processing → succeeded / failed`), mỗi lần thử thanh toán một dòng | Thanh toán giả lập không có webhook nên không cần `pending` ở đơn. Bảng `payments` (chưa có trong §5) ghi lịch sử mọi lần thử, cần cho đối soát và hoàn tiền |
| 3 | Luồng thanh toán 3 bước: tạo payment `processing` (commit) → gọi cổng **ngoài transaction** → ghi kết quả + `paid` + xuất vé trong một transaction | Giống hệ thống thật: không giữ khóa DB trong lúc chờ mạng. Server sập giữa chừng thì payment kẹt `processing`, gửi lại cùng mã là tự chữa; phase 4 thêm worker đối soát |
| 3 | `POST /api/orders/:id/pay` cần `Idempotency-Key`; DB đảm bảo mỗi đơn tối đa **một** payment `processing`/`succeeded` (`uq_payments_order_active`) | Chống trừ tiền 2 lần ở cả 2 tầng: cổng (theo khóa) và DB (theo đơn) |
| 3 | Mã trả về: 201 trả xong, 200 gửi lại, **202** chưa biết kết quả (hỏi lại bằng cùng mã), **402** thẻ bị từ chối (đơn vẫn giữ chỗ), 409 đã trả / hết hạn / đang có thanh toán khác | Phân biệt "thất bại" với "không biết kết quả": timeout không bao giờ được báo là thất bại |
| 3 | Cổng thanh toán là **adapter** sau interface `PaymentGateway` (`api/src/payments/`), chọn bằng `PAYMENT_PROVIDER`; cổng giả nhận **token** kiểu Stripe (`pm_card_visa`, `pm_card_declined`...), server không bao giờ nhận số thẻ | Đổi sang cổng thật chỉ cần viết adapter mới. Không chạm dữ liệu thẻ thì không phải gánh PCI DSS |
| 3 | Bảng `tickets`: mã vé 128 bit ngẫu nhiên dạng base64url (22 ký tự), `UNIQUE`; khóa ngoại kép `(order_id, ticket_type_id)` → `order_items`. Thêm `GET /api/tickets` | Mã không đoán được, tra nhanh khi soát vé; DB chặn việc sinh vé cho loại vé không có trong đơn |
| 3 | Đơn đã **bắt đầu** thanh toán trước hạn thì vẫn hoàn tất dù kết quả về sau `expires_at` | Tiền đã trừ thì phải giao vé. Worker phase 4 không được nhả vé của đơn đang có payment `processing` |
| 4 | Worker nền là **tiến trình riêng** (`npm run worker`), 2 vòng lặp: nhả vé đơn quá hạn (`FOR UPDATE SKIP LOCKED`, bỏ qua đơn đang có payment `processing`) và đối soát payment kẹt `processing` | Đúng §3–§4 (worker là thành phần riêng). API sập vẫn nhả vé được; cổng thanh toán chậm không làm chậm việc trả vé về kho |
| 4 | Cổng thanh toán giả chạy thành **tiến trình HTTP riêng** (`npm run fake-gateway`); API và worker gọi qua adapter `HttpGateway` | Sổ của cổng giả nằm trong bộ nhớ: nếu mỗi tiến trình tự tạo một cổng giả, worker hỏi lại sẽ thấy sổ trống ("chưa từng nhận") dù API đã trừ tiền -> ghi sai `failed`. Cổng thật cũng là hệ thống bên ngoài gọi qua mạng, nên cách này giống thật hơn |
| 4 | `PaymentGateway` thêm `retrieve(key)` (hỏi lại, chỉ đọc) và `cancel(key)` (đóng cửa: chưa trừ tiền thì hủy, mọi lần trừ sau bằng khóa đó bị từ chối). Worker gặp "chưa từng nhận" thì **gọi `cancel`**, không ghi `failed` ngay | "Chưa từng nhận" chỉ đúng lúc hỏi: khách có thể đang bấm lại cùng mã. `cancel` làm "kiểm tra + chốt" nguyên tử ở phía cổng nên chỉ một bên thắng. Cổng thật tương ứng: Stripe hủy PaymentIntent; VNPay hết hạn link thanh toán (`vnp_ExpireDate`) rồi truy vấn |
| 4 | Bảng `payments` thêm `check_attempts`, `next_check_at` (migration 005). Worker nhận việc bằng một câu `UPDATE` (dời lịch, tự COMMIT) rồi mới gọi cổng; lịch hỏi lại giãn dần 30 giây → tối đa 1 giờ; hỏi 10 lần chưa ra thì báo động | Không giữ khóa DB trong lúc gọi mạng; worker chết giữa chừng thì tới lịch worker khác làm lại; không dội tải vào cổng đang sự cố |
| 4 | Chỉ đối soát payment cũ hơn `RECONCILE_GRACE_MS` (mặc định 2 phút, phải ≥ 3 × `PAYMENT_GATEWAY_TIMEOUT_MS`); adapter có timeout khi gọi cổng | Không "đóng cửa" một lần thanh toán đang diễn ra bình thường |
| 4 | **Hoàn tiền chưa làm tự động** (người dùng chọn): trường hợp cổng đã trừ tiền mà đơn không còn `held`, worker giữ payment `processing` và log `error` "CẦN HOÀN TIỀN" cho người xử lý. `refund()` và trạng thái `refunded` để phase 10 | Đúng §2 ("cổng thật + webhook + hoàn tiền" để dành cho sau). Luồng hiện tại gần như không tạo ra tình huống này (worker không nhả đơn đang thanh toán); cách hoàn tiền mỗi cổng thật một khác |
| 5 | Mọi kết nối của API và worker có `lock_timeout` 2s, `statement_timeout` 5s, `idle_in_transaction_session_timeout` 10s (đổi qua env, `lock < statement`). Quá hạn → `503 SERVER_BUSY` + `Retry-After` | Bổ sung §9: một request kẹt khóa giữ chặt 1/10 kết nối của pool; vài request như vậy là API đứng hình. Transaction bị hủy đã ROLLBACK sạch nên khách gửi lại cùng mã là an toàn |
| 5 | Đăng nhập dùng **session ID lưu trong Postgres** (không JWT); băm mật khẩu bằng **scrypt có sẵn của Node** (không cài thư viện), chuỗi hash tự ghi tham số (`$scrypt$ln=..,r=..,p=..$muối$băm`), tham số đọc từ env | Người dùng chọn: hệ một backend, cần thu hồi phiên ngay lập tức; không thêm phụ thuộc bên thứ ba vào phần nhạy cảm nhất; đổi tham số về sau không làm hỏng hash cũ |
| 5 | Bảng `users` (migration 006): `email` lưu dạng đã chuẩn hóa (bỏ khoảng trắng, viết thường) và **chỉ nhận email ASCII**; CHECK ở DB chặn email chưa chuẩn hóa và chặn ghi mật khẩu thật vào `password_hash` | Một email một tài khoản bất kể hoa/thường. Chỉ ASCII để `lower()` của JS và Postgres luôn cho cùng kết quả |
| 5 | Luật mật khẩu theo NIST SP 800-63B: **12–128 ký tự**, không bắt buộc chữ hoa/số/ký tự đặc biệt, cho phép dấu cách và tiếng Việt; chuẩn hóa Unicode NFKC trước khi băm và đếm độ dài | Người dùng chọn. Luật ký tự đặc biệt sinh ra mật khẩu dễ đoán; NFKC để cùng một chữ có dấu gõ bằng bộ gõ khác nhau vẫn là một mật khẩu |
| 5 | Bỏ hẳn header `X-User-Id`: đơn, thanh toán, vé lấy người dùng **chỉ** từ phiên đăng nhập. Thêm khóa ngoại `orders.user_id`, `payments.user_id` → `users(id)` (migration 008). Đổi mật khẩu (sắp làm) thu hồi **mọi** phiên, cấp phiên mới cho máy đang dùng | Đúng kế hoạch §10 "gắn đơn với người dùng". Người dùng chọn cách đổi mật khẩu giống Google: kẻ đã chiếm phiên bị đá ra ngay |
| 5 | Phiên: tối đa `SESSION_TTL_DAYS` (30) ngày, hết hạn sau `SESSION_IDLE_DAYS` (7) ngày không dùng; cho đăng nhập nhiều thiết bị; đọc/ghi cookie bằng plugin chính thức `@fastify/cookie` (ghim 11.1.5). Đăng ký **không** tự đăng nhập | Người dùng chọn. Giống Shopee/Tiki: không phải đăng nhập lại liên tục nhưng máy bỏ quên lâu tự đăng xuất. Dùng plugin của chính nhóm Fastify thay vì tự viết phần đọc cookie |
| 5 | Phiên gắn với **`session_version`** của tài khoản (migration 009): mỗi phiên lưu mã lúc tạo, mọi request so với `users.session_version`. Đổi mật khẩu / đăng xuất mọi thiết bị = tăng mã. Đăng nhập chỉ tạo phiên nếu `password_hash` vẫn là hash vừa kiểm tra (`INSERT … SELECT … WHERE password_hash = $hash`) | Người dùng yêu cầu phiên và mật khẩu phải **liên kết** với nhau. Chỉ "thu hồi từng phiên" thì phiên tạo chen ngang đúng lúc đổi mật khẩu lọt lưới. Cùng ý tưởng Django dùng (phiên lưu mã suy ra từ mật khẩu) |
| 5 | `POST /api/auth/password`: phải nhập mật khẩu hiện tại; sai → **403** `INVALID_CURRENT_PASSWORD` (không phải 401: khách vẫn đăng nhập); trùng cũ → 400 `PASSWORD_UNCHANGED`; 2 lần đổi cùng lúc → 409 `PASSWORD_CHANGED_CONCURRENTLY`. `POST /api/auth/logout-all` đăng xuất mọi thiết bị | Phiên có thể bị đánh cắp: không hỏi lại mật khẩu thì kẻ cầm phiên khóa chủ thật ra ngoài |
| 5 | Bảng **`email_outbox`** (transactional outbox, migration 009): đổi mật khẩu ghi thư `password_changed` trong CÙNG transaction; phase 7 mới gửi thật | Người dùng chọn có email báo "mật khẩu vừa đổi". Chưa có hệ thống gửi email; outbox bảo đảm không mất thư và không gửi nhầm khi ROLLBACK |
| 5 | Chống dò mật khẩu (bước 4): **làm chậm + khóa tạm theo cặp (tài khoản + IP)**, đếm thêm theo IP (nhiều tài khoản) và theo tài khoản (nhiều IP); **không khóa cứng** cả tài khoản. Đăng nhập và đổi mật khẩu dùng chung bộ đếm | Người dùng chọn theo đề xuất (OWASP, NIST SP 800-63B ưu tiên throttling): khóa cứng cho kẻ xấu khóa tài khoản người khác |
| 5 | Phiên bị vô hiệu do đổi mật khẩu / đăng xuất mọi thiết bị → `401 SESSION_REVOKED` với câu **chung** ("thay đổi bảo mật trên tài khoản"), khác `401 UNAUTHENTICATED` (chưa đăng nhập, hết hạn, tự đăng xuất) | Người dùng chọn báo lý do. Người cầm phiên vốn đã biết mình mất quyền (401), nên báo lý do không cho kẻ xấu thêm lợi thế; không nói đổi gì, lúc nào, ở máy nào |
| 5 | Chống dò mật khẩu cài bằng bảng `auth_attempts` trong **Postgres** (migration 010), không Redis; bị chặn → `429 TOO_MANY_ATTEMPTS` + `Retry-After` ngay (server không ngủ); kiểm tra **trước** khi băm; ghi sổ (`pending`) **trước** rồi mới đếm; đếm theo email (cả email không tồn tại). Ngưỡng đọc từ env `AUTH_THROTTLE_*` | Chưa có Redis, lượng request nhỏ, một chỗ lưu dễ test; chuyển sang Redis khi cần. Ghi trước đếm sau để 100 request bắn cùng lúc không cùng lọt. Bảng chứa email + IP và tăng mãi: dọn sau ~30 ngày bằng lệnh quản trị (phase 9) |
| 5 | **Giữ nguyên** giới hạn "tối đa N đơn đang giữ" bằng khóa theo user + đếm (cách A), **không** chuyển sang cột đếm `users.active_holds` (cách B). Đóng phase 5 (2026-12-10) | Người dùng đồng ý. Cách A đã đúng và đủ nhanh; cách B tạo con số thứ hai phải giữ khớp ở mọi chỗ đơn rời `held` (thanh toán, worker, đối soát), và đơn hết hạn chỉ được trừ khi worker chạy (luật nghiệp vụ phụ thuộc worker). Chỉ lưu sẵn số tính được khi đã đo là chậm |
| 5 | Đăng ký email đã có → `409 EMAIL_TAKEN` (chấp nhận lộ "email này đã có tài khoản") | Người dùng chọn: chưa gửi được email (phase 7) nên chưa làm được kiểu "kiểm tra hộp thư". Dò hàng loạt sẽ chặn bằng giới hạn tần suất (phase 5 bước 4) |
| 6–7 | **Đổi thứ tự: Phase 7 (Frontend SPA) làm trước Phase 6 (Redis).** Nội dung hai phase giữ nguyên. Kế hoạch Phase 7 ở `docs/FRONTEND_PLAN.md` | Người dùng chọn (2026-12-11). Lượng người dùng nhỏ, Postgres gánh tốt nên Redis chưa giải quyết vấn đề cụ thể nào; người dùng muốn sớm học phía trình duyệt (DOM, XSS, CSP, đọc JS như pentester) |
| 7 | Frontend làm theo quy trình: **user flow + cấu trúc nội dung → wireframe (kèm cây DOM, 5 trạng thái mỗi màn hình) → bổ sung API còn thiếu → hạ tầng → lớp nền → từng màn hình**. Chưa viết code FE khi wireframe chưa được duyệt | Người dùng yêu cầu thiết kế trước khi code, giống backend làm bảng DB trước API. Làm user flow đã phát hiện API còn thiếu (danh sách đơn của tôi, tên sự kiện trong đơn) trước khi lỡ code giao diện |
| 7 | **Nginx đứng trước** (phục vụ `web/` + chuyển `/api` vào Fastify); frontend **JS thuần (ES modules), không bước build**, kiểm tra kiểu bằng `// @ts-check` + JSDoc với `tsc` đã có; thanh toán `202` → FE **polling**, không WebSocket/SSE. Đơn cần trả kèm `latest_payment` (FRONTEND_PLAN §5 mục 5) | Người dùng chọn theo đề xuất (2026-12-13). Nginx: đằng nào phase 8 cũng cần (HTTPS, chia tải), gặp sớm bẫy IP thật và Host/Origin khi có test chặn; không thêm thư viện npm vào API. JS thuần: code trong DevTools đúng y code đã viết (hợp mục tiêu học XSS), 0 phụ thuộc build, dễ đóng chặt CSP; ES modules nên thêm bundler sau vẫn dễ. Polling: trình duyệt chỉ HỎI server, kết quả thanh toán do server biết qua cổng (giống Stripe: webhook về server + client hỏi lại); đơn giản, đủ ở quy mô nhỏ |
| 6, 8, 9 | Phase 6 đo tải trước rồi mới thêm Redis; giới hạn request + tường lửa làm **trước** khi mở công khai; phase 8 thêm CI/CD (chi tiết ở §10) | Người dùng đồng ý theo đề xuất (2026-12-17). Thêm cache khi chưa biết chỗ chậm là thêm một nguồn số liệu có thể sai mà không biết được lợi gì; máy chủ công khai bị bot quét rất sớm; kiểm tra bằng tay trước mỗi lần deploy sẽ có lúc quên |
| 7.12 (chưa code) | **Giới hạn 30 phút cho đơn có thanh toán "chưa rõ kết quả".** Cổng sập quá 30 phút mà chưa xác nhận được: đơn tự hủy, vé về kho, báo khách là hệ thống thanh toán đang lỗi. **Chỉ đơn bị hủy, payment vẫn `processing`**: worker hỏi cổng tiếp, cổng báo đã trừ tiền thì hoàn lại. Bên bán chịu thiệt. Thay luật phase 4 "worker không nhả đơn đang có payment `processing`"; tới khi code xong thì luật cũ vẫn là luật đang chạy. **Chưa chốt:** hoàn tiền tự động hay bằng tay (phase 4 đã chọn bằng tay); có ngừng nhận đơn mới khi cổng sập không (circuit breaker); 30 phút tính từ lúc bấm trả hay từ lúc đơn hết giờ | Người dùng quyết (2026-12-17): treo mãi thì hệ thống càng tắc, khách chờ mãi sẽ ức chế. Không ghi payment thành `failed` khi cổng chưa nói: tiền có thể đã bị trừ, ghi sai là khách mất tiền mà không ai biết để hoàn. Làm cùng 7.12 vì lúc đó mới gửi được thư cho khách |
