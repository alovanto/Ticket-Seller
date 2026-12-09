// DTO RA của tài khoản. password_hash KHÔNG có ở đây -> dù service lỡ trả về thì cũng không ra tới client.
import { dateTimeSchema, idSchema } from "./common.ts";

export const userSchema = {
  type: "object",
  required: ["id", "email", "created_at"],
  properties: {
    id: idSchema,
    email: { type: "string" },
    created_at: dateTimeSchema,
  },
} as const;

export const userResponseSchema = {
  type: "object",
  required: ["user"],
  properties: { user: userSchema },
} as const;
