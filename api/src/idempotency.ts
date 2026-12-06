import type { FastifyRequest } from "fastify";
import { AppError } from "./errors.ts";

// Idempotency-Key: 8–100 ký tự chữ/số/-/_ (một UUID là hợp lệ).
// Dùng chung cho MỌI thao tác ghi cần chống trùng (tạo đơn, thanh toán...), để luật giống hệt nhau.
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;

export function requireIdempotencyKey(request: FastifyRequest): string {
  const key = request.headers["idempotency-key"];
  if (typeof key !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new AppError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "Cần header Idempotency-Key gồm 8–100 ký tự chữ, số, '-' hoặc '_' (ví dụ một UUID)",
    );
  }
  return key;
}
