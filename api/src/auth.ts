import type { FastifyRequest } from "fastify";
import { AppError } from "./errors.ts";

// ⚠️ TẠM THỜI cho tới phase 5 (đăng nhập thật).
// Client tự khai "tôi là user số mấy" qua header X-User-Id. Ai cũng giả làm người
// khác được -> chỉ để phát triển phase 2–4. Trên production: từ chối luôn (fail closed).
export function getUserId(request: FastifyRequest): number {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Xác thực tạm bằng X-User-Id bị tắt trên production");
  }

  const raw = request.headers["x-user-id"];
  const valid = typeof raw === "string" && /^[1-9]\d{0,15}$/.test(raw) && Number.isSafeInteger(Number(raw));
  if (!valid) {
    throw new AppError(
      401,
      "UNAUTHENTICATED",
      "Thiếu hoặc sai header X-User-Id (tạm thời thay cho đăng nhập, phải là số nguyên dương)",
    );
  }
  return Number(raw);
}
