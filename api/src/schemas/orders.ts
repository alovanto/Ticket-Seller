// DTO RA liên quan tới đơn hàng: dùng chung cho route đơn hàng và route thanh toán.
import { dateTimeSchema, idSchema, moneySchema } from "./common.ts";

// ---------------------------------------------------------------------------
// DTO RA của một đơn hàng. Trường nội bộ (request_hash, user_id, idempotency_key)
// KHÔNG có ở đây -> dù service lỡ trả về thì Fastify cũng không gửi ra client.
// ---------------------------------------------------------------------------
export const orderSchema = {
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

export const orderResponseSchema = {
  type: "object",
  required: ["order"],
  properties: { order: orderSchema },
} as const;
