// Tạo ứng dụng Fastify với đầy đủ route và bộ xử lý lỗi — nhưng KHÔNG mở cổng.
// index.ts gọi hàm này rồi listen(); test gọi hàm này rồi dùng app.inject()
// để gửi request ngay trong bộ nhớ, không cần bật server thật.
import { randomUUID } from "node:crypto";
import fastifyCookie from "@fastify/cookie";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { config } from "./config.ts";
import { isDbBusyError, pool } from "./db.ts";
import { AppError } from "./errors.ts";
import { createPaymentGateway } from "./payments/index.ts";
import type { PaymentGateway } from "./payments/gateway.ts";
import { errorResponses } from "./schemas/common.ts";
import { registerRequestGuards } from "./security.ts";
import { authRoutes } from "./routes/auth.ts";
import { eventRoutes } from "./routes/events.ts";
import { orderRoutes } from "./routes/orders.ts";
import { paymentRoutes } from "./routes/payments.ts";

// Gợi ý khách chờ bao nhiêu giây trước khi thử lại khi DB bận (header Retry-After của 503)
const BUSY_RETRY_AFTER_SECONDS = 1;

// Body lỗi chung cho mọi API. MỌI lỗi đều đi qua hàm này (error handler + not found),
// nên không route nào quên được request_id.
function errorBody(request: FastifyRequest, code: string, message: string) {
  return { error: { code, message, request_id: request.id } };
}

