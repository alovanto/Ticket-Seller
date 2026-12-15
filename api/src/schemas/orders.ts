// DTO RA liên quan tới đơn hàng: dùng chung cho route đơn hàng và route thanh toán.
import { dateTimeSchema, idSchema, moneySchema } from "./common.ts";

// ---------------------------------------------------------------------------
// DTO RA của một đơn hàng. Trường nội bộ (request_hash, user_id, idempotency_key)
// KHÔNG có ở đây -> dù service lỡ trả về thì Fastify cũng không gửi ra client.
// ---------------------------------------------------------------------------
export const orderSchema = {
  type: "object",
  required: ["id", "status", "total", "expires_at", "created_at", "event_id", "event_name", "latest_payment", "items"],
  properties: {
    id: idSchema,
    status: { type: "string" },
    total: moneySchema,
    expires_at: dateTimeSchema,
    created_at: dateTimeSchema,
    event_id: idSchema,
    event_name: { type: "string" },
    // Chỉ 2 trường client cần. KHÔNG có provider_ref, idempotency_key.
    // failure_code: mã chữ thường của cổng (card_declined), KHÁC mã lỗi 402 viết hoa (CARD_DECLINED).
    latest_payment: {
      type: ["object", "null"],
      required: ["status", "failure_code"],
      properties: {
        status: { type: "string", enum: ["processing", "succeeded", "failed"] },
        failure_code: { type: ["string", "null"] },
      },
    },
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

// "Đơn của tôi": next_cursor = giá trị gửi lại ở ?before= để lấy trang sau, null = hết đơn
export const orderListResponseSchema = {
  type: "object",
  required: ["orders", "next_cursor"],
  properties: {
    orders: { type: "array", items: orderSchema },
    next_cursor: { ...idSchema, type: ["integer", "null"] },
  },
} as const;

export const orderResponseSchema = {
  type: "object",
  required: ["order"],
  properties: { order: orderSchema },
} as const;
