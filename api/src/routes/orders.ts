// Tầng HTTP cho đơn hàng: kiểm tra đầu vào, lấy danh tính, gọi service, chọn mã trạng thái.
import type { FastifyPluginAsync } from "fastify";
import { getUserId } from "../auth.ts";
import { AppError } from "../errors.ts";
import {
  dateTimeSchema,
  errorResponses,
  idParamsSchema,
  idSchema,
  moneySchema,
} from "../schemas/common.ts";
import {
  createHeldOrder,
  getOrderForUser,
  MAX_TICKETS_PER_ORDER,
  type OrderItemInput,
} from "../services/orders.ts";

// Idempotency-Key: 8–100 ký tự chữ/số/-/_ (một UUID là hợp lệ)
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;

// ---------------------------------------------------------------------------
// DTO RA của một đơn hàng. Trường nội bộ (request_hash, user_id, idempotency_key)
// KHÔNG có ở đây -> dù service lỡ trả về thì Fastify cũng không gửi ra client.
// ---------------------------------------------------------------------------
const orderSchema = {
  type: "object",
  required: ["id", "status", "total", "expires_at", "created_at", "items"],
  properties: {
    id: idSchema,
    status: { type: "string" },
    total: moneySchema,
    expires_at: dateTimeSchema,
    created_at: dateTimeSchema,
    items: {
      type: "array",
      items: {
        type: "object",
        required: ["ticket_type_id", "name", "qty", "unit_price"],
        properties: {
          ticket_type_id: idSchema,
          name: { type: "string" },
          qty: { type: "integer" },
          unit_price: moneySchema,
        },
      },
    },
  },
} as const;

const orderResponseSchema = {
  type: "object",
  required: ["order"],
  properties: { order: orderSchema },
} as const;

export const orderRoutes: FastifyPluginAsync = async (app) => {
  // -------------------------------------------------------------------------
  // POST /api/orders — giữ chỗ
  // Header:  X-User-Id (tạm), Idempotency-Key
  // Body:    { "items": [ { "ticket_type_id": 2, "qty": 2 } ] }
  // Trả:     201 đơn mới | 200 + Idempotent-Replayed: true (gửi lại cùng mã)
  // -------------------------------------------------------------------------
  app.post<{ Body: { items: OrderItemInput[] } }>(
    "/api/orders",
    {
      schema: {
        body: {
          type: "object",
          required: ["items"],
          // Trường lạ (vd "price", "total") bị BỎ ĐI, không bao giờ tới được service
          additionalProperties: false,
          properties: {
            items: {
              type: "array",
              minItems: 1,
              maxItems: 4, // tối đa 4 loại vé: Premium, Gold, Silver, Standard
              items: {
                type: "object",
                required: ["ticket_type_id", "qty"],
                additionalProperties: false,
                properties: {
                  ticket_type_id: idSchema,
                  qty: { type: "integer", minimum: 1, maximum: MAX_TICKETS_PER_ORDER },
                },
              },
            },
          },
        },
        // RA: 201 đơn mới, 200 gửi lại cùng Idempotency-Key -> cùng một hình dạng
        response: { 200: orderResponseSchema, 201: orderResponseSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const userId = getUserId(request);

      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(key)) {
        throw new AppError(
          400,
          "INVALID_IDEMPOTENCY_KEY",
          "Cần header Idempotency-Key gồm 8–100 ký tự chữ, số, '-' hoặc '_' (ví dụ một UUID)",
        );
      }

      const { order, replayed } = await createHeldOrder({
        userId,
        idempotencyKey: key,
        items: request.body.items,
      });

      if (replayed) reply.header("idempotent-replayed", "true");
      return reply.code(replayed ? 200 : 201).send({ order });
    },
  );

  // -------------------------------------------------------------------------
  // GET /api/orders/:id — xem đơn CỦA MÌNH
  // Đơn của người khác trả 404 giống hệt đơn không tồn tại (chống IDOR)
  // -------------------------------------------------------------------------
  app.get<{ Params: { id: number } }>(
    "/api/orders/:id",
    {
      schema: {
        params: idParamsSchema,
        response: { 200: orderResponseSchema, ...errorResponses },
      },
    },
    async (request) => {
      const userId = getUserId(request);
      const order = await getOrderForUser(userId, request.params.id);
      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng");
      }
      return { order };
    },
  );
};
