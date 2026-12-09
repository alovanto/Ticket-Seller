// Tầng HTTP cho tài khoản (phase 5): kiểm tra đầu vào, gọi service, đặt/xóa cookie, chọn mã trạng thái.
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import {
  clearSessionCookie,
  createSession,
  requireUser,
  revokeRequestSession,
  setSessionCookie,
} from "../auth/session.ts";
import { AppError } from "../errors.ts";
import { errorResponses } from "../schemas/common.ts";
import { userResponseSchema } from "../schemas/users.ts";
import { throttled } from "../auth/throttle.ts";
import {
  authenticate,
  changePassword,
  getDummyHash,
  logoutEverywhere,
  normalizeEmail,
  registerUser,
} from "../services/users.ts";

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

const changePasswordSchema = {
  type: "object",
  required: ["current_password", "new_password"],
  additionalProperties: false,
  properties: {
    current_password: { type: "string", minLength: 1, maxLength: 1024 },
    new_password: { type: "string", minLength: 1, maxLength: 1024 },
  },
} as const;

type ChangePasswordBody = { current_password: string; new_password: string };

// Luật C: một tài khoản bị thử sai quá nhiều lần từ mọi nơi. KHÔNG khóa (tránh kẻ xấu khóa tài khoản người khác),
// chỉ báo động cho người vận hành; thư cảnh báo cho chủ tài khoản đã được xếp vào email_outbox.
// Không ghi email vào log (dữ liệu cá nhân): request_id đủ để tra.
function alertManyFailures(request: FastifyRequest, email: string) {
  request.log.error({ email_domain: email.split("@")[1] }, "Tài khoản đang bị thử sai mật khẩu nhiều lần từ nhiều nơi");
}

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
      // Giới hạn số lần đăng ký mỗi IP: chặn dò hàng loạt "email nào đã có tài khoản" qua 409 EMAIL_TAKEN
      const user = await throttled({ kind: "register", email: normalizeEmail(request.body.email), ip: request.ip }, () =>
        registerUser(request.body),
      );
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
      const email = normalizeEmail(request.body.email);
      // Chống dò mật khẩu: bị chặn -> 429 NGAY, trước khi tốn công băm (xem auth/throttle.ts)
      const { user, token } = await throttled(
        { kind: "login", email, ip: request.ip, onAlert: () => alertManyFailures(request, email) },
        async () => {
          const { user, passwordHash } = await authenticate(request.body);
          const token = await createSession(user.id, passwordHash);
          // null = mật khẩu vừa bị đổi đúng lúc đang đăng nhập: mật khẩu vừa nhập đã không còn đúng
          if (!token) throw new AppError(401, "INVALID_CREDENTIALS", "Sai email hoặc mật khẩu");
          return { user, token };
        },
      );
      // Đang mang một phiên cũ (đăng nhập lại, hoặc cookie do kẻ xấu cài sẵn): thu hồi nó.
      // Luôn cấp token MỚI -> chống "session fixation".
      await revokeRequestSession(request);
      setSessionCookie(reply, token);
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
  // POST /api/auth/password — đổi mật khẩu. Đúng: 204 + Set-Cookie phiên MỚI (máy này vẫn đăng nhập),
  // mọi phiên khác (kể cả cookie cũ của chính máy này) chết ngay.
  // 400 mật khẩu mới sai luật / trùng cũ | 401 chưa đăng nhập | 403 INVALID_CURRENT_PASSWORD
  // | 409 PASSWORD_CHANGED_CONCURRENTLY (vừa đổi ở tab/máy khác)
  // Không cần Idempotency-Key: gửi lại lần 2 thì mật khẩu "hiện tại" đã đổi -> 403, không đổi 2 lần.
  // -------------------------------------------------------------------------
  app.post<{ Body: ChangePasswordBody }>(
    "/api/auth/password",
    { schema: { body: changePasswordSchema, response: { 204: { type: "null" }, ...errorResponses } } },
    async (request, reply) => {
      const { user } = await requireUser(request);
      // Sai mật khẩu hiện tại cũng là một lần dò mật khẩu: CHUNG bộ đếm với đăng nhập (cùng email + IP)
      const { token } = await throttled(
        {
          kind: "change_password",
          email: user.email,
          ip: request.ip,
          onAlert: () => alertManyFailures(request, user.email),
        },
        () =>
          changePassword({
            userId: user.id,
            currentPassword: request.body.current_password,
            newPassword: request.body.new_password,
          }),
      );
      // Dấu vết cho người vận hành; KHÔNG ghi mật khẩu hay token
      request.log.info({ user_id: user.id }, "Đã đổi mật khẩu, mọi phiên cũ bị vô hiệu");
      setSessionCookie(reply, token);
      return reply.code(204).send();
    },
  );

  // -------------------------------------------------------------------------
  // POST /api/auth/logout-all — đăng xuất MỌI thiết bị, kể cả máy này. 204 + xóa cookie | 401 chưa đăng nhập
  // -------------------------------------------------------------------------
  app.post(
    "/api/auth/logout-all",
    { schema: { response: { 204: { type: "null" }, ...errorResponses } } },
    async (request, reply) => {
      const { user } = await requireUser(request);
      await logoutEverywhere(user.id);
      request.log.info({ user_id: user.id }, "Đăng xuất mọi thiết bị");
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
