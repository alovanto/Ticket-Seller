<!--
  FILE TẠM — CHUYỂN GIAO CHO AI AGENT, KHÔNG PHẢI CODE CHÍNH.
  Tạo ngày 2026-12-02 để chuyển sang dùng OpenCode / model khác.
  XÓA trước khi đưa lên production (cùng với AGENTS.md và opencode.json ở thư mục gốc).
-->

> ⚠️ **FILE TẠM, KHÔNG ĐƯA VÀO PRODUCTION.**
> File này (cùng `AGENTS.md` và `opencode.json` ở thư mục gốc) chỉ dùng để **chuyển giao cho AI agent**
> (OpenCode / model khác) trong lúc phát triển. Nó **không phải code chính** của hệ thống.
>
> **Khi nào xóa:** trước khi deploy production (phase 8), hoặc khi không còn dùng AI agent nữa.
> Cách xóa: `git rm AGENTS.md docs/ENGINEERING_PLAYBOOK.md opencode.json`, rồi commit.
> `api/scripts/check.ts` và `check-secrets.ts` là công cụ dev thật, **giữ lại** (sau này CI dùng).
> Kể cả trước lúc xóa, image Docker production cũng **không được chứa** hai file này
> (khi viết Dockerfile ở phase 8: chỉ copy thư mục `api/` cần thiết, hoặc thêm vào `.dockerignore`).
>
> **Nhật ký commit ngày 2026-12-02**
>
> | Commit | Loại | Nội dung |
> | --- | --- | --- |
> | `ee35554` | **Code chính** | Giới hạn mỗi người tối đa N đơn đang giữ chỗ (`MAX_ACTIVE_HOLDS_PER_USER`, mặc định 2), khóa advisory theo user, 6 test mới (74 test) |
> | `e232a60` | Chuyển giao AI (tạm) | Thêm file này (`docs/ENGINEERING_PLAYBOOK.md`) |
> | `5a5299d` | Chuyển giao AI (tạm) | Thêm `AGENTS.md`; đánh dấu hai file là file tạm, ghi nhật ký này |
>
> **Nhật ký ngày 2026-12-02 (sau `5a5299d`)**: sửa theo góp ý rà soát bộ tài liệu chuyển giao
>
> | Loại | Nội dung |
> | --- | --- |
> | **Công cụ dev (giữ lại)** | `npm run check` (Postgres → typecheck → test → quét bí mật → git status), `npm run check:secrets`, 6 test cho bộ quét (80 test) |
> | Chuyển giao AI (tạm) | `AGENTS.md`: nguồn sự thật và phạm vi, bất biến, bảng "sửa file nào đọc mục nào", khối phân tích tác động, phá thử an toàn. Thêm `opencode.json` tự nạp file này. Sửa các chỗ mâu thuẫn trong file này |
> | Đặc tả | `Design.md` §12: quyết định đã chốt + nhật ký điều chỉnh theo phase |
>
> **Nhật ký ngày 2026-12-06**: request ID + schema cho response
>
> | Loại | Nội dung |
> | --- | --- |
> | **Code chính** | `X-Request-Id` (UUID) trên mọi response, `request_id` trong body lỗi; schema response cho mọi route (`api/src/schemas/common.ts`); 13 test hợp đồng (`test/contract.test.ts`, 93 test) |
> | **Code chính** | Chặn mua vé sự kiện đã diễn ra (`409 EVENT_ALREADY_STARTED`), ẩn sự kiện đã qua khỏi danh sách, seed dùng ngày tương đối (`now() + interval`), 9 test (102 test) |
>
> **Nhật ký ngày 2026-12-07**: Phase 3 thanh toán + xuất vé
>
> | Loại | Nội dung |
> | --- | --- |
> | **Code chính** | Migration 004 (`payments`, `tickets`); `PaymentGateway` + cổng giả; `POST /api/orders/:id/pay` (luồng 3 bước, 201/200/202/402/409/422); `GET /api/tickets`; 61 test mới (163 test) |
> | Chuyển giao AI (tạm) | §1.4 cách đặt câu hỏi kiểu kiến trúc hệ thống; §6.13 thanh toán; bất biến 9–11 trong `AGENTS.md` |
>
> **Nhật ký ngày 2026-12-08 → 09**: Phase 4 worker nền
>
> | Loại | Nội dung |
> | --- | --- |
> | **Code chính** | Nhả vé đơn quá hạn (`services/expiry.ts`); tiến trình `npm run worker` (`worker.ts`, `worker-loop.ts`); cổng giả thành tiến trình HTTP riêng (`npm run fake-gateway`, adapter `HttpGateway`); `PaymentGateway.retrieve/cancel`; migration 005; đối soát (`services/reconciliation.ts`); 213 test |
> | Chuyển giao AI (tạm) | §6.14 đối soát; §9 bài học 15–16; bất biến 12 trong `AGENTS.md` |
>
> **Nhật ký ngày 2026-12-11**: đổi hướng đi, chưa có code
>
> | Loại | Nội dung |
> | --- | --- |
> | Đặc tả | Người dùng chọn làm **Phase 7 (frontend) trước Phase 6 (Redis)**. Thêm `docs/FRONTEND_PLAN.md` (tài liệu thiết kế, giữ lại): quy trình user flow → cấu trúc nội dung → wireframe → lớp nền → từng màn hình; bản nháp user flow, API còn thiếu, điểm chờ chốt. `Design.md` §10 (ghi chú), §12.2 |
> | Chuyển giao AI (tạm) | `AGENTS.md`: phase hiện tại, bảng đọc file cho `web/*`; file này: §1.3, §4.2, §10 |
>
> Hash của các commit: **xem `git log`**. Tài liệu không ghi "đã/chưa commit" nữa vì chữ đó dễ cũ.
> Xóa các file tạm **không** ảnh hưởng gì tới code.

# Engineering Playbook — Ticket Seller

> **Dành cho ai:** AI coding agent (hoặc lập trình viên) tiếp tục dự án này.
> **Mục đích:** ghi lại **cách tư duy**, không chỉ kết quả. Code thì đọc được trong repo;
> còn *vì sao* code được viết như vậy, những cái bẫy đã gặp, và cách suy luận để tìm ra
> lỗi trước khi nó xảy ra thì nằm ở đây.
>
> **Đọc theo thứ tự:** §1 → §2 → §3 bắt buộc trước khi sửa bất cứ thứ gì.
> §6 (các tình huống khó) là phần quan trọng nhất về tư duy.
>
> Cập nhật lần cuối: 2026-12-11 (hết phase 5; đổi thứ tự: phase 7 frontend làm trước phase 6, xem `docs/FRONTEND_PLAN.md`).

---

## Mục lục

