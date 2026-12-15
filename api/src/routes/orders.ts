// Tầng HTTP cho đơn hàng: kiểm tra đầu vào, lấy danh tính, gọi service, chọn mã trạng thái.
import type { FastifyPluginAsync } from "fastify";
import { requireUser } from "../auth/session.ts";
import { requireIdempotencyKey } from "../idempotency.ts";
import { AppError } from "../errors.ts";
import { errorResponses, idParamsSchema, idSchema } from "../schemas/common.ts";
import { orderListResponseSchema, orderResponseSchema } from "../schemas/orders.ts";
import {
  createHeldOrder,
  getOrderForUser,
  listOrdersForUser,
  MAX_TICKETS_PER_ORDER,
  ORDERS_PAGE_DEFAULT,
  ORDERS_PAGE_MAX,
  type OrderItemInput,
} from "../services/orders.ts";


export const orderRoutes: FastifyPluginAsync = async (app) => {
  // -------------------------------------------------------------------------
  // POST /api/orders — giữ chỗ
  // Header:  cookie phiên (đăng nhập), Idempotency-Key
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
      const userId = (await requireUser(request)).user.id;

      const key = requireIdempotencyKey(request);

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
  // GET /api/orders?limit=20&before=<id> — danh sách đơn CỦA MÌNH, mới nhất trước
  // before = next_cursor của lần trước; bỏ trống = lấy từ đơn mới nhất
  // -------------------------------------------------------------------------
  app.get<{ Querystring: { limit: number; before?: number } }>(
    "/api/orders",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            limit: { type: "integer", minimum: 1, maximum: ORDERS_PAGE_MAX, default: ORDERS_PAGE_DEFAULT },
            before: idSchema,
          },
        },
        response: { 200: orderListResponseSchema, ...errorResponses },
      },
    },
    async (request) => {
      const userId = (await requireUser(request)).user.id;
      const { limit, before } = request.query;
      return listOrdersForUser(userId, { limit, before });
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
      const userId = (await requireUser(request)).user.id;
      const order = await getOrderForUser(userId, request.params.id);
      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng");
      }
      return { order };
    },
  );
};
