// Ai đang đăng nhập. Chỉ để VẼ giao diện cho đúng: quyền thật luôn do server kiểm tra ở từng request,
// sửa biến này trong Console cũng không xem được đơn của ai.
import { api, ApiError } from "./api.js";

/** @typedef {{ id: number, email: string, created_at: string }} User */

/** undefined = chưa biết (chưa hỏi được server), null = khách @type {User | null | undefined} */
let user;
/** @type {Set<() => void>} */
const listeners = new Set();

export function getUser() {
  return user;
}

/** @param {User | null} next */
export function setUser(next) {
  user = next;
  for (const listener of listeners) listener();
}

/** @param {() => void} listener */
export function onUserChange(listener) {
  listeners.add(listener);
}

/** Hỏi server mình là ai. 401 = khách, là chuyện bình thường, không phải lỗi. @returns {Promise<User | null | undefined>} */
async function askServer() {
  try {
    return (await api.get("/api/auth/me")).user;
  } catch (error) {
    // Lỗi khác 401 (mất mạng): vẫn là "chưa biết". Màn hình đang mở tự báo lỗi của nó.
    return error instanceof ApiError && error.status === 401 ? null : undefined;
  }
}

/** Lần hỏi đang dở: ai gọi thêm thì chờ chung, không hỏi lần hai @type {Promise<void> | null} */
let asking = null;

/** Gọi ở mỗi lần đổi trang: chưa biết là ai thì hỏi (lại), biết rồi thì thôi. */
export async function ensureUser() {
  if (user !== undefined) return;
  asking ??= ask();
  await asking;
}

async function ask() {
  const answer = await askServer();
  asking = null;
  // Trong lúc chờ, người dùng có thể vừa đăng nhập xong: câu trả lời cũ "là khách" không được đè lên
  if (user === undefined && answer !== undefined) setUser(answer);
}