1. [Bối cảnh: dự án và người dùng](#1-bối-cảnh-dự-án-và-người-dùng)
2. [Luật cứng: không bao giờ vi phạm](#2-luật-cứng-không-bao-giờ-vi-phạm)
3. [Quy trình làm một việc](#3-quy-trình-làm-một-việc)
4. [Kiến trúc và cách các thành phần nối với nhau](#4-kiến-trúc-và-cách-các-thành-phần-nối-với-nhau)
5. [Quy ước viết code](#5-quy-ước-viết-code)
6. [Các tình huống khó và cách tư duy để giải](#6-các-tình-huống-khó-và-cách-tư-duy-để-giải)
7. [Bộ câu hỏi tự kiểm tra (checklist)](#7-bộ-câu-hỏi-tự-kiểm-tra-checklist)
8. [Kiểm thử: chứng minh chứ không phải hy vọng](#8-kiểm-thử-chứng-minh-chứ-không-phải-hy-vọng)
9. [Những sai lầm đã mắc và bài học](#9-những-sai-lầm-đã-mắc-và-bài-học)
10. [Lộ trình tiếp theo và bẫy đã thấy trước](#10-lộ-trình-tiếp-theo-và-bẫy-đã-thấy-trước)
11. [Lệnh thường dùng](#11-lệnh-thường-dùng)
12. [Thuật ngữ](#12-thuật-ngữ)

---

## 1. Bối cảnh: dự án và người dùng

### 1.1 Dự án
Web bán vé sự kiện, dùng để **học backend + DevSecOps**. Đặc tả gốc: [`Design.md`](../Design.md)
(lộ trình 10 phase ở §10 của file đó).

- Vé **tự do theo số lượng** (không chọn ghế), **thanh toán giả lập**.
- Stack: **Node.js 24 + TypeScript**, **Fastify 5**, **PostgreSQL 16** (chạy trong Docker),
  thư viện `pg`, **SQL viết tay** (không ORM: cố ý, để thấy rõ transaction và khóa).
- Node chạy thẳng file `.ts` (type stripping của Node 24), `tsc --noEmit` chỉ để kiểm tra kiểu.

### 1.2 Người dùng (rất quan trọng)
- Người Việt, **mới học lập trình**, hướng tới DevSecOps. Trả lời **bằng tiếng Việt**,
  giải thích thuật ngữ khi dùng lần đầu.
- Phong cách học đã thống nhất:
  - **Làm từng phần nhỏ một.** Mỗi bước: code → giải thích → đưa 2–3 câu hỏi **thiết kế hệ thống**
    (theo §1.4) → **chờ** người dùng trả lời hoặc đồng ý rồi mới làm tiếp.
  - Người dùng hay hỏi "ngoài đời các hệ thống lớn làm thế nào". Hãy nối kiến thức với thực tế
    (ngân hàng, Ticketmaster, Shopee…) nhưng **giữ đúng trọng tâm**.
  - Khi họ nói "chưa nắm rõ", giải thích lại **bằng ví dụ cụ thể có dòng thời gian**
    (xem các bảng timeline ở §6), không chỉ nhắc lại định nghĩa.
- **Chỉ commit hoặc push khi người dùng yêu cầu.** Làm xong thì báo kết quả và hỏi.
- Người dùng đôi khi push từ máy khác → luôn `git fetch` và kiểm tra trước khi làm.

### 1.3 Trạng thái hiện tại
| Phần | Trạng thái |
| --- | --- |
| Phase 0–1: Docker, Postgres, migration, catalog API | ✅ đã push |
| Phase 2: giữ chỗ an toàn, idempotency, chống CSRF/DNS rebinding, 68 test | ✅ (`4f97e69`) |
| Giới hạn số đơn đang giữ mỗi người (`MAX_ACTIVE_HOLDS_PER_USER`), 74 test | ✅ (`ee35554`) |
| `npm run check` + `check:secrets`, 80 test | ✅ xong (hash: xem `git log`) |
| Request ID + schema cho response, 93 test | ✅ xong |
| Chặn mua vé sự kiện đã diễn ra (`409 EVENT_ALREADY_STARTED`), seed ngày tương đối, 102 test | ✅ xong |
| Phase 3: thanh toán giả lập (luồng 3 bước, `payments`), xuất vé, `GET /api/tickets`, 163 test | ✅ xong |
| Phase 4 bước 1: `releaseExpiredHolds` nhả vé đơn quá hạn theo lô (`FOR UPDATE SKIP LOCKED`), 173 test | ✅ xong |
| Phase 4 bước 2: tiến trình worker riêng `npm run worker` (`WORKER_INTERVAL_MS`, mặc định 5000), tắt êm khi nhận SIGINT/SIGTERM | ✅ xong |
| Phase 4 bước 3: đối soát payment kẹt `processing` (`retrieve` + `cancel`, migration 005, cổng giả thành tiến trình HTTP riêng), 213 test | ✅ xong. **Phase 4 xong.** Hoàn tiền tự động để phase 10 (người dùng chọn, xem `Design.md` §12) |
| Phase 5 bước 0: giới hạn thời gian DB (`DB_LOCK_TIMEOUT_MS` 2s, `DB_STATEMENT_TIMEOUT_MS` 5s, `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` 10s) cho pool API + worker; quá hạn → `503 SERVER_BUSY` + `Retry-After`, 221 test | ✅ xong |
| Phase 5 bước 1: bảng `users` (migration 006), `POST /api/auth/register`, băm scrypt (`api/src/auth/password.ts`), 252 test | ✅ xong (§6.15) |
| Phase 5 bước 2: bảng `sessions` (migration 007), `POST /api/auth/login`, `/logout`, `GET /api/auth/me`, cookie qua `@fastify/cookie` 11.1.5 (ghim), 270 test | ✅ xong (§6.16) |
| Phase 5 bước 3: bỏ `X-User-Id`, đơn/thanh toán/vé lấy người dùng từ phiên (`requireUser`); khóa ngoại `orders`/`payments.user_id` → `users` (migration 008); test đăng nhập qua `test/helpers/auth.ts`, 277 test | ✅ xong (§6.17) |
| Phase 5 bước 5a: đổi mật khẩu (`POST /api/auth/password`), đăng xuất mọi thiết bị (`/logout-all`), phiên gắn `session_version`, hộp thư đi `email_outbox` (migration 009), 290 test | ✅ xong (§6.18) |
| Phase 5 bước 5b: phiên bị vô hiệu do thay đổi bảo mật → `401 SESSION_REVOKED` (câu chung), 294 test | ✅ xong (§6.18) |
| Phase 5 bước 4: chống dò mật khẩu (`api/src/auth/throttle.ts`, bảng `auth_attempts` migration 010), 429 + `Retry-After`, 307 test | ✅ xong (§6.19) |
| **Phase 5 đóng** (2026-12-10). Giữ cách A cho giới hạn đơn giữ (không làm cột đếm `active_holds`, xem Design §12) | ✅ |
| **Đổi thứ tự (người dùng chọn 2026-12-11): Phase 7 frontend làm TRƯỚC Phase 6 Redis.** Kế hoạch: `docs/FRONTEND_PLAN.md` | |
| Phase 7 bước 7.1: user flow + cấu trúc nội dung | 📝 bản nháp trong `docs/FRONTEND_PLAN.md` §3–§5, **chờ người dùng duyệt** |
| Phase 7 bước 7.2 → 7.13 (wireframe, hạ tầng Nginx, lớp nền FE, các màn hình, lab XSS, header bảo mật, email, QR) | Chưa làm. **Chưa viết code FE khi wireframe chưa được duyệt** |
| Phase 6 (Redis) | Chưa làm, làm sau Phase 7 |

### 1.4 Cách đặt câu hỏi cho người dùng: tư duy người thiết kế hệ thống
Người dùng (quyết định ngày 2026-12-07): câu hỏi vụn về chi tiết code/DB **chậm và không còn phù hợp**.
Họ muốn luyện tư duy của **kiến trúc sư hệ thống**. Cách **viết code** thì giữ nguyên như các mục khác.

**Mỗi câu hỏi có 3 phần:**
1. **Bối cảnh hệ thống thật**: một tình huống ở quy mô lớn (Shopee/Taobao flash sale, Ticketmaster mở bán,
   Stripe/VNPay thanh toán, Facebook news feed, Google Spanner, Amazon giỏ hàng, Uber đặt xe, Netflix…).
2. **Câu hỏi thiết kế / đánh đổi**: không có một đáp án đúng duy nhất, phải cân nhắc.
3. **Nối về dự án**: thiết kế hiện tại của mình chịu được tới đâu, phải đổi gì khi lớn lên.

**Chủ đề nên hỏi** (chọn cái liên quan tới bước vừa làm):
| Chủ đề | Ví dụ hướng hỏi |
| --- | --- |
| Luồng dữ liệu | Dữ liệu đi qua những thành phần nào, đâu là nguồn sự thật, chỗ nào đồng bộ / bất đồng bộ |
| Ranh giới module, thiết kế đối tượng | Module nào biết gì, giao diện (interface) nào cho phép thay thế (đổi cổng thanh toán, đổi DB, đổi domain không phải bán vé) |
| Nhất quán vs sẵn sàng | Khi nào chấp nhận dữ liệu "tạm sai" để nhanh hơn (CAP, eventual consistency) |
| Mở rộng (scale) | 1.000 → 1.000.000 người cùng lúc: cổ chai ở đâu, tách gì ra (cache, hàng đợi, sharding, read replica) |
| Xử lý sự cố | Thành phần X chết giữa chừng thì sao, thử lại thế nào cho an toàn (idempotency, saga, outbox, đối soát) |
| Bảo mật ở mức kiến trúc | Tin ai, ranh giới tin cậy ở đâu, giảm thiệt hại khi một phần bị chiếm |
| Vận hành | Đo gì, cảnh báo gì, triển khai không gián đoạn thế nào |

**Không hỏi:** dòng code số mấy, tên constraint, cú pháp SQL/TypeScript, "hàm này trả về gì".
Những thứ đó người dùng tra được trong 10 giây, không luyện được tư duy.

**Ví dụ một câu hỏi tốt:**
> Ngày 11/11, Shopee/Taobao có hàng chục nghìn người bấm mua cùng một món trong một giây. Nếu mọi
> request đều làm như dự án mình (khóa dòng `ticket_types` trong Postgres), cổ chai nằm ở đâu?
> Các hệ thống đó thường đẩy việc trừ kho lên bộ nhớ (Redis) và tạo đơn bất đồng bộ qua hàng đợi:
> đổi lại được gì và mất gì? Dự án mình sẽ cắt ở đâu nếu phải làm vậy (gợi ý: phase 6)?

Câu hỏi về sự thật của các công ty lớn: chỉ nêu những gì **đã được công bố rộng rãi** (bài kỹ thuật,
paper), nói ở mức "thường làm", không bịa con số.

---

## 2. Luật cứng: không bao giờ vi phạm

**Bí mật**
1. **Không bao giờ commit `.env`.** Không in mật khẩu ra màn hình, log hay câu trả lời.
2. Trước **mỗi** lần commit: xem danh sách file được stage, rồi chạy **`npm run check:secrets`**
   (đã nằm trong `npm run check`). Script tự đọc `.env` và tìm giá trị thật của mọi biến mật khẩu
   trong phần đã stage, chưa stage và file mới; chỉ in OK / FOUND, không in giá trị.
   **Agent không tự mở `.env`** để quét bằng tay.
3. Không commit `node_modules/`.
4. Không đưa email hay thông tin cá nhân của người dùng vào code, commit hay request ra ngoài.
   Git identity của repo được đặt **local** (máy còn một identity công việc khác).

**Git**
5. Chỉ commit hoặc push khi được yêu cầu. **Không tự force push.** Nếu cần, để người dùng tự chạy.

**Database**
6. **Không sửa** file migration đã chạy. Muốn đổi cấu trúc thì tạo file mới với số tiếp theo.
7. **Không xóa** file migration cũ.
8. **API không bao giờ dùng mật khẩu admin DB.** API chạy bằng user `app` (chỉ `SELECT/INSERT/UPDATE`).
   Cần quyền mới (vd `DELETE`) thì cấp **rõ ràng** trong một migration mới, và cân nhắc dùng user riêng.
9. Test chỉ chạy trên database có tên **kết thúc bằng `_test`** (đã có code chặn, đừng gỡ).
10. `db:seed` và `db:reset` phải từ chối chạy khi `NODE_ENV=production`.

**Bảo mật ứng dụng**
11. **Không tin dữ liệu từ client.** Giá, tổng tiền, trạng thái, user… đều lấy hoặc tính ở server.
12. Mọi câu SQL dùng **tham số `$1, $2`**. Không bao giờ ghép chuỗi giá trị vào SQL.
13. Đọc dữ liệu của user thì **luôn lọc theo `user_id` của người gọi** (chống IDOR).
14. "Ai đang gọi" **chỉ** lấy từ phiên đăng nhập (`requireUser`). Không nhận user id từ header, URL hay body.
    (`X-User-Id` là xác thực tạm của phase 2–4, đã xóa ở phase 5 bước 3.)
15. Lỗi 500 **không được** lộ chi tiết nội bộ (câu SQL, tên bảng, stack trace) ra client. Chỉ ghi log.

**Chất lượng**
16. Không báo "xong" khi chưa chạy `npm run typecheck` và `npm test` thấy đạt hết.
    Test đỏ thì nói thật kèm output.
17. Không thêm thư viện mới khi chưa có lý do rõ ràng. Thêm thì ghim phiên bản chính xác
    và giải thích cho người dùng.

---

## 3. Quy trình làm một việc

Đây là trình tự đã dùng cho mọi tính năng. **Đừng bỏ bước.**

```
1. HIỂU      Người dùng thật sự muốn gì? Luật nghiệp vụ là gì? Hỏi lại nếu có lựa chọn
             thật sự thuộc về họ (vd: "giới hạn 2 hay 3 đơn?"). Không hỏi thứ tự tra được.
2. ĐỌC       git fetch + git status. Đọc file liên quan TRƯỚC khi viết. Không đoán
             tên hàm hay cấu trúc.
3. THIẾT KẾ  Thay đổi có GHI dữ liệu: bắt buộc viết khối "Phân tích tác động"
             trong câu trả lời (mẫu ở AGENTS.md). Các câu cần trả lời:
               - Luật nào phải đúng TUYỆT ĐỐI? → đặt ở DB (constraint) hoặc câu SQL nguyên tử.
               - Có đoạn "đọc rồi mới ghi" không? → phân tích race (§6, §7.2).
               - Khóa những gì, theo thứ tự nào? → deadlock (§6.3).
               - Trả mã lỗi gì cho từng trường hợp sai?
               - Ai có quyền làm việc này? Có lộ dữ liệu người khác không?
4. CODE      Thay đổi nhỏ nhất đủ dùng. Theo đúng quy ước §5. Comment tiếng Việt
             giải thích VÌ SAO, không giải thích CÁI GÌ.
5. TEST      Viết test cho: đường đúng, từng đường sai, và TRANH CHẤP SONG SONG
             nếu có ghi dữ liệu dùng chung. Chạy `npm run check` (typecheck + toàn bộ
             test + quét bí mật), phải ra "✔ Tất cả đạt.".
6. PHÁ THỬ   (mutation test) Tạm xóa dòng code quan trọng nhất → chạy test → phải có
             test đỏ. Không đỏ = test chưa bảo vệ được gì. Khôi phục bằng cách SỬA
             NGƯỢC đúng dòng đó (KHÔNG dùng git checkout/restore: xóa luôn code mới),
             rồi xem git diff để chắc chỉ còn thay đổi mong muốn, chạy lại test xanh.
7. TÀI LIỆU  Cập nhật README.md / .env.example nếu có API, lệnh hoặc biến môi trường mới.
8. BÁO CÁO   Tiếng Việt: đã đổi file nào, luồng chạy ra sao (sơ đồ ASCII), test nào
             chứng minh điều gì, kết quả phá thử. Kèm 2–3 câu hỏi thiết kế (§1.4).
             CHỜ người dùng. Không tự commit.
```

### Ví dụ áp dụng: "giới hạn mỗi người 2 đơn đang giữ"
1. **Hiểu:** chặn bot giữ hết vé. Người dùng muốn chỉnh được về sau → làm thành biến môi trường.
2. **Đọc:** `services/orders.ts`, `config.ts`, các test hiện có (kiểm tra không test cũ nào tạo quá 2 đơn/user).
3. **Thiết kế:** "đếm rồi tạo" là bẫy race → cần khóa theo user. Chưa có bảng `users` → dùng advisory lock.
   Thứ tự khóa: user trước, dòng vé sau. Gửi lại cùng mã phải ra 200 chứ không phải 409.
4. **Code:** khoảng 40 dòng trong `reserveAndCreate`.
5. **Test:** 6 test, gồm "10 request song song → đúng 2 × 201".
6. **Phá thử:** comment dòng `pg_advisory_xact_lock` → test bot đỏ (`actual: 10, expected: 2`). Khôi phục.
7. **Tài liệu:** `.env.example`, `README.md`.

---

## 4. Kiến trúc và cách các thành phần nối với nhau

### 4.1 Hiện tại
```
 curl / test (app.inject)            (phase 7: trình duyệt + SPA)
          │  HTTP, JSON
          ▼
 ┌──────────────────────── Fastify (api/src) ────────────────────────┐
 │ security.ts   onRequest: Host allowlist → chống CSRF (POST...)     │
 │      ▼                                                             │
 │ routes/*.ts   schema kiểm tra đầu vào → getUserId → gọi service    │
 │      ▼        → chọn mã HTTP (201/200/404...)                      │
 │ services/*.ts luật nghiệp vụ + transaction, KHÔNG biết gì về HTTP  │
 │      ▼        ném AppError(status, CODE, message)                  │
 │      ├──────► payments/gateway.ts: interface PaymentGateway        │
 │      │          └ http-gateway.ts: adapter HTTP ──────────────┐     │
 │      │          gọi NGOÀI transaction (gọi mạng mất vài giây) │     │
 │ db.ts         pool (10 kết nối), withTransaction, chuyển kiểu số   │
 │ app.ts        setErrorHandler: mọi lỗi → { error: { code, message } } │
 └────────────────────────────────┬────────────────────────────┼─────┘
                                  │ SQL có tham số, user "app" │ HTTP
                                  ▼                            ▼
                 PostgreSQL 16 (Docker, 127.0.0.1:5432)   Cổng giả (npm run fake-gateway,
                 constraint = lớp bảo vệ cuối cùng         127.0.0.1:4010): FakeGateway + sổ
                                  ▲                            ▲   trong bộ nhớ
                                  │ SQL, user "app"            │ HTTP: retrieve / cancel
 ┌────────────── Worker nền (npm run worker, tiến trình riêng) ┴─────┐
 │ vòng ① services/expiry.ts          nhả vé đơn quá hạn             │
 │ vòng ② services/reconciliation.ts  đối soát payment 'processing'  │
 └───────────────────────────────────────────────────────────────────┘
```
API và worker **không gọi nhau**: gặp nhau ở Postgres (khóa + câu ghi có điều kiện) và ở cổng thanh toán
(cùng một sổ, cùng một khóa `u<user>:<mã>`). Test thì truyền thẳng `FakeGateway` vào `buildApp()`
và `reconcileStuckPayments()`: cùng tiến trình nên cùng một sổ, không cần HTTP.

### 4.2 Cấu trúc thư mục
```
Design.md                  đặc tả gốc + lộ trình
docs/FRONTEND_PLAN.md      kế hoạch phase 7 (frontend): thứ tự bước, user flow, wireframe, điểm chờ chốt
web/                       frontend (phase 7, CHƯA có; cấu trúc dự kiến: FRONTEND_PLAN.md §7)
docker-compose.yml         Postgres (chỉ nghe 127.0.0.1)
.env / .env.example        bí mật (KHÔNG commit) / mẫu
db/migrations/NNN_*.sql    cấu trúc DB, chạy đúng 1 lần, theo thứ tự
db/seed.sql                dữ liệu mẫu cho dev và test
api/src/
  index.ts                 khởi động: kiểm tra DB → listen; tắt gọn khi SIGINT/SIGTERM
  app.ts                   buildApp(): đăng ký guard, health/ready, error handler, routes
  config.ts                đọc + kiểm tra env MỘT lần (fail fast)
  db.ts                    pool, withTransaction, checkDbConnection
  errors.ts                class AppError
  auth/password.ts         băm / kiểm tra mật khẩu (scrypt)
  auth/session.ts          phiên: tạo, requireUser, thu hồi, cookie
  security.ts              registerRequestGuards
  routes/events.ts         GET /api/events, /api/events/:id
  routes/orders.ts         POST /api/orders, GET /api/orders (danh sách), GET /api/orders/:id
  routes/payments.ts       POST /api/orders/:id/pay, GET /api/tickets
  services/orders.ts       nghiệp vụ giữ chỗ
  services/payments.ts     thanh toán 3 bước
  services/tickets.ts      sinh mã vé, đọc vé
  services/expiry.ts       nhả vé đơn quá hạn theo lô (worker gọi)
  services/reconciliation.ts  đối soát payment kẹt 'processing' (worker gọi)
  worker.ts / worker-loop.ts  tiến trình worker nền (npm run worker) / vòng lặp test được
  fake-gateway.ts          tiến trình cổng giả (npm run fake-gateway), KHÔNG import config.ts
  payments/                PaymentGateway (hợp đồng) + adapter; index.ts chọn adapter theo config
                           fake-gateway.ts (sổ giả), fake-gateway-server.ts (HTTP), http-gateway.ts (adapter)
  schemas/                 schema vào/ra dùng chung (common, orders, payments)
  idempotency.ts           đọc header Idempotency-Key (dùng chung mọi thao tác ghi)
api/scripts/               db:migrate / db:seed / db:reset (dùng user admin)
api/test/                  node:test, DB riêng ticket_seller_test
```

### 4.3 Trách nhiệm từng tầng
| Tầng | Được làm | KHÔNG được làm |
| --- | --- | --- |
| `security.ts` | Chặn request xấu dựa trên header, trước mọi thứ khác | Đọc body, chạm DB |
| `routes/` | Schema, đọc header, lấy user, gọi service, chọn mã HTTP | Viết luật nghiệp vụ, mở transaction |
| `services/` | Luật nghiệp vụ, transaction, SQL ghi dữ liệu, ném `AppError` | Biết `request`/`reply` |
| `db.ts` | Kết nối, transaction, chuyển kiểu | Luật nghiệp vụ |
| Postgres constraint | Bảo đảm dữ liệu **không bao giờ** sai, kể cả khi code có lỗi | — |

Route chỉ đọc đơn giản (như `events.ts`) được phép gọi `pool.query` trực tiếp. Có luật
nghiệp vụ hoặc ghi dữ liệu thì phải đưa vào `services/`.

### 4.4 Dữ liệu
```
events (id, name, venue, starts_at, status: draft|on_sale|ended|cancelled)
  └─< ticket_types (event_id FK CASCADE, name UNIQUE theo event, price NULL = chưa bán,
                    total_qty, sold_qty, CHECK sold_qty <= total_qty)
orders (user_id, status: held|paid|expired|cancelled, total, idempotency_key, request_hash,
        expires_at, paid_at; UNIQUE(user_id, idempotency_key);
        CHECK (status='paid') = (paid_at IS NOT NULL))
  └─< order_items (order_id FK, ticket_type_id FK, qty 1..10, unit_price = GIÁ CHỤP LẠI,
                   UNIQUE(order_id, ticket_type_id))
```
- **Khác `Design.md` có chủ đích:** `Design.md` §5 liệt kê trạng thái `pending` (đang chờ trả tiền).
  Chưa làm vì phase 2 chưa có thanh toán, không cần. **Phase 3 phải quyết** (hỏi người dùng):
  thêm `pending` bằng migration mới, hay điều chỉnh đặc tả và ghi vào `Design.md` §12.
- `sold_qty` = vé **đã bị lấy** (gồm cả đang giữ lẫn đã bán).
- **Bất biến** (test kiểm tra sau mỗi test): `sold_qty` = tổng `qty` trong `order_items`
  của các đơn `held` và `paid` (từ phase 4: đơn `expired` đã trả vé về kho).
- Hai user DB: admin `ticket` (chủ bảng, chỉ script dùng) và `app` (API dùng, quyền tối thiểu).

---

## 5. Quy ước viết code

### 5.1 TypeScript trên Node 24 (type stripping)
- `tsconfig`: `erasableSyntaxOnly`. **Không dùng** `enum`, `namespace`, parameter properties
  (`constructor(private x)`). Dùng union string (`"held" | "paid"`) hoặc `as const`.
- Import **có đuôi `.ts`**: `import { pool } from "../db.ts";`
- `verbatimModuleSyntax`: import chỉ để lấy kiểu thì phải viết `import type { ... }`.
- `strict` bật. Kiểm tra `rows[0]` có thể `undefined`.

### 5.2 Cấu hình (`config.ts`)
- Đọc env **một lần** lúc khởi động. Sai hoặc thiếu thì **ném lỗi ngay** (fail fast), không đợi request.
- Biến số: dùng `optionalInt(name, mặc_định)`, chỉ nhận số nguyên dương.
- Mật khẩu: `secret()` từ chối giá trị mẫu (`doi_mat_khau…`) và chuỗi ngắn hơn 16 ký tự.
- Luật nghiệp vụ mà người dùng có thể muốn chỉnh → đưa vào `config` (vd `orders.maxActiveHoldsPerUser`),
  thêm dòng ghi chú vào `.env.example`, và **cố định giá trị trong `test/helpers/env.ts`**
  để test không phụ thuộc máy.

### 5.3 Lỗi
```ts
// Lỗi nghiệp vụ có chủ đích: ném AppError, error handler trong app.ts lo phần còn lại
throw new AppError(409, "SOLD_OUT", `Loại vé ${id} chỉ còn ${n} vé, không đủ ${qty}`);
```
- Mọi lỗi trả về **một định dạng**: `{ "error": { "code": "MA_IN_HOA", "message": "tiếng Việt", "request_id": "<uuid>" } }`.
- Body lỗi **chỉ** được tạo bởi `errorBody()` trong `app.ts` (error handler + not found). Route **không** tự
  `reply.code(4xx).send({ error })`, mà `throw new AppError(...)`. Nhờ vậy không route nào quên `request_id`.
- `request_id` = `request.id` = header `X-Request-Id` = trường `reqId` trong log. Server **luôn tự sinh**
  (`requestIdHeader: false`), không nhận từ client (chống log injection). Test: `test/contract.test.ts`.
- `code` là thứ cho máy đọc, nên **ổn định**. `message` cho người đọc.
- Lỗi bất ngờ (`throw new Error`) → 500 `INTERNAL_ERROR`, chi tiết chỉ vào log.

| Mã | Khi nào | Ví dụ code |
| --- | --- | --- |
| 200 | Đọc thành công; **gửi lại cùng Idempotency-Key** | header `idempotent-replayed: true` |
| 201 | Tạo mới | đơn mới, thanh toán thành công |
| 202 | Đã nhận nhưng **chưa biết kết quả** | thanh toán gặp timeout: hỏi lại bằng cùng `Idempotency-Key` |
| 400 | Đầu vào sai | `VALIDATION_ERROR`, `TOO_MANY_TICKETS`, `MIXED_EVENTS`, `INVALID_HOST`, `INVALID_EMAIL`, `PASSWORD_TOO_SHORT`, `PASSWORD_TOO_LONG` |
| 401 | Chưa xác định được là ai | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` (đăng nhập sai, một lỗi chung cho mọi trường hợp) |
| 403 | Biết là ai/từ đâu nhưng không được phép | `ORIGIN_NOT_ALLOWED`, `CROSS_SITE_REQUEST_BLOCKED` |
| 402 | Thanh toán bị từ chối | `CARD_DECLINED`, `INSUFFICIENT_FUNDS`, `PAYMENT_METHOD_INVALID`, `PAYMENT_CANCELED` (worker đã hủy lần thanh toán kẹt) |
| 404 | Không có, **hoặc có nhưng không được biết** | `ORDER_NOT_FOUND` (đơn người khác), `TICKET_TYPE_NOT_FOUND` (sự kiện nháp) |
| 409 | Xung đột trạng thái hiện tại | `EMAIL_TAKEN`, `SOLD_OUT`, `TOO_MANY_ACTIVE_HOLDS`, `EVENT_ALREADY_STARTED`, `ORDER_ALREADY_PAID`, `ORDER_EXPIRED`, `PAYMENT_IN_PROGRESS` |
| 415 | Body không phải JSON | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | Hiểu yêu cầu nhưng mâu thuẫn | `IDEMPOTENCY_KEY_REUSED` |
| 500 | Lỗi bất ngờ | `INTERNAL_ERROR` |
| 503 | Tạm thời không phục vụ được: DB chết, hoặc câu lệnh bị hủy vì quá giới hạn thời gian (kèm `Retry-After`) | `/ready`, `SERVER_BUSY` |

**Nguyên tắc 404 thay cho 403:** khi việc trả 403 tự nó đã **xác nhận** tài nguyên tồn tại
(đơn của người khác, sự kiện nháp), trả 404 **giống hệt** trường hợp không tồn tại.

### 5.4 SQL
- Luôn có tham số `$1`. Mảng thì dùng `unnest($1::bigint[], $2::int[])` để chèn nhiều dòng trong 1 câu.
- **Kiểm tra và ghi trong cùng một câu** khi có thể (§6.1):
  `UPDATE … SET x = x + $2 WHERE id = $1 AND x + $2 <= limit RETURNING …`
- Dùng `RETURNING` để khỏi phải `SELECT` lại.
- `BIGINT` và `NUMERIC` được `db.ts` chuyển sang `number`, và báo lỗi nếu vượt `MAX_SAFE_INTEGER`.
  Mọi id nhận từ URL hoặc body phải có schema `maximum: Number.MAX_SAFE_INTEGER`.
- Nhiều câu ghi liên quan → **bắt buộc** `withTransaction`. Bên trong chỉ dùng `client`, không dùng `pool`.
- Viết kiểu cho dòng trả về: `client.query<{ id: number; name: string }>(…)`.

### 5.5 Route
```ts
const idSchema = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER } as const;

app.post<{ Body: { items: OrderItemInput[] } }>("/api/orders", {
  schema: { body: {
    type: "object", required: ["items"],
    additionalProperties: false,          // trường lạ (price, total...) bị BỎ, không tới được service
    properties: { items: { type: "array", minItems: 1, maxItems: 4, items: { ... } } },
  } },
}, async (request, reply) => {
  const userId = getUserId(request);      // 1. ai gọi
  /* 2. header đặc biệt */                 // 3. gọi service
  const { order, replayed } = await createHeldOrder({ userId, idempotencyKey: key, items: request.body.items });
  return reply.code(replayed ? 200 : 201).send({ order });   // 4. chọn mã HTTP
});
```
- Mọi giới hạn số (`minItems`, `maximum`…) đặt ngay trong schema, để chặn trước khi chạm code.
- **Mọi route phải có `schema.response`** (DTO ra) cho từng mã thành công, cộng `...errorResponses` cho 4xx/5xx.
  Fastify chỉ gửi các trường đã khai báo -> trường nội bộ không lộ. Nhưng schema ra **không báo lỗi**
  khi thiếu trường hay sai kiểu, nên test phải kiểm tra **đúng tập trường** (`sortedKeys`, xem `contract.test.ts`).
- Schema dùng chung (`idSchema`, `idParamsSchema`, `moneySchema`, `dateTimeSchema`, `errorResponses`) lấy từ
  `api/src/schemas/common.ts`, không định nghĩa lại trong route. Kiểu TypeScript tương ứng vẫn viết tay.
- Hằng số dùng chung giữa route và service thì `export` từ service (vd `MAX_TICKETS_PER_ORDER`).

### 5.6 Migration
- Tên `NNN_mo_ta_ngan.sql` (3 chữ số, chữ thường, `_`). Không viết `BEGIN/COMMIT` (runner đã tự bọc transaction).
- Đặt tên constraint rõ ràng (`CONSTRAINT sold_not_over_total CHECK (...)`), vì code bắt lỗi theo tên
  (`isUniqueViolation(err, "uq_orders_user_idempotency")`).
- Mỗi bảng mới: tự trả lời **5 câu hỏi thiết kế** (§7.1) trước khi viết.
- Runner (`scripts/lib/migrator.ts`): advisory lock, bảng `schema_migrations`, checksum sha256
  (chuẩn hóa CRLF→LF, bỏ BOM), phát hiện file bị sửa, thiếu hoặc sai thứ tự.
- Bảng mới tự có quyền `SELECT/INSERT/UPDATE` cho `app` (nhờ `ALTER DEFAULT PRIVILEGES` trong 002).

### 5.7 Comment
- Tiếng Việt. Giải thích **vì sao** và **cái bẫy**, không diễn lại code.
- Khối quan trọng dùng khung `// ----` kèm đánh số ①②③ khớp với giải thích cho người dùng.
- Ví dụ tốt (trong `services/orders.ts`):
  ```ts
  // Bẫy "đếm rồi mới tạo": 10 request song song cùng đếm khi chưa ai COMMIT
  // -> tất cả thấy 0 -> tạo 10 đơn. Nên trước khi đếm phải lấy KHÓA THEO USER.
  ```

---

## 6. Các tình huống khó và cách tư duy để giải

Mỗi mục theo cùng khuôn: **Bối cảnh → Cách ngây thơ → Vì sao sai (dòng thời gian) → Giải pháp →
Bằng chứng (test) → Bài học tổng quát.** Khi gặp vấn đề mới, hãy tự đi qua đúng khuôn này.

### 6.1 Bán quá số vé (100 người tranh 10 vé)
**Bối cảnh:** còn 1 vé, nhiều người bấm mua cùng lúc.

**Cách ngây thơ:**
```ts
const { rows } = await pool.query("SELECT total_qty - sold_qty AS left FROM ticket_types WHERE id=$1", [id]);
if (rows[0].left >= qty) await pool.query("UPDATE ticket_types SET sold_qty = sold_qty + $2 WHERE id=$1", [id, qty]);
```
**Vì sao sai:**
```
t1  A: SELECT → còn 1          B: SELECT → còn 1
t2  A: 1 >= 1 → UPDATE         B: 1 >= 1 → UPDATE
→ bán 2 vé khi chỉ còn 1
```
**Giải pháp:** gộp kiểm tra và ghi vào **một câu**:
```sql
UPDATE ticket_types tt SET sold_qty = tt.sold_qty + $2
  FROM events e
 WHERE tt.id = $1 AND e.id = tt.event_id AND e.status = 'on_sale'
   AND tt.price IS NOT NULL
   AND tt.sold_qty + $2 <= tt.total_qty
RETURNING tt.id, tt.name, tt.price, tt.event_id
```
Postgres khóa dòng khi `UPDATE`. B phải **chờ** A commit, rồi (ở mức READ COMMITTED) **đánh giá lại
`WHERE` trên dữ liệu mới**, thấy hết vé và trả 0 dòng. 0 dòng thì gọi `explainReserveFailure` để chọn 404 hay 409.

**Lớp phòng thủ thứ hai:** `CHECK (sold_qty <= total_qty)` trong DB. Phá thử bằng cách bỏ điều kiện
trong `WHERE`: CHECK vẫn chặn được bán dư, nhưng API trả 500 thay vì 409. Vậy CHECK là lưới an toàn,
còn điều kiện `WHERE` mới cho ra hành vi đúng.

**Bằng chứng:** test "100 người cùng lúc tranh 10 vé" → đúng 10 × 201 và 90 × 409, `sold_qty = 10`.

**Bài học:** *hễ thấy "đọc → quyết định → ghi" trên dữ liệu dùng chung, hãy biến nó thành một câu
ghi có điều kiện.* Đây là khuôn quan trọng nhất của dự án.

### 6.2 Trừ vé oan khi một phần của đơn thất bại
**Bối cảnh:** đơn gồm 1 Gold + 1 Premium. Gold trừ được, Premium hết vé.

**Cách ngây thơ:** gọi `pool.query` lần lượt cho từng loại vé. Gold đã bị trừ thật, đơn thì không tạo được.

**Giải pháp:** `withTransaction`. Mọi `UPDATE` và `INSERT` của một đơn nằm trên **một kết nối**
giữa `BEGIN` và `COMMIT`. Bất kỳ `throw` nào cũng dẫn tới `ROLLBACK` toàn bộ.

**Cái bẫy kèm theo:** `pool.query("BEGIN")` rồi `pool.query("UPDATE…")` **không phải** transaction,
vì mỗi lần có thể mượn một kết nối khác nhau. Còn tệ hơn: kết nối đang mở `BEGIN` dở dang bị trả về pool,
và request sau chạy nhầm trong transaction của người khác. `withTransaction` giữ **một** client
và luôn `release` trong `finally`. Nếu `ROLLBACK` cũng lỗi thì `release(true)` để hủy hẳn kết nối hỏng.

**Bằng chứng:** test "một dòng hết vé → cả đơn bị hủy, dòng còn vé KHÔNG bị trừ oan".
Thêm bất biến chạy sau **mọi** test: `sold_qty` = tổng `order_items.qty`.

### 6.3 Deadlock khi hai đơn khóa nhiều loại vé
**Bối cảnh:** đơn A [Silver, Standard], đơn B [Standard, Silver] chạy cùng lúc.
```
t1  A khóa Silver          B khóa Standard
t2  A chờ Standard         B chờ Silver      → vòng chờ = DEADLOCK
```
Postgres phát hiện sau khoảng 1 giây và hủy một bên (lỗi `40P01`), khách nhận 500.

**Giải pháp:** `normalizeItems` **sắp xếp theo `ticket_type_id` tăng dần** trước khi khóa.
Mọi giao dịch khóa theo cùng một thứ tự toàn cục nên không thể có vòng chờ, chỉ có xếp hàng.

**Mở rộng:** khi có nhiều loại khóa, phải có **một thứ tự duy nhất cho tất cả**. Hiện tại:
**khóa user (advisory) → các dòng `ticket_types` theo id tăng dần.** Code mới nào cũng phải theo đúng thứ tự này.

**Bằng chứng:** test "100 đơn chéo thứ tự → toàn 201". Deadlock phụ thuộc thời điểm, nên test
không đảm bảo bắt được lần nào cũng như lần nào. Quy tắc sắp xếp phải được giữ bằng kỷ luật code và comment.

### 6.4 Chống tạo đơn trùng (Idempotency-Key)
**Bối cảnh:** mạng lag, khách bấm "Mua" 2 lần; hoặc client tự gửi lại khi hết thời gian chờ.

**Thiết kế gồm 6 thành phần:**
1. **Client tự sinh** mã (UUID) cho mỗi *ý định mua*.
2. Gửi lại thì **dùng lại đúng mã đó**.
3. Mã chỉ duy nhất **trong phạm vi một user**: `UNIQUE (user_id, idempotency_key)`.
   User khác dùng trùng chuỗi vẫn không ảnh hưởng nhau, và không dò được đơn của nhau.
4. **Vân tay yêu cầu** (`request_hash` = sha256 danh sách vé đã chuẩn hóa).
   Cùng mã nhưng khác nội dung thì trả **422**, không lặng lẽ trả đơn cũ.
5. Lưu mã **trong cùng transaction** với đơn. Hoặc có cả hai, hoặc không có gì.
6. (Sau này) mã có thời hạn và được dọn dẹp.

**Luồng 3 lớp:**
```
① đường nhanh: tìm đơn theo (user, key) → có thì replay (200 hoặc 422)
② transaction: khóa user → KIỂM TRA LẠI key (request cùng mã có thể vừa commit) → tạo đơn
③ lưới an toàn: bắt lỗi 23505 trên uq_orders_user_idempotency → tìm đơn bên thắng → replay
```
**Vì sao cần ③ dù đã có ①:** hai request cùng mã đến cùng lúc thì cả hai đều qua ① (chưa thấy gì).
Chỉ ràng buộc `UNIQUE` của DB mới chặn tuyệt đối được. Bên thua đã `ROLLBACK`, nên số vé nó trừ cũng được hoàn lại.

**Phải chuẩn hóa trước khi băm:** `[Silver, Gold]` và `[Gold, Silver]` là cùng một yêu cầu, nên phải sắp xếp trước.

**Bằng chứng:** "20 request cùng mã song song → 1 × 201 + 19 × 200, `sold_qty` chỉ tăng một lần".

**Bài học:** *code kiểm tra để trả lời nhanh và thân thiện; DB giữ luật để đúng tuyệt đối.*

### 6.5 Bot giữ hết vé (giới hạn số đơn đang giữ mỗi người)
**Bối cảnh:** mỗi đơn tối đa 10 vé, nhưng đổi mã là tạo được đơn mới. Bot tạo 30 đơn và giữ sạch kho
mà không trả tiền (OWASP gọi là *denial of inventory*). Luật: mỗi user tối đa `N` đơn `held` chưa hết hạn
(`MAX_ACTIVE_HOLDS_PER_USER`, mặc định 2).

**Cách ngây thơ:** `SELECT count(*)` → nếu < N thì tạo đơn.

**Vì sao sai:**
```
t1  Req1..Req10 (cùng user, mỗi cái một mã) đều đếm → 0   (chưa ai COMMIT, nên không thấy nhau)
t2  tất cả 0 < 2 → tạo đơn            → 10 đơn
```
`UNIQUE` không giúp được vì đây là luật **đếm** ("tối đa N"), không phải luật **trùng**.
(Mẹo riêng cho N = 1: `UNIQUE` index một phần `ON orders(user_id) WHERE status='held'`.)

**Các phương án đã cân nhắc:**
| Cách | Ưu | Nhược | Chọn |
| --- | --- | --- | --- |
| A. Khóa theo user rồi mới đếm | Đơn giản, đúng, dùng ngay được | Các request của cùng user phải xếp hàng (chấp nhận được) | ✅ |
| B. Cột đếm `users.active_holds` + `UPDATE … WHERE active_holds < N` | Nhanh, cùng khuôn với §6.1 | Phải nhớ giảm đúng mọi chỗ đơn rời `held`; đơn hết hạn chỉ được trừ khi worker chạy | ✗ (phase 5 quyết giữ A) |
| C. Mức cô lập SERIALIZABLE | DB tự phát hiện | Phải tự thử lại khi gặp lỗi 40001, khó hiểu | ✗ |
| D. Rate limit (Redis, Nginx) | Chặn ở cửa | Chỉ là lớp bổ sung, không thay luật nghiệp vụ | Phase 6, 9 |

**Giải pháp (trong `reserveAndCreate`, theo thứ tự):**
```ts
await client.query("SELECT pg_advisory_xact_lock($1, hashint8($2::bigint))", [HOLD_LOCK_NAMESPACE, userId]);
// kiểm tra lại mã chống trùng SAU khi có khóa → có rồi thì return null → caller replay (200)
// đếm đơn held có expires_at > now() → >= limit thì throw AppError(409, "TOO_MANY_ACTIVE_HOLDS")
// rồi mới trừ vé (khóa dòng vé theo id tăng dần)
```
- Advisory lock dạng 2 số `(namespace, hash)` tự nhả khi COMMIT hoặc ROLLBACK. Không đụng khóa
  của migration runner (dạng 1 số). Hai user trùng hash chỉ phải chờ nhau, kết quả vẫn đúng.
- Đếm `expires_at > now()` nên đơn quá hạn không bị tính, dù worker phase 4 chưa chạy.
- Đặt kiểm tra **trước** khi trừ vé: request bị từ chối không khóa dòng vé nào.

**Cái bẫy chỉ nhìn ra khi nghĩ thêm một bước:** user đang giữ 1 đơn, bấm 10 lần **cùng mã**.
Request đầu tạo đơn thứ 2. Nếu không kiểm tra lại mã sau khi có khóa, 9 request còn lại đếm ra 2 và nhận
**409**, trong khi đúng ra phải là 200 kèm đơn vừa tạo. ⇒ Khi thêm một luật mới, **phải chạy lại trong đầu
mọi kịch bản của luật cũ** (idempotency) xem chúng còn đúng không.

**Bằng chứng:** 6 test. Quan trọng nhất là "10 request song song khác mã → 2 × 201 + 8 × 409" và
"đang giữ 1 đơn, 10 request cùng mã → 1 × 201 + 9 × 200". Phá thử: bỏ dòng khóa → `actual: 10, expected: 2`.

### 6.6 Không tin giá client và chụp giá lúc mua
- Client chỉ gửi `ticket_type_id` và `qty`. Schema đặt `additionalProperties: false`, nên `price` hay
  `total` gửi lên bị bỏ trước khi vào code. Giá lấy từ `RETURNING tt.price` trong chính câu trừ vé,
  nên giá và số lượng là **cùng một thời điểm**.
- `order_items.unit_price` lưu **giá lúc mua**. Ban tổ chức đổi giá sau đó thì đơn cũ không đổi
  (giống dòng hàng trong đơn Shopee, giá vé máy bay đã chốt, hóa đơn không sửa được).
- Chưa làm: chụp **tên** loại vé (đổi "Gold" thành "VIP" thì đơn cũ hiện tên mới).

### 6.7 IDOR: xem đơn của người khác
- `getOrderForUser(userId, orderId)` lọc `WHERE o.user_id = $1 AND o.id = $2`.
  **Không bao giờ** "tìm theo id rồi kiểm tra chủ".
- Đơn của người khác trả 404 **giống hệt từng byte** đơn không tồn tại. Có test so sánh hai body.
- Áp dụng cho **mọi** endpoint sau này (`/api/orders/:id/pay`, `/api/tickets`…).
- **Danh sách + con trỏ** (`listOrdersForUser`): `before` do client gửi, có thể là id đơn của người khác. Không cần kiểm tra
  con trỏ thuộc về ai, vì `user_id = $1` luôn nằm trong câu truy vấn. API danh sách **luôn** có `limit` với cận trên.
  Dùng con trỏ (`id < $2`), không `OFFSET`: đơn mới chen vào đầu không làm lặp hay sót đơn.
- **Thêm trường vào đơn phải sửa 2 chỗ:** `ORDER_SELECT` (xem, danh sách, gửi lại, thanh toán) và giá trị trả về của
  `reserveAndCreate` (đơn vừa tạo). `order-event.test.ts` so sánh mọi đường, lệch là đỏ.

### 6.8 CSRF và DNS rebinding (`security.ts`)
**CSRF:** trang `evil.example` tự gửi form tới API, và trình duyệt **tự đính kèm cookie** của nạn nhân.
Form HTML chỉ gửi được `text/plain`, urlencoded và multipart mà không cần preflight.
- ① Bỏ parser `text/plain` → chỉ nhận JSON → form giả JSON nhận 415.
- ② POST/PUT/PATCH/DELETE: `Sec-Fetch-Site: cross-site` → 403; có `Origin` mà không nằm trong
  `ALLOWED_ORIGINS` (kể cả `"null"`) → 403. Hai header này **trình duyệt tự gắn, JavaScript không sửa được**.
  Không có `Origin` (curl, server gọi server) thì cho qua, vì đó không phải trình duyệt nên không có cookie để mượn.
- Không bật CORS.

**DNS rebinding:** tên miền của kẻ xấu đổi DNS trỏ về `127.0.0.1`. Trình duyệt tưởng là cùng nguồn
nên cho trang độc đọc API trên máy nạn nhân. Nhưng trình duyệt vẫn gửi `Host: evil.example`.
- ③ `Host` phải nằm trong `ALLOWED_HOSTS` (so sánh chữ thường), nếu không thì 400.

Thứ tự trong `onRequest`: Host → (với method ghi) Sec-Fetch-Site → Origin. Chạy **trước** đọc body,
schema, xác thực và DB. Có test chứng minh 403 xảy ra trước 401.

### 6.9 Số quá lớn gây lỗi 500
`/api/events/9223372036854775808` vượt BIGINT của Postgres → lỗi DB → 500. Sửa: schema
`maximum: Number.MAX_SAFE_INTEGER` → 400 ngay ở cửa. **Bài học:** mọi đầu vào số phải có cả cận dưới
và cận trên. Đi tìm các giá trị biên (0, âm, rất lớn, chữ, rỗng) là việc phải làm cho mọi đầu vào.

### 6.10 Liveness và readiness
- `/health`: tiến trình còn sống không, **không** kiểm tra DB. Nếu có kiểm tra DB, khi DB chết
  hệ thống giám sát sẽ restart API liên tục, mà restart API không chữa được DB, lại còn gây thundering herd.
- `/ready`: `SELECT 1`. Lỗi thì trả 503 và ghi log, client không thấy chi tiết. Load balancer
  ngừng gửi khách tới, không restart.

### 6.11 Quyền tối thiểu cho user DB
- `app`: `SELECT/INSERT/UPDATE` trên bảng nghiệp vụ. Không có `DELETE/TRUNCATE/DROP/ALTER`,
  không có quyền gì trên `schema_migrations`. API bị chiếm thì kẻ tấn công cũng không xóa được dữ liệu.
- **Permission** (ai được làm gì, GRANT) và **constraint** (dữ liệu được phép trông như thế nào, CHECK)
  là hai lớp khác nhau, cần cả hai.
- Mật khẩu `app` đồng bộ mỗi lần `db:migrate`, dùng `escapeIdentifier` và `escapeLiteral` (không ghép chuỗi).
- Có test riêng (`db-permissions.test.ts`) chứng minh `app` **bị từ chối** khi làm những việc không được phép.

### 6.8b Sau Nginx: ai được nói "IP thật của khách là ..."
Mọi request đều do Nginx nối vào, nên API chỉ thấy IP của Nginx. Hỏng **âm thầm**: web vẫn chạy, chỉ lớp chống dò mật khẩu sai.

| Cấu hình | Hậu quả |
| --- | --- |
| Không tin ai | Mọi khách chung một IP: một kẻ phá là cả hệ thống bị 429 |
| Tin mọi người (`trustProxy: true`) | Kẻ xấu đổi `X-Forwarded-For` mỗi lần thử → thoát bộ đếm |
| **Chỉ tin IP của Nginx** (đang dùng) | Đúng từng khách |

Cần **cả hai nửa**: API chỉ tin `TRUSTED_PROXIES` (chỉ nhận IP cụ thể), **và** Nginx **ghi đè** header bằng `$remote_addr`
(không `$proxy_add_x_forwarded_for`). Nginx cũng xóa `X-Forwarded-Host/Proto`, `Forwarded` do client gửi.
Trong container, `127.0.0.1` là chính container: gọi API trên máy thật qua `host.docker.internal`, **không** mở API ra `0.0.0.0`.

### 6.12 Dữ liệu tăng mãi
`app` không có `DELETE` và đơn không bao giờ bị xóa. Hướng xử lý (khi cần): giữ đơn `paid` theo luật kế toán;
dọn đơn `expired` và `cancelled` sau một thời gian bằng **job riêng chạy bằng user DB riêng** chỉ có `DELETE`;
dùng index một phần (`idx_orders_held_expires … WHERE status='held'`, đã có); archive; chia bảng theo tháng;
bảng tổng hợp cho báo cáo. **Đừng tối ưu sớm:** 10 triệu đơn mới vào khoảng 10 GB.

### 6.13 Thanh toán: trừ tiền đúng MỘT lần (phase 3)
**Bối cảnh:** gọi cổng thanh toán là gọi ra **hệ thống bên ngoài**. Mạng có thể đứt **sau khi** ngân hàng
đã trừ tiền. DB của mình không thấy được chuyện đó.

**Ba loại kết quả, ba cách xử lý (đừng gộp làm hai):**
| Kết quả từ cổng | Nghĩa là | Xử lý |
| --- | --- | --- |
| `succeeded` | Đã trừ tiền | payment `succeeded` + đơn `paid` + xuất vé, **một** transaction |
| `failed` | Chắc chắn **không** trừ tiền | payment `failed`, đơn vẫn `held`, khách thử lại bằng mã **mới** → 402 |
| `GatewayUnavailableError` | **Không biết** | giữ `processing` → 202. **Tuyệt đối không** báo thất bại (khách bấm lại = trừ 2 lần) |

**Luồng 3 bước** (`services/payments.ts`):
```
1) TX ngắn: khóa đơn (FOR UPDATE) → KIỂM TRA LẠI MÃ → held và chưa hết hạn? → INSERT payment processing
2) NGOÀI TX: gateway.charge(idempotencyKey = "u<user>:<mã client>")   ← giữ nguyên khi thử lại
3) TX: UPDATE orders → paid (WHERE status = held)       → 0 dòng: DỪNG, chưa ghi gì
       UPDATE payments → succeeded (WHERE status = processing) → xuất vé
```
**Hai tầng chống trừ 2 lần:**
- Theo **khóa**: cổng nhớ `idempotencyKey`, gọi lại trả kết quả cũ (giống Stripe).
- Theo **đơn**: `uq_payments_order_active` ở DB. Hai request **khác** mã cùng trả một đơn: request sau
  bị chặn ở bước 1, **trước khi** gọi cổng → 409 `PAYMENT_IN_PROGRESS` / `ORDER_ALREADY_PAID`.

**Bẫy đã gặp khi viết (đã có test):**
- Quên **kiểm tra lại mã sau khi lấy khóa đơn** (bài học y hệt luồng giữ chỗ §6.4): request cùng mã chờ khóa,
  vào được thì đơn đã `paid` → trả nhầm 409 thay vì 200. Chỉ lộ khi chạy song song; bắt bằng test 20
  request cùng mã, **chạy ép nhiều lần** (bỏ dòng kiểm tra: đỏ 6/15 lần; có dòng đó: 0/30).
- `withTransaction` **COMMIT khi hàm trả về bình thường**, kể cả `return null`. Muốn "bỏ cuộc" giữa chừng
  thì return **trước** mọi lệnh ghi, hoặc **ném lỗi** để ROLLBACK.
- Mã 201 thuộc về request **tạo** payment, không phải request nào ghi kết quả vào DB trước.

**Đơn hết hạn trong lúc đang thanh toán:** bắt đầu trước hạn thì vẫn hoàn tất (tiền đã trừ → phải giao vé).
Hệ quả cho phase 4: worker **không được** nhả vé của đơn đang có payment `processing`.

**Đọc đơn kèm `latest_payment`** (7.3.3): nằm trong **cùng một câu SQL** với `orders.status` (`ORDER_SELECT`). Tách thành hai câu đọc
thì kết quả có thể được ghi đúng ở giữa → client thấy "đơn held + thanh toán succeeded". Có test hỏi liên tục trong lúc trả tiền.

**Ports & Adapters:** service chỉ biết `PaymentGateway`. Thêm cổng thật = thêm adapter + một nhánh trong
`payments/index.ts`. Adapter phải phân biệt "thất bại" với "không biết", và gửi `idempotencyKey` sang cổng.

### 6.14 Đối soát payment kẹt `processing` (phase 4)
**Bối cảnh:** payment `processing` = server **không biết** tiền đã bị trừ chưa (mất câu trả lời, server sập
giữa chừng). Khách bấm lại cùng mã thì tự chữa (§6.13), nhưng khách có thể đã bỏ đi. Từ DB không phân biệt
được "chưa trừ" với "đã trừ": phải **hỏi bên giữ tiền**.

**Cách ngây thơ:** worker `retrieve(key)`; cổng nói "chưa từng nhận" → ghi `failed`.

**Vì sao sai (dòng thời gian):**
```
t1  Worker: retrieve(u7:abc) → not_found          (lúc này đúng là chưa có gì)
t2  Khách bấm lại CÙNG mã → API: charge(u7:abc) → cổng TRỪ TIỀN
t3  Worker: UPDATE payments SET status='failed'   → tiền mất, payment failed, không có vé
```
"Chưa từng nhận" chỉ đúng **tại lúc hỏi**. Đây là "đọc → kiểm tra → ghi" xuyên qua hai hệ thống; khóa DB
của mình không chặn được lệnh charge đi thẳng tới cổng.

**Giải pháp:** gặp `not_found` thì gọi **`cancel(key)`**: cổng làm "kiểm tra + chốt" **nguyên tử ở phía nó**
(chưa trừ thì hủy, mọi charge sau bằng khóa đó bị từ chối `payment_canceled`). Chỉ một trong hai thắng:
charge tới trước → `cancel` trả `succeeded`; cancel tới trước → charge muộn nhận `failed`.
Bài học chung: **khi kết luận "không có" dựa trên hệ thống khác, phải đóng cửa ở chính hệ thống đó.**

**Luồng (`services/reconciliation.ts`):**
```
① Nhận việc: MỘT câu UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED), tự COMMIT
   check_attempts + 1, next_check_at = now() + 30s × 2^(lần trước) (tối đa 1 giờ)
   Lần đầu chỉ nhận payment cũ hơn RECONCILE_GRACE_MS (≥ 3 × timeout gọi cổng)
② NGOÀI transaction: retrieve → not_found thì cancel
③ succeeded / failed → recordGatewayResult (CHUNG với API) | processing / lỗi mạng → để nguyên, chờ lịch
```
- **Không giữ khóa khi gọi cổng**: `next_check_at` vừa là "giấy nhận việc", vừa là lịch hỏi lại, vừa là chỗ
  worker khác tiếp quản nếu worker này chết. Nhận trùng (lượt chạy quá lâu) vẫn đúng: `retrieve` chỉ đọc,
  `cancel` lặp lại cùng kết quả, mọi câu ghi có điều kiện `'processing'`.
- **Một hàm ghi kết quả** (`recordGatewayResult`) cho cả API và worker: luật "succeeded ⇒ đơn paid + vé"
  không bị chép hai nơi.
- Hỏi ≥ 10 lần chưa ra → `stuck` (log `error`). Tiền đã trừ mà đơn không còn `held` → `RefundRequiredError`,
  payment giữ `processing` (vẫn tính là "có thể đã trừ"), log `error` "CẦN HOÀN TIỀN". Chưa hoàn tiền tự động.
- Adapter HTTP: lỗi mạng, hết giờ, 5xx, **trả lời không hiểu được** → "không biết"; 4xx → lỗi lập trình.
  `not_found` đi bằng **200 + `{status:"not_found"}`**, không dùng HTTP 404 (404 cũng là "sai đường dẫn").

**Vì sao cổng giả phải là tiến trình riêng:** sổ của `FakeGateway` nằm trong bộ nhớ. API và worker là hai
tiến trình: mỗi bên tự tạo cổng giả thì worker thấy **sổ trống** → `not_found` → hủy/ghi failed cho payment
mà API đã trừ tiền. Test không lộ lỗi này (một tiến trình, một sổ).

**Bằng chứng:** `test/reconciliation.test.ts` (14 test), `test/http-gateway.test.ts` (9), thêm 10 test
`retrieve/cancel` trong `test/fake-gateway.test.ts`. Phá thử (đều đỏ, đã khôi phục):
- Tin `not_found` thay vì `cancel` → "đã trừ tiền nhưng payment failed" (3/3 lần).
- Bỏ khoảng chờ an toàn → test "payment còn mới" đỏ.
- Bỏ `FOR UPDATE SKIP LOCKED` khi nhận việc → 5 worker nhận 20 lần cho 15 payment (3/3 lần).
- Chèn `await` giữa kiểm tra và ghi sổ trong `FakeGateway.cancel` → trừ tiền mà kết quả là hủy.

### 6.15 Đăng ký tài khoản và lưu mật khẩu (phase 5)
**Tình huống:** hai request đăng ký `An@gmail.com` và `an@gmail.com` cùng lúc; khách đặt mật khẩu tiếng Việt
trên laptop rồi đăng nhập trên điện thoại; năm sau muốn tăng độ mạnh của hàm băm.

**Cách giải (`api/src/auth/password.ts`, `api/src/services/users.ts`, migration 006):**
- **Một nơi chuẩn hóa email** (`normalizeEmail`: trim + viết thường), dùng cho cả đăng ký và đăng nhập. DB có
  `CHECK email = lower(btrim(email))` làm lớp cuối, và **chỉ nhận ASCII** để `lower()` của JS và Postgres không lệch.
- **Không SELECT rồi INSERT.** INSERT thẳng, `UNIQUE (email)` phân xử, bắt `23505` + tên constraint → 409.
- **Chuẩn hóa Unicode NFKC** trước khi băm **và** trước khi đếm độ dài: "ệ" dựng sẵn và "e" + dấu ghép là một.
- **Băm ngoài transaction** (tốn ~100ms + nhiều MB RAM). Email trùng vẫn băm, để thời gian trả lời như nhau.
- **Chuỗi hash tự mô tả** `$scrypt$ln=15,r=8,p=3$muối$băm`: `verifyPassword` đọc tham số từ chuỗi, không từ config,
  nên đổi config không làm hỏng hash cũ; trả `needsRehash` để bước đăng nhập băm lại theo tham số mới.
  Hash hỏng hoặc thuật toán lạ → **ném lỗi** (500), không lặng lẽ trả "sai mật khẩu" (sẽ che sự cố).
- So sánh bằng `timingSafeEqual`. `maxmem` của `crypto.scrypt` mặc định 32 MiB, sát tham số mặc định → phải đặt.
- Tham số scrypt: production ép sàn OWASP, mọi môi trường có trần RAM 256 MiB; test dùng `ln=10` cho nhanh,
  có 1 test riêng chạy tham số thật.

**Bằng chứng:** `test/register.test.ts`, `test/password.test.ts`. Phá thử (đều đỏ, đã khôi phục): bỏ NFKC; bỏ viết
thường email; so sánh băm luôn đúng; bỏ bắt lỗi email trùng.

### 6.16 Phiên đăng nhập (phase 5 bước 2)
**Tình huống:** đăng xuất phải có hiệu lực ngay; lộ DB không được lộ phiên; kẻ xấu đo thời gian đăng nhập để biết
email nào có tài khoản; kẻ xấu cài sẵn mã phiên cho nạn nhân (session fixation).

**Cách giải (`api/src/auth/session.ts`, `authenticate` trong `services/users.ts`, migration 007):**
- Cookie chỉ chứa token ngẫu nhiên 32 byte; DB lưu **SHA-256** của token (token đủ ngẫu nhiên nên băm nhanh là đủ,
  scrypt chỉ cần cho mật khẩu do người đặt). `CHECK token_hash ~ '^[0-9a-f]{64}$'` chặn lỡ lưu token thật.
- Tra phiên: `token_hash` khớp + `revoked_at IS NULL` + `expires_at > now()` + `last_seen_at` trong `SESSION_IDLE_DAYS`.
  Hạn "không dùng" lấy từ config, không lưu trong DB. `last_seen_at` chỉ ghi khi đã cũ hơn 1 giờ (không ghi mỗi request).
- Đăng xuất = `UPDATE … SET revoked_at` (user `app` không có DELETE). Luôn 204. Là POST nên đi qua lớp CSRF.
- Đăng nhập: email lạ **vẫn băm** một hash mồi (tạo sẵn lúc khởi động) → cùng thời gian, cùng lỗi 401
  `INVALID_CREDENTIALS`. Luôn cấp token mới và thu hồi phiên cũ mà request đang mang. Hash tham số cũ thì băm lại
  (`UPDATE … WHERE password_hash = <hash cũ>` để không đè lên mật khẩu vừa đổi).
- Cookie `__Host-sid; HttpOnly; Secure; SameSite=Lax; Path=/`. Tiền tố `__Host-` buộc Secure và cấm Domain.
  Production cấm `SESSION_COOKIE_SECURE=false`.

**Bằng chứng:** `test/login.test.ts`. Phá thử (đều đỏ, đã khôi phục): bỏ băm mồi (test đo thời gian bắt được);
đăng nhập không thu hồi phiên cũ; bỏ `revoked_at IS NULL`; nới hạn không dùng; cookie không HttpOnly.

### 6.17 Danh tính chỉ đến từ phiên (phase 5 bước 3)
**Tình huống:** phase 2–4 dùng header `X-User-Id` do client tự khai: ai cũng giả làm người khác được.

**Cách giải:** route đơn hàng / thanh toán / vé gọi `requireUser(request)`; service vẫn nhận `userId` như cũ, nên
logic khóa, giới hạn, idempotency **không đổi** — chỉ đổi chỗ trả lời câu hỏi "ai đang gọi". Các luật tính theo
**tài khoản**, không theo phiên: 2 thiết bị gửi cùng `Idempotency-Key` → 1 đơn; giới hạn đơn giữ tính chung mọi thiết bị.
Khóa ngoại `fk_orders_user`, `fk_payments_user` (migration 008) là lớp thứ hai ở DB. Chèn đơn làm Postgres khóa
`FOR KEY SHARE` dòng `users`; khóa này không xung đột với `UPDATE users SET password_hash`, nên thứ tự khóa giữ nguyên.

**Test:** `test/helpers/auth.ts` (`asUser(7)`) ghi thẳng user + phiên vào DB rồi trả cookie (nhanh, không băm, không
gọi /login), nhưng cookie vẫn đi qua `requireUser` thật. Bẫy đã gặp: 20 request song song cùng tạo user 7 →
`ON CONFLICT (id)` vẫn lỗi vì va vào `uq_users_email` trước; phải dùng `ON CONFLICT DO NOTHING` không chỉ định ràng buộc.
`test/session-orders.test.ts` đi luồng thật đăng ký → đăng nhập → mua → trả tiền → đăng xuất.
Phá thử (đều đỏ, đã khôi phục): route lại tin `X-User-Id`; bỏ khóa ngoại orders → users.

### 6.18 Đổi mật khẩu phải đá MỌI phiên ra, kể cả phiên chen ngang (phase 5 bước 5a)
**Tình huống:** người ta đổi mật khẩu vì nghi bị lộ. Nếu chỉ "đổi hash rồi thu hồi các phiên đang có", vẫn còn khe:
đăng nhập là **kiểm tra mật khẩu → INSERT phiên** (đọc → kiểm tra → ghi). Kẻ biết mật khẩu cũ qua bước kiểm tra,
đúng lúc đó chủ thật đổi mật khẩu và thu hồi phiên, rồi INSERT của kẻ xấu mới chạy → phiên mới, sống, bằng mật khẩu cũ.

**Cách giải: phiên và mật khẩu liên kết bằng `session_version`** ("mã ổ khóa").
- `users.session_version` + `sessions.session_version` (migration 009). Tra phiên so hai mã; lệch = 401.
- Đổi mật khẩu / đăng xuất mọi nơi: `revokeAllSessionsInTx` tăng mã (thứ THẬT SỰ chặn) và đặt `revoked_at`
  (dấu vết điều tra). Không phải đi tìm từng phiên: phiên nào mang mã cũ, kể cả phiên chưa COMMIT lúc thu hồi, đều chết.
- Đăng nhập: `INSERT INTO sessions … SELECT u.session_version … FROM users u WHERE u.id = $1 AND u.password_hash = $hash`.
  Đổi mật khẩu COMMIT trước → hash khác → 0 dòng → 401. INSERT chạy trước → phiên mang mã cũ → chết khi mã tăng.
  Không cần khóa, vì mã được so ở MỌI request.
- Đổi mật khẩu: kiểm tra luật mật khẩu mới (rẻ) → kiểm tra mật khẩu hiện tại (403 nếu sai) → băm NGOÀI transaction →
  transaction: `UPDATE users … WHERE password_hash = <hash cũ>` (0 dòng → 409, chống 2 tab đè nhau) → tăng mã + thu hồi
  → cấp phiên mới cho máy đang dùng → ghi `email_outbox`. Thứ tự khóa: `users` → `sessions`.
- **Transactional outbox:** thư báo "mật khẩu vừa đổi" được INSERT cùng transaction, phase 7 mới gửi. Gửi email ngay trong
  request là gọi hệ thống ngoài giữa chừng (bài học §6.13): mail chậm làm hỏng đổi mật khẩu, hoặc đổi lỗi mà thư đã đi.

**Test:** `test/password-change.test.ts` (13 test). Khe chen ngang được dựng TẤT ĐỊNH bằng cách gọi thẳng
`authenticate()` → đổi mật khẩu → `createSession()`, và bằng cách chèn tay một phiên mã cũ với `revoked_at` NULL.
Phá thử (đều đỏ, đã khôi phục): bỏ `password_hash = <cũ>` khi đổi; bỏ kiểm tra hash khi tạo phiên; bỏ so mã khi tra phiên;
không tăng mã; không đặt `revoked_at`. Bẫy: chạy 2 file test **song song** trên cùng DB test cho ra hàng loạt đỏ giả,
luôn chạy với `--test-concurrency=1` như `npm test`.

**Bước 5b — `SESSION_REVOKED`:** phiên có thật nhưng `session_version` cũ hơn tài khoản → `401 SESSION_REVOKED`, câu chung
"thay đổi bảo mật trên tài khoản". Tự đăng xuất / hết hạn thì mã vẫn khớp → vẫn `UNAUTHENTICATED`. Câu SQL tra lý do chỉ
chạy khi phiên đã không hợp lệ, request bình thường không tốn thêm. Phá thử: `<` thành `<=` (tự đăng xuất cũng thành
REVOKED); bỏ tra lý do. Đều đỏ.

### 6.19 Chống dò mật khẩu (phase 5 bước 4)
**Tình huống:** kẻ xấu thử hàng nghìn mật khẩu cho một tài khoản, hoặc thử danh sách email + mật khẩu lộ từ trang khác
(credential stuffing). Khóa cứng tài khoản sau N lần sai thì chính kẻ xấu khóa được tài khoản của bất kỳ ai.

**Cách giải** (`api/src/auth/throttle.ts`, bảng `auth_attempts`): ba luật, đọc ngưỡng từ `AUTH_THROTTLE_*`.
- **A. Cặp (email + IP):** sai ≥ 5 (từ lần đúng gần nhất, trong 15 phút) → chờ 1s, 2s, 4s… (≤ 60s) sau lần sai cuối;
  sai ≥ 10 → khóa tạm 15 phút **chỉ với IP đó**. Chủ thật ở IP khác vẫn vào.
- **B. Theo IP:** sai trên ≥ 20 email khác nhau → chặn IP. Đăng ký ≥ 10 lần/IP → chặn (dò email qua 409).
- **C. Theo tài khoản:** ≥ 50 lần sai/giờ từ mọi IP → **không chặn**, log báo động + thư `suspicious_login_attempts`
  (tối đa 1 thư/giờ).
Đăng nhập và đổi mật khẩu dùng **chung** bộ đếm.

**Bốn quyết định:**
1. "Làm chậm" = trả `429` + `Retry-After` ngay. Server `sleep` thì mỗi request giữ tài nguyên vài giây: lớp phòng thủ
   thành công cụ DoS.
2. Kiểm tra chặn **trước** khi băm scrypt (bị chặn thì không tốn ~100ms CPU + 32 MiB).
3. **Ghi sổ trước, đếm sau:** INSERT `pending` → COUNT (tính cả `pending` của request khác) → vượt ngưỡng thì `blocked`.
   Đếm trước rồi mới ghi là "đọc → kiểm tra → ghi": 20 request cùng lúc cùng thấy "mới sai 0 lần" và cùng lọt.
   Lần bị chặn (`blocked`) không tính là lần sai, nên người thật bấm lại lúc bị chặn không bị kéo dài thời gian.
4. Đếm theo **email**, không theo user_id: email không tồn tại bị chặn y hệt email có thật, cùng câu, cùng `Retry-After`.

**IP:** IPv6 rút về dải `/64`; IPv4 bọc trong IPv6 (`::ffff:a.b.c.d`) rút về IPv4. Bẫy phase 8: sau reverse proxy,
`request.ip` là IP của proxy, còn IP thật nằm ở `X-Forwarded-For` mà **client tự điền được**. Chỉ bật `trustProxy`
của Fastify khi biết chắc có proxy phía trước, và chỉ tin đúng số tầng proxy đó.

**Test:** `test/throttle.test.ts` (13 test) dùng ngưỡng nhỏ trong `test/helpers/env-throttle.ts` (import NGAY SAU
`helpers/env.ts`, vì `env.ts` đặt ngưỡng rất cao cho các test khác cố tình đăng nhập sai liên tục). Thời gian trôi qua
được giả lập bằng cách lùi `created_at`, không ngủ thật. "Không băm khi bị chặn" được chứng minh bằng hash đúng định dạng
nhưng hỏng: kiểm tra mật khẩu thì ra 500, bị chặn thì ra 429. Phá thử (đều đỏ): không đếm `pending` (test 20 request
song song); tính `blocked` là lần sai; bỏ giới hạn 1 thư/giờ.

---

## 7. Bộ câu hỏi tự kiểm tra (checklist)

### 7.1 Năm câu hỏi khi tạo bảng mới
| # | Câu hỏi | Công cụ |
| --- | --- | --- |
| 1 | Cái gì **không được trùng**? | `UNIQUE` (có thể là index một phần) |
| 2 | Giá trị nào **không được sai**? | `NOT NULL`, `CHECK`, cặp ràng buộc (vd `paid` ⇔ `paid_at`) |
| 3 | Dòng này **phải trỏ tới** dòng nào có thật? Xóa dòng cha thì sao? | `REFERENCES` (hạn chế `CASCADE` với dữ liệu tiền bạc) |
| 4 | **Hay tìm theo** cột nào? | `INDEX`, index một phần theo trạng thái |
| 5 | Cái gì phải **giữ nguyên lịch sử**? | Chụp giá trị vào bảng giao dịch |

### 7.2 Phát hiện race condition
Đọc từng đoạn code ghi dữ liệu và hỏi:
1. Có đoạn **đọc → quyết định → ghi** trên dữ liệu người khác cũng ghi không?
2. Nếu 2 (hoặc 100) request chạy **đúng giữa** bước đọc và bước ghi thì sao? **Vẽ dòng thời gian.**
3. Sửa theo thứ tự ưu tiên:
   - Gộp thành **một câu ghi có điều kiện** (§6.1)?
   - Luật trùng → **UNIQUE** + bắt lỗi 23505 (§6.4)?
   - Luật đếm hay luật tổng hợp → **khóa** đúng phạm vi rồi mới đọc (§6.5)?
   - Hoặc SERIALIZABLE kèm thử lại.
4. Có khóa mới thì nó nằm ở đâu trong **thứ tự khóa toàn cục**? (§6.3)
5. Viết test `Promise.all` với số lượng đủ lớn (10–100) và kiểm tra **con số chính xác**, không chỉ "không lỗi".

### 7.3 Bảo mật cho mỗi endpoint mới
- [ ] Schema: kiểu, cận trên và dưới, `additionalProperties: false`, độ dài chuỗi.
- [ ] Ai được gọi? Dữ liệu có lọc theo `user_id` không? Tài nguyên của người khác trả 404?
- [ ] Có nhận giá trị mà server phải tự tính không (giá, tổng, trạng thái)?
- [ ] Method ghi có qua lớp chặn CSRF không? (tự động nếu dùng POST/PUT/PATCH/DELETE)
- [ ] GET có làm thay đổi dữ liệu không? (**không bao giờ được**)
- [ ] SQL có tham số? Có cần transaction? Có race (§7.2)?
- [ ] Lỗi có lộ thông tin nội bộ hoặc sự tồn tại của dữ liệu ẩn không?
- [ ] Có thể bị lạm dụng hàng loạt (bot, spam) không? Giới hạn ở đâu?
- [ ] User DB `app` có đủ quyền (và **chỉ đủ**) không?

### 7.4 Trước khi báo "xong"
- [ ] `npm run check` in "✔ Tất cả đạt." (ghi rõ con số test, vd 80/80)
- [ ] Đã phá thử dòng code then chốt và thấy test đỏ; đã khôi phục bằng sửa ngược, `git diff` sạch phần phá
- [ ] README / `.env.example` đã cập nhật
- [ ] `git status`: không có file lạ, không có `.env`
- [ ] Giải thích cho người dùng kèm câu hỏi thiết kế theo §1.4; **chưa commit nếu chưa được yêu cầu**

---

## 8. Kiểm thử: chứng minh chứ không phải hy vọng

- **Framework:** `node:test` + `app.inject()` (gửi request trong bộ nhớ, không cần mở cổng).
- **DB riêng** `ticket_seller_test`. `test/helpers/env.ts` **phải là import đầu tiên** trong mọi file test,
  vì nó đặt `POSTGRES_DB`, `NODE_ENV=test`, `ALLOWED_HOSTS=localhost:80` (`app.inject` gửi Host này),
  `ALLOWED_ORIGINS=https://ticket.example`, `MAX_ACTIVE_HOLDS_PER_USER=2` **trước khi** `config.ts` được đọc.
- `before`: tạo DB nếu chưa có, xóa schema, chạy migration. `beforeEach`: chạy `seed.sql`
  (TRUNCATE + dữ liệu mẫu). `afterEach`: kiểm tra bất biến `sold_qty`.
- `--test-concurrency=1`: các file test chạy lần lượt vì dùng chung một DB.
- Test ghi dữ liệu dùng `adminPool` để dựng tình huống (vd `setTotalQty`, giả lập đơn quá hạn).
- Mỗi test tự đặt `user` khác nhau khi cần tách biệt (7, 8, 500, 900, 1000+i…).

**Khuôn test race:**
```ts
const results = await Promise.all(Array.from({ length: 10 }, () => postOrder({ user: 900, items: gold(2) })));
const codes = results.map((r) => r.statusCode);
assert.equal(codes.filter((c) => c === 201).length, 2);   // con số CHÍNH XÁC
assert.equal(codes.filter((c) => c === 409).length, 8);
assert.equal(await soldQty(TT.rockGold), 4);                // kiểm tra cả DB, không chỉ HTTP
```

**Mutation testing bằng tay (bắt buộc với logic quan trọng):** tạm xóa hoặc comment dòng then chốt,
chạy test, phải thấy test đỏ, rồi khôi phục. Đã làm với: điều kiện `sold_qty + qty <= total_qty`,
việc bỏ parser `text/plain`, advisory lock theo user.

**Thiết kế test cẩn thận:** trước khi chạy test race, kiểm tra **dữ liệu đầu vào thật sự cho phép
kết quả mong đợi** (xem §9 lỗi số 1).

---

## 9. Những sai lầm đã mắc và bài học

| # | Sai lầm | Bài học |
| --- | --- | --- |
| 1 | Test "cùng mã" bằng tay dùng loại vé **đã hết** từ test trước → ra 15 × 409, tưởng code lỗi | Kiểm tra trạng thái dữ liệu trước khi kết luận. Nhận sai thẳng thắn với người dùng |
| 2 | `seed.sql` TRUNCATE thiếu `orders` → còn đơn mồ côi trỏ vào vé đã xóa | Có bảng mới thì rà lại mọi script dọn dữ liệu |
| 3 | Migration có BOM (do PowerShell ghi) → Postgres báo lỗi cú pháp | Đọc file SQL qua `readSqlFile` (bỏ BOM); checksum chuẩn hóa CRLF |
| 4 | Script in nguyên stack trace khi thiếu env | Bọc `main()` bằng try/catch, in một dòng `❌` dễ hiểu |
| 5 | Gợi ý "chạy db:migrate trước" hiện cả với lỗi không liên quan | Chỉ gợi ý khi đúng loại lỗi (`does not exist`) |
| 6 | id quá lớn → 500 | Mọi đầu vào số cần cận trên |
| 7 | API không chạy vì container Postgres đã tắt | Gặp lỗi kết nối thì kiểm tra `docker ps` trước |
| 8 | `setErrorHandler` đặt sau `register` thì plugin dùng handler mặc định | Trong Fastify, cài error handler **trước** khi register route |
| 9 | Khi thêm giới hạn đơn suýt làm hỏng idempotency (409 thay vì 200) | Thêm luật mới → chạy lại mọi kịch bản của luật cũ |
| 10 | PowerShell 5.1 đọc sai file `.ps1` tiếng Việt không có BOM | Script PowerShell có tiếng Việt thì lưu UTF-8 **có** BOM |
| 11 | 74 test đỏ hàng loạt vì Docker Desktop chưa bật sau khi khởi động lại máy | Lỗi kết nối ≠ lỗi code. `npm run check` kiểm tra Postgres trước và bỏ qua test khi DB tắt |
| 12 | Tài liệu tự mâu thuẫn: cấm đọc `.env` nhưng bắt quét mật khẩu thật; ghi "chưa commit" khi đã commit | Luật nào cần dữ liệu bí mật thì làm thành **script**. Không ghi trạng thái commit vào tài liệu, xem `git log` |
| 13 | Luồng thanh toán quên "kiểm tra lại mã sau khi lấy khóa" dù luồng giữ chỗ đã làm | Bài học về race lặp lại ở mọi luồng ghi có khóa. Test song song phải chạy **ép nhiều lần**; một lần xanh chưa đủ |
| 14 | Suýt commit nửa vời vì `return null` trong `withTransaction` vẫn COMMIT | Mọi lệnh ghi đặt **sau** các điểm "bỏ cuộc", hoặc ném lỗi để ROLLBACK |
| 15 | Cổng giả lưu sổ trong bộ nhớ, nhưng API và worker là **hai tiến trình** → worker sẽ thấy sổ trống | Thứ gì đóng vai "hệ thống bên ngoài" phải nằm ngoài các tiến trình của mình. Test một tiến trình không lộ được lỗi kiểu này: phải nghĩ về **cách chạy thật** |
| 16 | Kế hoạch đầu tiên định tin `not_found` của cổng sau một khoảng chờ | "Không có" chỉ đúng lúc hỏi. Muốn chốt "không có" trên hệ thống khác thì phải đóng cửa (`cancel`) ở chính hệ thống đó |

---

## 10. Lộ trình tiếp theo và bẫy đã thấy trước

### Đã xong: chặn mua vé sự kiện đã diễn ra
- `AND e.starts_at > now()` nằm **trong** câu UPDATE trừ vé (không SELECT kiểm tra riêng trước -> không có khe hở).
- `explainReserveFailure` xét theo thứ tự: không có / nháp / chưa giá -> 404 `TICKET_TYPE_NOT_FOUND`
  (nháp đã qua vẫn 404, không lộ), rồi đã diễn ra -> 409 `EVENT_ALREADY_STARTED`, rồi hết vé -> 409 `SOLD_OUT`.
- `GET /api/events` ẩn sự kiện đã qua; `GET /api/events/:id` **vẫn** trả chi tiết (người dùng chọn).
- Ngừng bán đúng lúc `starts_at`. Muốn đóng sớm hơn thì thêm cột `sales_end_at` (chưa có trong đặc tả).
- Seed dùng `now() + interval '30 days'`… nên không "hết hạn". Test đổi giờ bằng `UPDATE events SET starts_at`.
- Gửi lại cùng Idempotency-Key **sau** giờ bắt đầu vẫn trả 200 đơn cũ (đường nhanh chạy trước transaction).

### Đã xong: Phase 3 thanh toán giả lập, xuất vé
Xem §6.13. Quyết định: không có `pending` ở `orders`; bảng `payments` giữ trạng thái `processing`;
202 khi chưa biết kết quả; 402 khi bị từ chối; token kiểu Stripe; mã vé 128 bit base64url.

### Đã xong: Phase 4 worker nhả vé + đối soát
Xem §6.14 và `Design.md` §12 (phase 4). Ghi chú lúc lập kế hoạch giữ lại bên dưới để thấy cách suy nghĩ.
Còn mở (không bắt buộc): tự thử lại khi gặp `40P01`/`40001`; `statement_timeout`/`lock_timeout` cho kết nối
(nhất là worker); chỉ số "đơn quá hạn lâu nhất chưa được nhả" và "payment processing lâu nhất" để cảnh báo (phase 8).
Hoàn tiền tự động (`refund()`, trạng thái `refunded`): **phase 10**, khi có cổng thật.

#### (Kế hoạch ban đầu) Phase 4: worker nhả vé hết hạn
- Chọn đơn: `SELECT id FROM orders WHERE status='held' AND expires_at <= now() ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED`
  (nhiều worker không lấy trùng việc; dùng index một phần đã có).
- `UPDATE orders SET status='expired' WHERE id = ANY($1) AND status='held'` rồi trả `sold_qty`:
  **gom theo `ticket_type_id` và cập nhật theo id tăng dần** (đúng thứ tự khóa §6.3).
- Thanh toán và worker tranh nhau cùng một đơn: cả hai đều có điều kiện `status='held'`
  nên **chỉ một bên thắng**. Phải có test cho trường hợp này.
- Sửa bất biến trong test: `sold_qty` = tổng `qty` của các đơn `held` và `paid`.
- Lỗi deadlock (`40P01`) hoặc serialization (`40001`) lúc này có thể đáng để **thử lại tự động** vài lần.
- **Không nhả vé của đơn đang có payment `processing`** (luồng thanh toán phase 3: bắt đầu trả trước hạn
  thì vẫn hoàn tất). Điều kiện chọn đơn của worker phải loại các đơn này.
- **Đối soát (reconciliation):** payment kẹt `processing` quá N phút → hỏi lại cổng bằng đúng
  `idempotencyKey` (thêm `retrieve()` vào `PaymentGateway`) → ghi `succeeded`/`failed`.
  Cổng nói "chưa từng nhận" → `failed`, để đơn được nhả hoặc thử lại.
- **Hoàn tiền:** cổng đã trừ tiền nhưng đơn không còn `held` (service ném lỗi "CẦN HOÀN TIỀN").
  Cần `refund()` trong `PaymentGateway` và trạng thái `refunded` (migration mới).

### Phase 5: đăng nhập
- **Bước 0 (xong):** mọi kết nối của API và worker có `lock_timeout` / `statement_timeout` /
  `idle_in_transaction_session_timeout` (đọc từ env, `lock < statement` kiểm tra lúc khởi động). Lỗi `55P03` / `57014`
  → `isDbBusyError` → 503 `SERVER_BUSY`. Pool quản trị (migration) **không** bị giới hạn. Bẫy đã thấy khi phá thử:
  bỏ giới hạn thì test chờ khóa **treo** chứ không đỏ, nên `test/db-timeouts.test.ts` đặt `timeout: 15_000` cho mỗi test.
- Người dùng chọn (2026-12-09): **session ID** (bảng phiên trong Postgres, cookie chỉ chứa chuỗi ngẫu nhiên, DB lưu
  **bản băm** của nó) thay vì JWT; băm mật khẩu bằng **`crypto.scrypt`** (không cài thư viện), tham số mặc định
  N=2^15, r=8, p=3 (~32 MB). Yêu cầu: **không bó cứng**. Tham số scrypt nằm trong config, chuỗi hash lưu kèm
  phiên bản + tham số (đổi tham số về sau vẫn kiểm tra được hash cũ, đăng nhập thành công thì băm lại theo tham số mới).
  User `app` không có `DELETE` → đăng xuất = đặt `revoked_at`, không xóa dòng.
- Bảng `users` (email UNIQUE, chuyển chữ thường).
- Phiên: cookie `HttpOnly; Secure; SameSite=Lax`. Xóa `X-User-Id` (✅ bước 3).
- Migration 008: `orders.user_id`, `payments.user_id REFERENCES users(id)` (✅ bước 3).
- Người dùng chọn (2026-12-09): **đổi mật khẩu thì thu hồi MỌI phiên**, cấp phiên mới cho máy đang dùng; phải nhập
  mật khẩu hiện tại; `UPDATE users … WHERE password_hash = <hash cũ>` để 2 request đổi cùng lúc không đè nhau.
  (✅ bước 5a, kèm `session_version` và `email_outbox`, xem §6.18.)
- **Bước 4 chống dò mật khẩu** (✅ xong, §6.19) — người dùng chọn (2026-12-10): bảng ghi mọi lần thử (`auth_attempts`: tài khoản, email,
  IP, loại login/đổi mật khẩu, đúng/sai, thời điểm), đăng nhập và đổi mật khẩu **dùng chung bộ đếm**. Đếm theo cặp
  (tài khoản + IP): sai 5 lần / 15 phút → bắt chờ tăng dần; sai 10 lần → khóa tạm 15 phút **chỉ với IP đó**. Theo IP:
  sai trên quá nhiều tài khoản → chặn IP (credential stuffing). Theo tài khoản: tổng sai từ mọi IP vượt ngưỡng → log báo
  động + thư cảnh báo qua `email_outbox`. **Không khóa cứng** cả tài khoản. Đăng nhập đúng xóa bộ đếm của cặp đó.
  Bẫy: IP thật nằm sau proxy (`X-Forwarded-For` giả được) — chỉ tin header này khi biết chắc có proxy phía trước.
- Có thể chuyển giới hạn đơn sang cách B (cột đếm trong `users`).

### Phase 7 frontend (làm TRƯỚC Phase 6, người dùng chọn 2026-12-11)
- Kế hoạch đầy đủ: **`docs/FRONTEND_PLAN.md`**. Thứ tự bắt buộc: 7.1 user flow + cấu trúc nội dung → 7.2 wireframe +
  cây DOM + 5 trạng thái → 7.3 API còn thiếu → 7.4 Nginx → 7.5 lớp nền FE → 7.6 màn hình đầu tiên → các màn hình
  còn lại → 7.10 lab XSS → 7.11 header bảo mật → 7.12 email → 7.13 QR.
- Frontend **không** mang luật nghiệp vụ: giá, số vé, quyền vẫn do server quyết; kiểm tra form ở FE chỉ để báo lỗi sớm.
- Bẫy đã thấy trước: đặt API sau Nginx mà không bật proxy tin cậy → mọi request mang IP của Nginx → chống dò mật khẩu
  (đếm theo IP) khóa nhầm **mọi người**. Ngược lại tin `X-Forwarded-For` từ client → kẻ xấu đổi IP tùy ý.
- Bẫy: "quay lại trang đang dở" sau đăng nhập chỉ nhận đường dẫn nội bộ `#/...` (chống open redirect).
- Phòng lab XSS làm trên nhánh riêng `lab/...`, **không bao giờ merge vào `main`**.
- Các điểm chưa chốt (Nginx hay Fastify phục vụ trang, JS thuần hay build, ai viết DOM...): FRONTEND_PLAN.md §10, phải hỏi.

### Phase 6–9
- Redis: cache số vé còn lại (đường đọc), rate limit. Postgres vẫn là nguồn sự thật.
- Phase 7 SPA: hiển thị bằng `textContent`, **không** dùng `innerHTML` với dữ liệu người dùng; header CSP;
  thêm origin của frontend vào `ALLOWED_ORIGINS`. Người dùng muốn **tự viết DOM** và tự tấn công XSS
  để học, nên hướng dẫn chứ đừng làm hộ hết.
- Phase 8: Dockerfile (user không phải root), Nginx, HTTPS, `ALLOWED_HOSTS` là tên miền thật.
  **Xóa `AGENTS.md` và file playbook này** (hoặc ít nhất loại khỏi image), xem cảnh báo đầu file.
- CI: typecheck, test, `npm audit`, quét bí mật (gitleaks).

---

## 11. Lệnh thường dùng

```bash
# Postgres
docker compose up -d                    # chạy (lần đầu)
docker start ticket-postgres            # bật lại nếu container đã tắt
docker ps                               # kiểm tra đang chạy

# trong thư mục api/
npm run dev                             # chạy API, tự khởi động lại khi sửa
npm run fake-gateway                    # cổng thanh toán giả, tiến trình riêng (127.0.0.1:4010)
npm run worker                          # worker nền: nhả vé + đối soát (Ctrl+C tắt êm)
npm run check                           # MỌI bước kiểm tra: Postgres, typecheck, test, bí mật, git status
npm run check:secrets                   # chỉ quét mật khẩu thật trong thay đổi (OK / FOUND)
npm run typecheck                       # kiểm tra kiểu
npm test                                # toàn bộ test (DB ticket_seller_test)
npm run db:migrate                      # chạy migration mới + đồng bộ mật khẩu app
npm run db:seed                         # đổ lại dữ liệu mẫu (dev)
npm run db:reset                        # xóa sạch + migrate + seed (dev)

# Thử API bằng tay
curl http://127.0.0.1:3000/api/events
# Đăng nhập, rồi chép giá trị __Host-sid trong dòng Set-Cookie để dùng ở các lệnh sau
curl -i -X POST http://127.0.0.1:3000/api/auth/login -H "Content-Type: application/json" \
  -d '{"email":"an@example.com","password":"<mật khẩu của bạn>"}'
curl -X POST http://127.0.0.1:3000/api/orders \
  -H "Content-Type: application/json" -H "Cookie: __Host-sid=<token>" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"items":[{"ticket_type_id":2,"qty":2}]}'
```
Trên Windows: shell chính là PowerShell 5.1 (không có `&&`), có thể dùng Git Bash.
Docker Desktop có thể **không tự bật** sau khi khởi động lại máy: mở nó trước, rồi `docker start ticket-postgres`.
Đường dẫn repo có ký tự tiếng Việt, nên luôn đặt đường dẫn trong dấu nháy.

---

## 12. Thuật ngữ

| Thuật ngữ | Nghĩa ngắn |
| --- | --- |
| Transaction | Nhóm câu lệnh "hoặc tất cả, hoặc không gì cả" (BEGIN … COMMIT/ROLLBACK) |
| Row lock | `UPDATE` khóa dòng đó tới khi transaction kết thúc; người khác phải chờ |
| READ COMMITTED | Mức cô lập mặc định: chỉ thấy dữ liệu đã commit; `UPDATE` bị chờ sẽ đánh giá lại `WHERE` |
| Race condition | Kết quả sai khi các thao tác song song chen vào giữa nhau |
| Check-then-act | Kiểu race "kiểm tra rồi mới làm" có khoảng hở ở giữa |
| Deadlock | Hai bên giữ khóa và chờ khóa của nhau; Postgres hủy một bên (40P01) |
| Advisory lock | Khóa "ảo" do ứng dụng tự đặt tên; bản `_xact_` tự nhả cuối transaction |
| Idempotency | Gửi lại một yêu cầu nhiều lần cho cùng kết quả như gửi một lần |
| IDOR | Đổi id trong URL để xem hoặc sửa dữ liệu của người khác |
| CSRF | Trang lạ mượn trình duyệt (và cookie) của nạn nhân để gửi request ghi |
| DNS rebinding | Tên miền lạ trỏ về 127.0.0.1 để đọc dịch vụ nội bộ trên máy nạn nhân |
| Least privilege | Mỗi thành phần chỉ có đúng quyền nó cần |
| Fail fast | Cấu hình sai thì dừng ngay lúc khởi động, không chạy với trạng thái sai |
| Mutation test | Cố tình phá code để chắc chắn test phát hiện được |
| Invariant (bất biến) | Điều luôn phải đúng (vd `sold_qty` = tổng vé trong đơn) |
| Liveness / Readiness | "Còn sống?" (restart nếu không) / "Phục vụ được?" (ngừng gửi khách nếu không) |
| Snapshot giá | Chép giá vào đơn lúc mua, không tra lại bảng giá về sau |
