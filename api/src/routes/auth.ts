// Tầng HTTP cho tài khoản (phase 5): kiểm tra đầu vào, gọi service, chọn mã trạng thái.
import type { FastifyPluginAsync } from "fastify";
import { errorResponses } from "../schemas/common.ts";
import { userResponseSchema } from "../schemas/users.ts";
import { registerUser } from "../services/users.ts";

export const authRoutes: FastifyPluginAsync = async (app) => {
  // -------------------------------------------------------------------------
  // POST /api/auth/register — tạo tài khoản
  // Body:  { "email": "an@gmail.com", "password": "mot cau dai de nho" }
  // Trả:   201 { user } | 400 email/mật khẩu không hợp lệ | 409 EMAIL_TAKEN
  // Không cần Idempotency-Key: email UNIQUE đã chặn tạo trùng.
  // -------------------------------------------------------------------------
  app.post<{ Body: { email: string; password: string } }>(
    "/api/auth/register",
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          additionalProperties: false, // trường lạ (vd "role": "organizer") bị BỎ, không tới được service
          properties: {
            // Cận trên RỘNG hơn luật thật (service kiểm tra chính xác sau khi chuẩn hóa), chỉ để chặn
            // chuỗi khổng lồ trước khi tốn công xử lý. Luật chi tiết nằm ở services/users.ts.
            email: { type: "string", minLength: 1, maxLength: 320 },
            password: { type: "string", minLength: 1, maxLength: 1024 },
          },
        },
        response: { 201: userResponseSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const user = await registerUser(request.body);
      return reply.code(201).send({ user });
    },
  );
};
