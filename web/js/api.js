// NƠI DUY NHẤT gọi fetch. Mọi kiểu hỏng (mất mạng, Nginx báo 502, lỗi nghiệp vụ) đều thành MỘT loại lỗi: ApiError.
import { noteServerTime } from "./clock.js";

// Cổng thanh toán có tối đa 10 giây để trả lời; chờ lâu hơn hẳn thế mới coi là mất liên lạc
const TIMEOUT_MS = 20_000;

export class ApiError extends Error {
  /**
   * @param {number} status 0 = không nhận được trả lời nào
   * @param {string} code
   * @param {{ requestId?: string | null, retryAfter?: number | null }} [extra]
   */
  constructor(status, code, extra = {}) {
    super(code); // KHÔNG mang câu chữ của server: câu hiển thị lấy từ messages.js theo code
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = extra.requestId ?? null;
    this.retryAfter = extra.retryAfter ?? null;
  }
}

/** @type {(error: ApiError) => void} */
let sessionLostHandler = () => {};
/** Đăng ký việc cần làm khi phiên không còn hợp lệ. @param {(error: ApiError) => void} handler */
export function onSessionLost(handler) {
  sessionLostHandler = handler;
}

/**
 * @typedef {object} RequestOptions
 * @property {unknown} [body]
 * @property {string} [idempotencyKey] mã chống trùng: gửi lại CÙNG một thao tác thì phải dùng lại cùng mã
 * @property {AbortSignal} [signal] hủy khi người dùng đã sang màn hình khác
 */

/**
 * @param {"GET" | "POST"} method
 * @param {string} path
 * @param {RequestOptions} [options]
 * @returns {Promise<any>}
 */
async function request(method, path, { body, idempotencyKey, signal } = {}) {
  // Chỉ gọi API của chính mình: cookie và dữ liệu không thể bị gửi tới nơi khác
  if (!/^\/api\/[^\\]*$/.test(path)) throw new Error(`Đường dẫn API không hợp lệ: ${path}`);
  /** @type {Record<string, string>} */
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  /** @type {Response} */
  let response;
  /** @type {any} */
  let data = null;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? null : JSON.stringify(body),
      credentials: "same-origin",
      redirect: "error", // API không bao giờ chuyển hướng
      cache: "no-store", // đơn hàng, vé là dữ liệu riêng: không để lại bản sao trên ổ đĩa
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    noteServerTime(response.headers.get("date"), Date.now());
    const isJson = response.headers.get("content-type")?.includes("application/json");
    if (isJson) data = await response.json();
  } catch (error) {
    if (signal?.aborted) throw error; // người dùng rời trang: router tự bỏ qua, không phải lỗi
    // KHÔNG BIẾT server đã xử lý hay chưa. Với request ghi: gửi lại bằng CÙNG idempotencyKey.
    throw new ApiError(0, "NETWORK_ERROR");
  }

  if (response.ok) return data;

  const retryAfter = Number(response.headers.get("retry-after"));
  const error = new ApiError(response.status, errorCode(response.status, data), {
    requestId: data?.error?.request_id ?? response.headers.get("x-request-id"),
    retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  });
  // 401 của form đăng nhập là INVALID_CREDENTIALS: gõ sai mật khẩu, không phải mất phiên
  if (error.code === "UNAUTHENTICATED" || error.code === "SESSION_REVOKED") sessionLostHandler(error);
  throw error;
}

/** @param {number} status @param {any} data @returns {string} */
function errorCode(status, data) {
  if (typeof data?.error?.code === "string") return data.error.code;
  // Không có body JSON = không phải API trả lời, mà là Nginx: API đang tắt hoặc quá chậm
  return status === 502 || status === 503 || status === 504 ? "NETWORK_ERROR" : "UNKNOWN_ERROR";
}

export const api = {
  /** @param {string} path @param {RequestOptions} [options] */
  get: (path, options) => request("GET", path, options),
  /** @param {string} path @param {RequestOptions} [options] */
  post: (path, options) => request("POST", path, options),
};
