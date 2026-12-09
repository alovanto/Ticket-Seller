// Tầng HTTP cho tài khoản (phase 5): kiểm tra đầu vào, gọi service, đặt/xóa cookie, chọn mã trạng thái.
import type { FastifyPluginAsync } from "fastify";
import {
  clearSessionCookie,
  createSession,
  requireUser,
  revokeRequestSession,
  setSessionCookie,
} from "../auth/session.ts";
import { errorResponses } from "../schemas/common.ts";
import { userResponseSchema } from "../schemas/users.ts";
import { authenticate, getDummyHash, registerUser } from "../services/users.ts";

// Email + mật khẩu: cận trên RỘNG hơn luật thật (service kiểm tra chính xác sau khi chuẩn hóa),
// chỉ để chặn chuỗi khổng lồ trước khi tốn công xử lý.
const credentialsSchema = {
  type: "object",
  required: ["email", "password"],
  additionalProperties: false, // trường lạ (vd "role": "organizer") bị BỎ, không tới được service
  properties: {
    email: { type: "string", minLength: 1, maxLength: 320 },
    password: { type: "string", minLength: 1, maxLength: 1024 },
  },
} as const;

type Credentials = { email: string; password: string };

export const authRoutes: FastifyPluginAsync = async (app) => {
  await getDummyHash(); // chuẩn bị sẵn, xem services/users.ts

  // -------------------------------------------------------------------------
  // POST /api/auth/register — tạo tài khoản (chưa tự đăng nhập: khách gọi /login sau đó)
  // Trả: 201 { user } | 400 email/mật khẩu không hợp lệ | 409 EMAIL_TAKEN
  // Không cần Idempotency-Key: email UNIQUE đã chặn tạo trùng.
  // -------------------------------------------------------------------------
  app.post<{ Body: Credentials }>(
    "/api/auth/register",
    { schema: { body: credentialsSchema, response: { 201: userResponseSchema, ...errorResponses } } },
    async (request, reply) => {
      const user = await registerUser(request.body);
      return reply.code(201).send({ user });
    },
  );

  // -------------------------------------------------------------------------
  // POST /api/auth/login — đúng: 200 { user } + Set-Cookie phiên mới | sai: 401 INVALID_CREDENTIALS
  // (sai email, sai mật khẩu, email không tồn tại: CÙNG một lỗi, cùng thời gian trả lời)
  // -------------------------------------------------------------------------
  app.post<{ Body: Credentials }>(
    "/api/auth/login",
    { schema: { body: credentialsSchema, response: { 200: userResponseSchema, ...errorResponses } } },
    async (request, reply) => {
      const user = await authenticate(request.body);
      // Đang mang một phiên cũ (đăng nhập lại, hoặc cookie do kẻ xấu cài sẵn): thu hồi nó.
      // Luôn cấp token MỚI -> chống "session fixation".
      await revokeRequestSession(request);
      setSessionCookie(reply, await createSession(user.id));
      return { user };
    },
  );

  // -------------------------------------------------------------------------
  // POST /api/auth/logout — thu hồi phiên hiện tại, xóa cookie. Luôn 204 (đăng xuất 2 lần vẫn ổn).
  // Là POST (không phải GET): trang lạ không thể đăng xuất khách chỉ bằng một thẻ <img src=...>.
  // -------------------------------------------------------------------------
  app.post(
    "/api/auth/logout",
    { schema: { response: { 204: { type: "null" }, ...errorResponses } } },
    async (request, reply) => {
      await revokeRequestSession(request);
      clearSessionCookie(reply);
      return reply.code(204).send();
    },
  );

  // -------------------------------------------------------------------------
  // GET /api/auth/me — "tôi là ai?" | 401 UNAUTHENTICATED khi chưa đăng nhập / phiên hết hạn
  // -------------------------------------------------------------------------
  app.get(
    "/api/auth/me",
    { schema: { response: { 200: userResponseSchema, ...errorResponses } } },
    async (request) => {
      const { user } = await requireUser(request);
      return { user };
    },
  );
};