export async function buildApp(
  options: {
    logger?: boolean;
    // Cổng thanh toán. Không truyền -> tạo theo cấu hình (.env). Test truyền cổng giả để
    // kiểm soát kết quả và đếm số lần bị trừ tiền (dependency injection).
    paymentGateway?: PaymentGateway;
  } = {},
): Promise<FastifyInstance> {
  // logger: true -> in log mỗi request (method, url, status, thời gian)
  const app = Fastify({
    logger: options.logger ?? true,
    // REQUEST ID: mã tra cứu của từng request (giống mã vận đơn).
    // UUID ngẫu nhiên -> không lặp lại kể cả khi server khởi động lại (khác "req-1" mặc định).
    // Fastify tự gắn id này vào MỌI dòng log của request (trường reqId).
    genReqId: () => randomUUID(),
    // KHÔNG nhận id do client gửi lên (header X-Request-Id/Request-Id): kẻ xấu có thể gửi id
    // giả, cực dài, hoặc có ký tự xuống dòng để làm bẩn log (log injection).
    // Phase 8: chỉ nhận id do Nginx (nguồn tin cậy) gửi vào, và vẫn kiểm tra định dạng.
    requestIdHeader: false,
    // IP THẬT của khách khi đứng sau Nginx. Mọi request đều do Nginx nối vào, nên không có dòng này thì
    // request.ip luôn là 127.0.0.1: cả thế giới chung một bộ đếm chống dò mật khẩu, một kẻ phá là mọi người bị chặn.
    // Chỉ tin X-Forwarded-For khi request đến từ proxy trong danh sách; từ nơi khác thì header bị bỏ qua.
    // KHÔNG BAO GIỜ đặt true (tin mọi người): kẻ xấu đổi IP giả mỗi lần thử là thoát bộ đếm.
    trustProxy: config.server.trustedProxies,
  });

  // Trả id cho client trên MỌI response (thành công, lỗi, 404...). onSend chạy ngay trước
  // khi gửi, kể cả với response do error handler tạo ra.
  // Khách báo lỗi kèm mã này -> tìm đúng dòng log: reqId = <mã>.
  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  // Lớp chặn chạy đầu tiên cho mọi request: chỉ nhận JSON, kiểm tra Host, chống CSRF
  registerRequestGuards(app, config.security);

  // Đọc header Cookie -> request.cookies; thêm reply.setCookie/clearCookie (phiên đăng nhập, phase 5).
  // Plugin chính thức của Fastify, ghim phiên bản chính xác trong package.json.
  await app.register(fastifyCookie);

  // LIVENESS — "tiến trình Node còn chạy không?"
  // Cố tình KHÔNG kiểm tra DB: nếu DB sập mà /health báo lỗi, hệ thống giám sát
  // sẽ restart API liên tục, nhưng restart API không chữa được DB.
  app.get("/health", {
    schema: {
      response: {
        200: {
          type: "object",
          required: ["status", "uptime"],
          properties: { status: { type: "string" }, uptime: { type: "number" } },
        },
        ...errorResponses,
      },
    },
  }, async () => {
    return { status: "ok", uptime: process.uptime() };
  });

  // READINESS — "có phục vụ khách được không?" (cần DB trả lời được)
  // Lỗi -> 503: báo tạm ngừng gửi khách vào, KHÔNG phải restart.
  const readySchema = {
    type: "object",
    required: ["status", "db"],
    properties: { status: { type: "string" }, db: { type: "string" } },
  } as const;
  app.get("/ready", {
    schema: { response: { 200: readySchema, 503: readySchema, ...errorResponses } },
  }, async (request, reply) => {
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
  // Mọi lỗi đều trả về CÙNG MỘT định dạng: { error: { code, message, request_id } }
  //
  // QUAN TRỌNG: phải đặt TRƯỚC app.register(...). Mỗi plugin Fastify chụp lại
  // bộ xử lý lỗi của cha ngay lúc được register; đặt sau thì route bên trong
  // plugin vẫn dùng bộ xử lý mặc định (và làm lộ chi tiết lỗi nội bộ).
  // -------------------------------------------------------------------------
  app.setErrorHandler((err: Error & { validation?: unknown; statusCode?: number; code?: string }, request, reply) => {
    // Lỗi nghiệp vụ có chủ đích (hết vé, trùng mã...) -> trả đúng mã và thông báo
    if (err instanceof AppError) {
      reply.headers(err.headers);
      return reply.code(err.statusCode).send(errorBody(request, err.code, err.message));
    }

    // Body không phải JSON (text/plain, form...) -> 415
    if (err.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      return reply.code(415).send(
        errorBody(request, "UNSUPPORTED_MEDIA_TYPE", "Chỉ nhận body dạng application/json"),
      );
    }
    // Có Content-Type JSON nhưng nội dung không phải JSON hợp lệ -> 400
    if (err.code === "FST_ERR_CTP_INVALID_JSON_BODY" || err.code === "FST_ERR_CTP_EMPTY_JSON_BODY") {
      return reply.code(400).send(errorBody(request, "INVALID_JSON", "Body không phải JSON hợp lệ"));
    }

    // Dữ liệu gửi lên sai (vd: /api/events/abc) -> 400, nói rõ sai ở đâu
    if (err.validation) {
      return reply.code(400).send(errorBody(request, "VALIDATION_ERROR", err.message));
    }

    // Postgres hủy câu lệnh vì chờ khóa / chạy quá lâu (config.dbTimeouts). Transaction đã ROLLBACK,
    // không ghi dở gì -> 503 + Retry-After: khách gửi lại CÙNG Idempotency-Key là an toàn.
    // Log warn (không phải error): bận nhất thời là chuyện bình thường; nhiều quá mới đáng báo động.
    if (isDbBusyError(err)) {
      request.log.warn({ err }, "DB bận: câu lệnh bị hủy vì quá giới hạn thời gian");
      reply.header("retry-after", String(BUSY_RETRY_AFTER_SECONDS));
      return reply.code(503).send(
        errorBody(request, "SERVER_BUSY", "Hệ thống đang bận, vui lòng thử lại sau giây lát"),
      );
    }

    // Lỗi bất ngờ (vd: mất kết nối DB) -> 500. Chi tiết CHỈ ghi vào log,
    // không gửi cho client vì có thể lộ tên bảng, câu SQL, cấu hình nội bộ.
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) {
      request.log.error(err);
      return reply.code(500).send(
        errorBody(request, "INTERNAL_ERROR", "Lỗi máy chủ, vui lòng thử lại sau"),
      );
    }
    return reply.code(status).send(errorBody(request, "REQUEST_ERROR", err.message));
  });

  // Gọi vào đường dẫn không tồn tại (vd: /api/abc)
  app.setNotFoundHandler((request, reply) => {
    return reply.code(404).send(
      errorBody(request, "ROUTE_NOT_FOUND", `Không có đường dẫn ${request.method} ${request.url}`),
    );
  });

  // Đăng ký route SAU khi đã cài bộ xử lý lỗi (xem giải thích ở trên)
  await app.register(authRoutes);
  await app.register(eventRoutes);
  await app.register(orderRoutes);
  await app.register(paymentRoutes, {
    gateway: options.paymentGateway ?? createPaymentGateway(config.payments),
  });

  return app;
}
