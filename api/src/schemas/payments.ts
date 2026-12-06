// DTO RA của thanh toán và vé.
// Cố tình KHÔNG có: provider_ref (mã giao dịch phía cổng, chỉ dùng nội bộ để đối soát),
// idempotency_key, request_hash, user_id.
import { dateTimeSchema, idSchema, moneySchema } from "./common.ts";
import { orderSchema } from "./orders.ts";

export const paymentSchema = {
  type: "object",
  required: ["id", "status", "amount", "currency", "provider", "failure_code", "created_at", "completed_at"],
  properties: {
    id: idSchema,
    status: { type: "string", enum: ["processing", "succeeded", "failed"] },
    amount: moneySchema,
    currency: { type: "string" },
    provider: { type: "string" },
    failure_code: { type: ["string", "null"] },
    created_at: dateTimeSchema,
    completed_at: { ...dateTimeSchema, type: ["string", "null"] },
  },
} as const;

export const ticketSchema = {
  type: "object",
  required: [
    "code",
    "status",
    "order_id",
    "ticket_type_id",
    "ticket_type_name",
    "event_id",
    "event_name",
    "venue",
    "starts_at",
    "issued_at",
  ],
  properties: {
    code: { type: "string" }, // mã in thành QR để vào cửa
    status: { type: "string", enum: ["issued", "checked_in"] },
    order_id: idSchema,
    ticket_type_id: idSchema,
    ticket_type_name: { type: "string" },
    event_id: idSchema,
    event_name: { type: "string" },
    venue: { type: "string" },
    starts_at: dateTimeSchema,
    issued_at: dateTimeSchema,
  },
} as const;

// Kết quả thanh toán: cùng MỘT hình dạng cho 200 / 201 / 202 -> client xử lý một kiểu
export const payResponseSchema = {
  type: "object",
  required: ["payment", "order", "tickets"],
  properties: {
    payment: paymentSchema,
    order: orderSchema,
    tickets: { type: "array", items: ticketSchema },
  },
} as const;
