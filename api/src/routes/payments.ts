// Tầng HTTP cho thanh toán và vé: kiểm tra đầu vào, lấy danh tính, gọi service, chọn mã trạng thái.
// Cổng thanh toán được TRUYỀN VÀO (options.gateway), route không tự tạo -> test thay được bằng cổng giả.
import type { FastifyPluginAsync } from "fastify";
import { requireUser } from "../auth/session.ts";
import { requireIdempotencyKey } from "../idempotency.ts";
import type { PaymentGateway } from "../payments/gateway.ts";
import { errorResponses, idParamsSchema } from "../schemas/common.ts";
import { payResponseSchema, ticketSchema } from "../schemas/payments.ts";
import { payOrder } from "../services/payments.ts";
import { listTicketsForUser } from "../services/tickets.ts";

export const paymentRoutes: FastifyPluginAsync<{ gateway: PaymentGateway }> = async (app, { gateway }) => {
  // -------------------------------------------------------------------------
  // POST /api/orders/:id/pay — thanh toán đơn đang giữ chỗ
  // Header:  cookie phiên (đăng nhập), Idempotency-Key (mỗi lần bấm "Thanh toán" một mã; hỏi lại thì giữ mã)
  // Body:    { "payment_method": "pm_card_visa" }  ← TOKEN do cổng cấp, không bao giờ là số thẻ
  // Trả:     201 đã trả, có vé | 200 gửi lại cùng mã | 202 chưa rõ kết quả, hỏi lại bằng CÙNG mã
  //          402 thẻ bị từ chối (đơn vẫn giữ chỗ, thử lại bằng mã MỚI) | 409 / 404 / 422
  // -------------------------------------------------------------------------
  app.post<{ Params: { id: number }; Body: { payment_method: string } }>(
    "/api/orders/:id/pay",
    {
      schema: {
        params: idParamsSchema,
        body: {
          type: "object",
          required: ["payment_method"],
          additionalProperties: false, // gửi "amount" lên cũng bị bỏ: số tiền luôn lấy từ đơn
          properties: {
            payment_method: { type: "string", minLength: 1, maxLength: 100, pattern: "^[A-Za-z0-9_]+$" },
          },
        },
        response: {
          200: payResponseSchema,
          201: payResponseSchema,
          202: payResponseSchema,
          ...errorResponses,
        },
      },
    },
    async (request, reply) => {
      const userId = (await requireUser(request)).user.id;
      const idempotencyKey = requireIdempotencyKey(request);

      const outcome = await payOrder({
        gateway,
        userId,
        orderId: request.params.id,
        idempotencyKey,
        paymentMethod: request.body.payment_method,
      });

      if (outcome.replayed) reply.header("idempotent-replayed", "true");
      const status = outcome.result === "processing" ? 202 : outcome.replayed ? 200 : 201;
      return reply.code(status).send({ payment: outcome.payment, order: outcome.order, tickets: outcome.tickets });
    },
  );

  // -------------------------------------------------------------------------
  // GET /api/tickets — vé CỦA MÌNH (lọc theo người gọi, không nhận user id từ URL)
  // -------------------------------------------------------------------------
  app.get(
    "/api/tickets",
    {
      schema: {
        response: {
          200: {
            type: "object",
            required: ["tickets"],
            properties: { tickets: { type: "array", items: ticketSchema } },
          },
          ...errorResponses,
        },
      },
    },
    async (request) => {
      const userId = (await requireUser(request)).user.id;
      return { tickets: await listTicketsForUser(userId) };
    },
  );
};
