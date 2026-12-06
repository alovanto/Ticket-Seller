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

# 2. Chạy Postgres (Docker tự tải image lần đầu)
docker compose up -d

# 3. Cài thư viện, tạo bảng, đổ dữ liệu thử
cd api
npm ci
npm run db:migrate
npm run db:seed

# 4. Chạy API (tự chạy lại khi sửa code)
npm run dev
```

Mở <http://127.0.0.1:3000/api/events> để xem danh sách sự kiện.

## Các lệnh (chạy trong thư mục `api/`)

| Lệnh | Làm gì |
| --- | --- |
| `npm run dev` | Chạy API, tự khởi động lại khi lưu file |
| `npm start` | Chạy API một lần |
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
| `GET /api/events` | Danh sách sự kiện đang mở bán và **chưa diễn ra** |
| `GET /api/events/:id` | Chi tiết sự kiện + các loại vé, giá, số vé còn lại (sự kiện đã qua vẫn xem được) |
| `POST /api/orders` | Giữ chỗ 10 phút. Header `X-User-Id` (tạm, tới khi có đăng nhập) + `Idempotency-Key`. Body `{"items":[{"ticket_type_id":2,"qty":2}]}`. 201 đơn mới, 200 khi gửi lại cùng mã, 409 hết vé (`SOLD_OUT`), sự kiện đã bắt đầu (`EVENT_ALREADY_STARTED`) hoặc đã giữ quá số đơn cho phép (`MAX_ACTIVE_HOLDS_PER_USER`, mặc định 2) |
| `GET /api/orders/:id` | Xem đơn của chính mình (đơn người khác trả 404) |
| `POST /api/orders/:id/pay` | Thanh toán (giả lập). Header `X-User-Id` + `Idempotency-Key`. Body `{"payment_method":"pm_card_visa"}`. Xem bảng dưới |
| `GET /api/tickets` | Vé của chính mình (chỉ đơn đã thanh toán mới có vé) |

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

| Mã | Ý nghĩa |
| --- | --- |
| 201 / 200 | Đã thanh toán (200 = gửi lại cùng mã, trả đúng kết quả cũ) |
| 202 | Chưa biết kết quả: **hỏi lại bằng cùng `Idempotency-Key`** |
| 402 | Bị từ chối. Đơn vẫn giữ chỗ tới hết hạn |
| 409 | `ORDER_ALREADY_PAID`, `ORDER_EXPIRED`, `PAYMENT_IN_PROGRESS` |
| 422 | Dùng lại `Idempotency-Key` cho yêu cầu khác |

## Định dạng chung của response

- Mọi response có header **`X-Request-Id`** (UUID, server tự sinh): mã tra cứu của request đó trong log
  (trường `reqId`). Server **không** nhận mã do client gửi lên.
- Mọi lỗi có cùng dạng, kèm chính mã đó:

  ```json
  { "error": { "code": "SOLD_OUT", "message": "...", "request_id": "9f3c1a7e-..." } }
  ```

- Response chỉ chứa các trường đã khai báo trong schema của route (`api/src/routes/*`,
  phần dùng chung ở `api/src/schemas/common.ts`).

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
