# Ticket Seller

Web bán vé sự kiện — dự án học backend + DevSecOps. Thiết kế chi tiết: [Design.md](Design.md).

## Cần cài sẵn

- [Node.js](https://nodejs.org) **24+**
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (để chạy Postgres)

## Chạy lần đầu

```bash
git clone https://github.com/alovanto/Ticket-Seller.git
cd Ticket-Seller

# 1. Tạo file bí mật từ mẫu, rồi mở .env và đặt 2 mật khẩu của riêng bạn
#    (POSTGRES_PASSWORD và APP_DB_PASSWORD: mỗi cái ≥ 16 ký tự, khác nhau)
cp .env.example .env            # Windows PowerShell: copy .env.example .env

# 2. Chạy Postgres và Nginx (Docker tự tải image lần đầu)
docker compose up -d

# 3. Cài thư viện, tạo bảng, đổ dữ liệu thử
cd api
npm ci
npm run db:migrate
npm run db:seed

# 4. Chạy API (tự chạy lại khi sửa code)
npm run dev
```

Mở **<http://localhost:8088>** để vào web. Nginx đứng trước: `/` là file trong `web/`, `/api/` chuyển cho API.
Nếu `/api/...` báo **502** thì API chưa chạy (bước 4). Cổng 8088 đã có chương trình khác dùng thì đặt `WEB_PORT` trong `.env`,
rồi chạy lại `docker compose up -d` và khởi động lại API. Sửa `nginx/default.conf` xong: `docker compose restart nginx`.

Muốn thử **thanh toán** và **việc nền**, mở thêm 2 cửa sổ terminal (cũng trong thư mục `api/`):

```bash
npm run fake-gateway   # cổng thanh toán giả (đóng vai VNPay/Stripe), nghe 127.0.0.1:4010
npm run worker         # worker nền: nhả vé đơn quá hạn + đối soát payment kẹt
```

Không chạy `fake-gateway` thì API vẫn chạy, nhưng mọi lần thanh toán sẽ nhận **202** (không liên lạc được
cổng = chưa biết kết quả), y như khi cổng thật bị sự cố.

## Lộ trình hiện tại

Phase 0–5 (backend: danh mục, giữ chỗ, thanh toán giả lập, worker, tài khoản) đã xong. Đang làm **Phase 7: frontend**,
làm **trước** Phase 6 (Redis) theo lựa chọn ngày 2026-12-11. Kế hoạch, thứ tự bước và các điểm chưa chốt:
[`docs/FRONTEND_PLAN.md`](docs/FRONTEND_PLAN.md). Lộ trình gốc: `Design.md` §10.

## Các lệnh (chạy trong thư mục `api/`)

| Lệnh | Làm gì |
| --- | --- |
| `npm run dev` | Chạy API, tự khởi động lại khi lưu file |
| `npm start` | Chạy API một lần |
| `npm run fake-gateway` | Chạy cổng thanh toán giả thành một tiến trình riêng (mặc định `127.0.0.1:4010`). API và worker gọi tới qua HTTP nên cùng thấy **một** sổ giao dịch. Tắt đi là mất sổ (cổng thật thì không). Từ chối chạy khi `NODE_ENV=production` |
| `npm run worker` | Chạy worker nền, 2 việc: **nhả vé** đơn giữ chỗ quá hạn (mỗi `WORKER_INTERVAL_MS`, mặc định 5 giây) và **đối soát** payment kẹt `processing` (mỗi `RECONCILE_INTERVAL_MS`, mặc định 10 giây). Log in ra terminal dạng JSON một dòng. `Ctrl+C` để tắt êm |
| `npm run check` | **Mọi bước kiểm tra trong một lệnh**: Postgres có chạy không → typecheck → toàn bộ test → quét bí mật → `git status`. Chạy trước khi commit |
| `npm run check:secrets` | Tìm mật khẩu thật (lấy từ `.env`) trong thay đổi sắp commit. Chỉ in OK / FOUND, không in giá trị |
| `npm run typecheck` | Kiểm tra lỗi kiểu TypeScript |
| `npm test` | Chạy toàn bộ test tự động trên database **riêng** `ticket_seller_test` (tự tạo, không đụng dữ liệu dev). Cần Postgres đang chạy |
| `npm run db:migrate` | Chạy các migration **chưa chạy** (an toàn, chạy lại bao nhiêu lần cũng được) |
| `npm run db:seed` | Xóa dữ liệu thử và đổ lại — **chỉ dùng cho dev** |
| `npm run db:reset` | **Xóa sạch DB**, chạy lại toàn bộ migration + seed — **chỉ dùng cho dev** |

`db:seed` và `db:reset` từ chối chạy khi `NODE_ENV=production`.

## API hiện có

| Endpoint | Mô tả |
| --- | --- |
| `GET /health` | Tiến trình còn sống không (không kiểm tra DB) |
| `GET /ready` | Sẵn sàng phục vụ không — 200 nếu DB ổn, 503 nếu DB không trả lời |
| `POST /api/auth/register` | Tạo tài khoản. Body `{"email":"an@gmail.com","password":"mot cau dai de nho"}`. Email được bỏ khoảng trắng và viết thường, chỉ nhận email không dấu. Mật khẩu 12–128 ký tự (`PASSWORD_MIN_LENGTH`), **không** bắt buộc chữ hoa/số/ký tự đặc biệt, được dùng dấu cách và tiếng Việt. 201 `{user:{id,email,created_at}}`; 400 `INVALID_EMAIL` / `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG`; 409 `EMAIL_TAKEN`. Mật khẩu chỉ lưu dạng băm scrypt. Chưa tự đăng nhập: gọi `/login` sau đó |
| `POST /api/auth/login` | Đăng nhập. Body như đăng ký. Đúng: 200 `{user}` + cookie phiên `__Host-sid` (`HttpOnly; Secure; SameSite=Lax`). Sai email, sai mật khẩu hay email không tồn tại đều trả **cùng** 401 `INVALID_CREDENTIALS`. Mỗi lần đăng nhập cấp phiên mới; được đăng nhập nhiều thiết bị cùng lúc |
| `POST /api/auth/logout` | Thu hồi phiên hiện tại, xóa cookie. Luôn 204 |
| `POST /api/auth/password` | Đổi mật khẩu (phải đăng nhập). Body `{"current_password":"...","new_password":"..."}`. Đúng: 204 + cookie phiên **mới**; **mọi** phiên khác (mọi thiết bị) bị đăng xuất ngay; một thư "mật khẩu vừa được đổi" được xếp vào hàng chờ gửi (phase 7 mới gửi thật). 400 `PASSWORD_TOO_SHORT` / `PASSWORD_UNCHANGED`; 401 chưa đăng nhập; 403 `INVALID_CURRENT_PASSWORD`; 409 `PASSWORD_CHANGED_CONCURRENTLY` |
| `POST /api/auth/logout-all` | Đăng xuất mọi thiết bị, kể cả máy đang dùng. 204 + xóa cookie; 401 chưa đăng nhập |

**Chống dò mật khẩu** (đăng nhập, đổi mật khẩu, đăng ký): thử sai nhiều lần từ cùng một IP → `429 TOO_MANY_ATTEMPTS` kèm header `Retry-After` (số giây phải chờ). Sai từ 5 lần phải chờ 1s, 2s, 4s...; sai 10 lần bị khóa tạm 15 phút **chỉ với IP đó**. Chỉnh bằng các biến `AUTH_THROTTLE_*` trong `.env`.
| `GET /api/auth/me` | Người đang đăng nhập: 200 `{user}`; chưa đăng nhập hoặc phiên hết hạn: 401 `UNAUTHENTICATED`; phiên bị vô hiệu do đổi mật khẩu / đăng xuất mọi thiết bị: 401 `SESSION_REVOKED` (mọi route cần đăng nhập đều vậy). Phiên hết hạn sau `SESSION_TTL_DAYS` (30) ngày, hoặc sau `SESSION_IDLE_DAYS` (7) ngày không dùng. |
| `GET /api/events` | Danh sách sự kiện đang mở bán và **chưa diễn ra**, kèm `min_price` (giá niêm yết thấp nhất, tính cả loại đã hết vé; `null` = chưa có giá) |
| `GET /api/events/:id` | Chi tiết sự kiện + các loại vé, giá, số vé còn lại (sự kiện đã qua vẫn xem được) |
| `POST /api/orders` | Giữ chỗ 10 phút. **Cần đăng nhập** (cookie phiên) + header `Idempotency-Key`. Body `{"items":[{"ticket_type_id":2,"qty":2}]}`. 201 đơn mới, 200 khi gửi lại cùng mã, 409 hết vé (`SOLD_OUT`), sự kiện đã bắt đầu (`EVENT_ALREADY_STARTED`) hoặc đã giữ quá số đơn cho phép (`MAX_ACTIVE_HOLDS_PER_USER`, mặc định 2) |
| `GET /api/orders?limit=20&before=<id>` | Đơn của chính mình, mới nhất trước. `limit` 1–50 (mặc định 20). Trả `{orders, next_cursor}`: gửi `next_cursor` lại ở `before` để lấy các đơn cũ hơn, `null` = hết |
| `GET /api/orders/:id` | Xem đơn của chính mình (đơn người khác trả 404). Mọi API trả đơn đều kèm `event_id`, `event_name` và `latest_payment` (`{status, failure_code}` của lần thanh toán mới nhất, `null` = chưa thanh toán). Sau 202, hỏi lại API này: `processing` = đang xác nhận, `failed` = thử thẻ khác, `succeeded` = đã trả |
| `POST /api/orders/:id/pay` | Thanh toán (giả lập). **Cần đăng nhập** + header `Idempotency-Key`. Body `{"payment_method":"pm_card_visa"}`. Xem bảng dưới |
| `GET /api/tickets` | Vé của chính mình (chỉ đơn đã thanh toán mới có vé) |

Các API đơn hàng, thanh toán, vé lấy "bạn là ai" **chỉ** từ cookie phiên. Chưa đăng nhập, phiên hết hạn hoặc đã đăng xuất: 401 `UNAUTHENTICATED`. Header `X-User-Id` (xác thực tạm của phase 2–4) **đã bỏ**, gửi lên cũng bị bỏ qua.

## Thanh toán (giả lập, hành xử như cổng thật)

`payment_method` là **token** do cổng thanh toán cấp (giống Stripe), server không bao giờ nhận số thẻ.
Cổng giả (`PAYMENT_PROVIDER=fake`) có các token thử:

| Token | Kết quả |
| --- | --- |
| `pm_card_visa` | Thành công → **201**, đơn `paid`, có vé |
| `pm_card_declined` | **402** `CARD_DECLINED`, đơn vẫn giữ chỗ, thử lại bằng `Idempotency-Key` **mới** |
| `pm_card_insufficient_funds` | **402** `INSUFFICIENT_FUNDS` |
| `pm_network_error` | Mất kết nối trước khi tới ngân hàng → **202** (chưa rõ kết quả, chưa trừ tiền) |
| `pm_timeout_after_charge` | Ngân hàng đã trừ tiền nhưng mất câu trả lời → **202**; gửi lại **cùng** `Idempotency-Key` → **200**, đơn `paid`, không trừ lần 2 |

Gửi lại cùng mã sau khi worker đã hủy lần thanh toán đó (xem bên dưới) → **402** `PAYMENT_CANCELED`.

| Mã | Ý nghĩa |
| --- | --- |
| 201 / 200 | Đã thanh toán (200 = gửi lại cùng mã, trả đúng kết quả cũ) |
| 202 | Chưa biết kết quả: **hỏi lại bằng cùng `Idempotency-Key`** |
| 402 | Bị từ chối. Đơn vẫn giữ chỗ tới hết hạn |
| 409 | `ORDER_ALREADY_PAID`, `ORDER_EXPIRED`, `PAYMENT_IN_PROGRESS` |
| 422 | Dùng lại `Idempotency-Key` cho yêu cầu khác |

### Khi nhận 202 mà khách không quay lại: worker đối soát

Payment kẹt `processing` quá `RECONCILE_GRACE_MS` (mặc định 2 phút) thì worker tự **hỏi lại cổng** bằng đúng khóa đã dùng:

| Cổng trả lời | Worker làm gì |
| --- | --- |
| Đã trừ tiền | Payment `succeeded`, đơn `paid`, xuất vé (cùng hàm với API) |
| Từ chối | Payment `failed` |
| Chưa từng nhận | **Hủy khóa đó ở cổng** (từ giờ không ai trừ tiền bằng khóa này được nữa), payment `failed` (`PAYMENT_CANCELED`). Khách thanh toán lại bằng mã mới; đơn quá hạn thì worker nhả vé |
| Không trả lời / đang xử lý | Để nguyên, hỏi lại sau 30 giây, rồi 1, 2, 4… phút (tối đa 1 giờ). Hỏi 10 lần vẫn không ra: log `error` để người kiểm tra |

Cổng đã trừ tiền mà đơn không còn giữ chỗ: worker log `error` **"CẦN HOÀN TIỀN"**. Chưa có hoàn tiền
tự động (để dành tới khi có cổng thật).

## Định dạng chung của response

- Mọi response có header **`X-Request-Id`** (UUID, server tự sinh): mã tra cứu của request đó trong log
  (trường `reqId`). Server **không** nhận mã do client gửi lên.
- Mọi lỗi có cùng dạng, kèm chính mã đó:

  ```json
  { "error": { "code": "SOLD_OUT", "message": "...", "request_id": "9f3c1a7e-..." } }
  ```

- Response chỉ chứa các trường đã khai báo trong schema của route (`api/src/routes/*`,
  phần dùng chung ở `api/src/schemas/common.ts`).
- **`503 SERVER_BUSY`** kèm header `Retry-After: 1`: một câu lệnh DB chờ khóa quá `DB_LOCK_TIMEOUT_MS`
  (mặc định 2 giây) hoặc chạy quá `DB_STATEMENT_TIMEOUT_MS` (mặc định 5 giây) nên bị hủy. Không có gì bị ghi dở:
  gửi lại **cùng `Idempotency-Key`** là an toàn. Mở transaction rồi đứng yên quá
  `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` (mặc định 10 giây) thì Postgres cắt kết nối và nhả khóa.

## Lớp chặn cho mọi request (`api/src/security.ts`)

| Lớp | Chặn | Kết quả |
| --- | --- | --- |
| Chỉ nhận body `application/json` | Form HTML (`text/plain`, urlencoded, multipart) giả dạng JSON | 415 |
| `Sec-Fetch-Site: cross-site` hoặc `Origin` ngoài `ALLOWED_ORIGINS` trên POST/PUT/PATCH/DELETE | CSRF | 403 |
| Header `Host` ngoài `ALLOWED_HOSTS` | DNS rebinding | 400 |

Không bật CORS. Request không có `Origin` (curl, server gọi server) vẫn được, vì không phải trình duyệt.

## User database (quyền tối thiểu)

| User | Ai dùng | Quyền |
| --- | --- | --- |
| `POSTGRES_USER` (mặc định `ticket`) | `docker compose`, `db:migrate` / `db:seed` / `db:reset` | Chủ các bảng (admin) |
| `app` | API server | Chỉ `SELECT` / `INSERT` / `UPDATE` trên bảng nghiệp vụ. **Không** `DELETE`, `TRUNCATE`, `DROP`, `ALTER`, tạo bảng, tạo user |

- User `app` được tạo trong `db/migrations/002_create_app_role.sql`; mật khẩu lấy từ `APP_DB_PASSWORD`
  và được đặt mỗi lần chạy `db:migrate` (muốn đổi mật khẩu: sửa `.env` rồi chạy lại `db:migrate`).
- API server **không cần** mật khẩu admin. Khi deploy, chỉ đưa `APP_DB_PASSWORD` cho API.
- Bảng tạo trong migration sau tự có cùng quyền cho `app`. Cần thêm quyền (vd `DELETE`) thì cấp
  rõ ràng trong migration mới.

## Thêm thay đổi cấu trúc DB

Tạo file mới trong `db/migrations/` với số thứ tự tiếp theo, ví dụ `002_create_orders.sql`,
rồi chạy `npm run db:migrate`.

- **Không sửa** file migration đã chạy — công cụ sẽ phát hiện (checksum) và dừng lại.
- **Không xóa** file migration cũ — DB mới sẽ không dựng lại được.
- Không viết `BEGIN`/`COMMIT` trong file migration — mỗi file đã tự chạy trong 1 transaction.
