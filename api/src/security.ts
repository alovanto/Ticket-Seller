// Các lớp chặn chạy cho MỌI request, ngay khi request vừa tới (onRequest),
// TRƯỚC khi đọc body, kiểm tra schema hay chạm vào DB.
import type { FastifyInstance } from "fastify";
import { AppError } from "./errors.ts";

// Method thay đổi dữ liệu. GET/HEAD/OPTIONS không bao giờ được thay đổi dữ liệu.
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function registerRequestGuards(
  app: FastifyInstance,
  options: { allowedHosts: string[]; allowedOrigins: string[] },
): void {
  const allowedHosts = new Set(options.allowedHosts);
  const allowedOrigins = new Set(options.allowedOrigins);

  // -------------------------------------------------------------------------
  // ① CHỈ NHẬN JSON cho body. Fastify mặc định còn nhận text/plain — bỏ đi.
  //    Form HTML chỉ gửi được text/plain, x-www-form-urlencoded, multipart/form-data
  //    mà KHÔNG cần trình duyệt hỏi trước (preflight). Không nhận các loại đó ->
  //    trang lạ không thể dùng form tự submit để gửi body hợp lệ -> trả 415.
  // -------------------------------------------------------------------------
  app.removeContentTypeParser("text/plain");

  app.addHook("onRequest", async (request) => {
    // -----------------------------------------------------------------------
    // ② HOST phải nằm trong danh sách. Chống DNS rebinding: tên miền của kẻ xấu
    //    trỏ về 127.0.0.1 -> trình duyệt gửi kèm "Host: evil.example" -> chặn.
    // -----------------------------------------------------------------------
    const host = request.headers.host?.toLowerCase();
    if (!host || !allowedHosts.has(host)) {
      throw new AppError(400, "INVALID_HOST", "Host không được phép");
    }

    if (!UNSAFE_METHODS.has(request.method)) return;

    // -----------------------------------------------------------------------
    // ③ CHỐNG CSRF cho request GHI.
    //    Trình duyệt TỰ gắn 2 header này, JavaScript của trang web KHÔNG sửa được:
    //    - Sec-Fetch-Site: request đến từ đâu (same-origin / same-site / cross-site / none)
    //    - Origin: trang nào gửi request
    //    Không có cả hai (curl, server gọi server) -> không phải trình duyệt -> không
    //    có cookie nạn nhân để mượn -> cho qua (vẫn phải qua xác thực như thường).
    // -----------------------------------------------------------------------
    if (request.headers["sec-fetch-site"] === "cross-site") {
      throw new AppError(403, "CROSS_SITE_REQUEST_BLOCKED", "Không nhận request ghi dữ liệu từ trang web khác");
    }
    const origin = request.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin.toLowerCase())) {
      // Bao gồm cả Origin: null (trang mở từ file, iframe sandbox...)
      throw new AppError(403, "ORIGIN_NOT_ALLOWED", "Không nhận request ghi dữ liệu từ nguồn này");
    }
  });
}
