// CỔNG THANH TOÁN GIẢ dạng DỊCH VỤ HTTP riêng (phase 4): bọc FakeGateway sau vài endpoint giống
// API của cổng thật. API và worker là 2 tiến trình khác nhau, cùng gọi vào đây qua mạng
// -> cùng nhìn thấy MỘT "sổ" của cổng, và gặp đúng các sự cố mạng như khi dùng cổng thật.
//
// Chỉ dùng khi dev/học: không có xác thực (cổng thật bắt buộc khóa API bí mật), chỉ nghe 127.0.0.1.
//
//   POST /v1/charges              trừ tiền          -> 200 ChargeResult
//   GET  /v1/charges/:key         hỏi lại (chỉ đọc) -> 200 LookupResult (kể cả not_found: xem bên dưới)
//   POST /v1/charges/:key/cancel  đóng cửa khóa     -> 200 ClosedResult
//
// "Không biết kết quả" (GatewayUnavailableError của FakeGateway) được dựng lại bằng cách CẮT KẾT NỐI,
// không trả lời gì: phía gọi nhận lỗi mạng, giống hệt mất câu trả lời trên đường về.
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { FakeGateway } from "./fake-gateway.ts";
import { GatewayRequestError, GatewayUnavailableError } from "./gateway.ts";

// Giống giới hạn trong FakeGateway; chặn sớm ở schema để body lạ không vào tới sổ
const keySchema = { type: "string", minLength: 8, maxLength: 200 } as const;
const keyParams = {
  type: "object",
  required: ["key"],
  additionalProperties: false,
  properties: { key: keySchema },
} as const;

export function buildFakeGatewayServer(gateway: FakeGateway, options: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  // Chuyển lỗi của FakeGateway thành "hành vi mạng" tương ứng
  async function answer(reply: FastifyReply, work: () => Promise<unknown>) {
    try {
      return reply.send(await work());
    } catch (err) {
      if (err instanceof GatewayUnavailableError) {
        // Cắt kết nối, không gửi gì: phía gọi không biết tiền đã bị trừ hay chưa
        reply.hijack();
        reply.raw.destroy();
        return reply;
      }
      if (err instanceof GatewayRequestError) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  }

  app.post<{
    Body: { idempotencyKey: string; amount: number; currency: string; paymentMethod: string; reference: string };
  }>(
    "/v1/charges",
    {
      schema: {
        body: {
          type: "object",
          required: ["idempotencyKey", "amount", "currency", "paymentMethod", "reference"],
          additionalProperties: false,
          properties: {
            idempotencyKey: keySchema,
            amount: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
            currency: { type: "string", pattern: "^[A-Z]{3}$" },
            paymentMethod: { type: "string", minLength: 1, maxLength: 100 },
            reference: { type: "string", minLength: 1, maxLength: 100 },
          },
        },
      },
    },
    (request, reply) => answer(reply, () => gateway.charge(request.body)),
  );

  // not_found được trả bằng 200 + { status: "not_found" }, KHÔNG dùng mã HTTP 404:
  // 404 cũng xuất hiện khi gọi SAI ĐƯỜNG DẪN (lỗi cấu hình). Nếu phía gọi hiểu 404 là "chưa từng nhận",
  // một lỗi gõ URL sẽ khiến worker kết luận sai rằng tiền chưa bị trừ.
  app.get<{ Params: { key: string } }>(
    "/v1/charges/:key",
    { schema: { params: keyParams } },
    (request, reply) => answer(reply, () => gateway.retrieve(request.params.key)),
  );

  app.post<{ Params: { key: string } }>(
    "/v1/charges/:key/cancel",
    { schema: { params: keyParams } },
    (request, reply) => answer(reply, () => gateway.cancel(request.params.key)),
  );

  return app;
}
