// "VIÊN GẠCH" schema dùng chung cho mọi endpoint. Định nghĩa MỘT lần ở đây,
// mỗi route GHÉP các viên gạch thành hợp đồng vào/ra riêng của nó.
//
// Schema có 2 vai:
//  - Schema VÀO (params, body): Fastify KIỂM TRA, sai thì trả 400 trước khi chạm code.
//  - Schema RA (response): Fastify CHỈ GỬI các trường đã khai báo, trường thừa bị bỏ.
//    -> lỡ SELECT thừa cột hay quên lọc trường nội bộ thì vẫn không lộ ra client.
//    Lưu ý: schema ra KHÔNG báo lỗi khi sai kiểu, nên vẫn cần test kiểm tra hình dạng response.
//
// Kiểu TypeScript tương ứng vẫn viết tay ở route/service (chưa dùng TypeBox, xem Design.md §12).

// id trong URL/body: số nguyên dương, không vượt số an toàn của JavaScript
export const idSchema = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER } as const;

export const idParamsSchema = {
  type: "object",
  required: ["id"],
  properties: { id: idSchema },
} as const;

// Tiền: số nguyên VND (không có phần lẻ)
export const moneySchema = { type: "integer", minimum: 0 } as const;

// Thời điểm: pg trả về Date, Fastify đổi sang chuỗi ISO 8601 (giờ UTC, đuôi "Z")
export const dateTimeSchema = { type: "string", format: "date-time" } as const;

// ---------------------------------------------------------------------------
// Định dạng lỗi CHUNG cho mọi API: { error: { code, message, request_id } }
// request_id = mã tra cứu log của chính request này (cũng có ở header X-Request-Id)
// ---------------------------------------------------------------------------
export const errorResponseSchema = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message", "request_id"],
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        request_id: { type: "string" },
      },
    },
  },
} as const;

// Gắn vào response của MỌI route: mọi mã 4xx/5xx đều theo định dạng lỗi chung
export const errorResponses = {
  "4xx": errorResponseSchema,
  "5xx": errorResponseSchema,
} as const;
