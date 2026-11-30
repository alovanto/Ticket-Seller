// Tạo ứng dụng Fastify với đầy đủ route và bộ xử lý lỗi — nhưng KHÔNG mở cổng.
// index.ts gọi hàm này rồi listen(); test gọi hàm này rồi dùng app.inject()
// để gửi request ngay trong bộ nhớ, không cần bật server thật.
import Fastify, { type FastifyInstance } from "fastify";
import { config } from "./config.ts";
import { pool } from "./db.ts";
import { AppError } from "./errors.ts";
import { registerRequestGuards } from "./security.ts";
import { eventRoutes } from "./routes/events.ts";
import { orderRoutes } from "./routes/orders.ts";

export async function buildApp(options: { logger?: boolean } = {}): Promise<FastifyInstance> {
  // logger: true -> in log mỗi request (method, url, status, thời gian)
  const app = Fastify({ logger: options.logger ?? true });

  // Lớp chặn chạy đầu tiên cho mọi request: chỉ nhận JSON, kiểm tra Host, chống CSRF
  registerRequestGuards(app, config.security);

  // LIVENESS — "tiến trình Node còn chạy không?"
  // Cố tình KHÔNG kiểm tra DB: nếu DB sập mà /health báo lỗi, hệ thống giám sát
  // sẽ restart API liên tục, nhưng restart API không chữa được DB.
  app.get("/health", async () => {
    return { status: "ok", uptime: process.uptime() };
  });

  // READINESS — "có phục vụ khách được không?" (cần DB trả lời được)
  // Lỗi -> 503: báo tạm ngừng gửi khách vào, KHÔNG phải restart.
  app.get("/ready", async (request, reply) => {
    try {
      await pool.query("SELECT 1");
      return { status: "ready", db: "ok" };
    } catch (err) {
      // Chi tiết lỗi chỉ ghi log, không trả cho client
      request.log.warn({ err }, "Readiness: database không phản hồi");
      return reply.code(503).send({ status: "not_ready", db: "down" });
    }
  });

  // -------------------------------------------------------------------------
  // Mọi lỗi đều trả về CÙNG MỘT định dạng: { error: { code, message } }
  //
  // QUAN TRỌNG: phải đặt TRƯỚC app.register(...). Mỗi plugin Fastify chụp lại
  // bộ xử lý lỗi của cha ngay lúc được register; đặt sau thì route bên trong
  // plugin vẫn dùng bộ xử lý mặc định (và làm lộ chi tiết lỗi nội bộ).
  // -------------------------------------------------------------------------
  app.setErrorHandler((err: Error & { validation?: unknown; statusCode?: number; code?: string }, request, reply) => {
    // Lỗi nghiệp vụ có chủ đích (hết vé, trùng mã...) -> trả đúng mã và thông báo
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } });
    }

    // Body không phải JSON (text/plain, form...) -> 415
    if (err.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      return reply.code(415).send({
        error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Chỉ nhận body dạng application/json" },
      });
    }
    // Có Content-Type JSON nhưng nội dung không phải JSON hợp lệ -> 400
    if (err.code === "FST_ERR_CTP_INVALID_JSON_BODY" || err.code === "FST_ERR_CTP_EMPTY_JSON_BODY") {
      return reply.code(400).send({ error: { code: "INVALID_JSON", message: "Body không phải JSON hợp lệ" } });
    }

    // Dữ liệu gửi lên sai (vd: /api/events/abc) -> 400, nói rõ sai ở đâu
    if (err.validation) {
      return reply.code(400).send({
        error: { code: "VALIDATION_ERROR", message: err.message },
      });
    }

    // Lỗi bất ngờ (vd: mất kết nối DB) -> 500. Chi tiết CHỈ ghi vào log,
    // không gửi cho client vì có thể lộ tên bảng, câu SQL, cấu hình nội bộ.
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) {
      request.log.error(err);
      return reply.code(500).send({
        error: { code: "INTERNAL_ERROR", message: "Lỗi máy chủ, vui lòng thử lại sau" },
      });
    }
    return reply.code(status).send({ error: { code: "REQUEST_ERROR", message: err.message } });
  });

  // Gọi vào đường dẫn không tồn tại (vd: /api/abc)
  app.setNotFoundHandler((request, reply) => {
    return reply.code(404).send({
      error: { code: "ROUTE_NOT_FOUND", message: `Không có đường dẫn ${request.method} ${request.url}` },
    });
  });

  // Đăng ký route SAU khi đã cài bộ xử lý lỗi (xem giải thích ở trên)
  await app.register(eventRoutes);
  await app.register(orderRoutes);

  return app;
}
