// Gửi một thao tác GHI (giữ chỗ, thanh toán) sao cho gửi lại không bị làm hai lần.
// Mất mạng thì không biết server đã làm hay chưa. Cách duy nhất an toàn: gửi lại CÙNG mã, server nhận ra
// mã cũ và trả lại kết quả cũ thay vì làm thêm lần nữa.
import { api, ApiError } from "./api.js";

const RETRY_DELAYS_MS = [1000, 3000];

/**
 * Nhớ mã của lần bấm gần nhất. Nội dung không đổi -> cùng mã (gửi lại). Nội dung đổi -> mã mới (ý định mới):
 * giữ mã cũ thì server trả 422, vì một mã không thể mang hai nội dung.
 */
export function createKeyring() {
  let lastContent = "";
  let key = "";
  return {
    /** @param {string} content */
    keyFor(content) {
      if (key === "" || content !== lastContent) {
        key = crypto.randomUUID();
        lastContent = content;
      }
      return key;
    },
    /** Bỏ mã đang nhớ: lần bấm sau là một ý định mới dù nội dung y hệt. */
    forget() {
      key = "";
    },
  };
}

/** Không biết server đã làm hay chưa, hoặc server nhờ thử lại. @param {unknown} error */
export function isUncertain(error) {
  return error instanceof ApiError && (error.code === "NETWORK_ERROR" || error.code === "SERVER_BUSY");
}

/**
 * Gửi, tự gửi lại vài lần bằng CÙNG mã và CÙNG nội dung khi không biết kết quả. Lỗi đã rõ (hết vé...) thì ném ra ngay.
 * @param {string} path
 * @param {{ body: unknown, idempotencyKey: string, signal: AbortSignal, onRetry: () => void }} options
 *   signal: rời trang thì không gửi LẠI nữa. Lần đang gửi dở thì không hủy: server có thể đã làm xong, cần biết kết quả
 */
export async function postUntilAnswered(path, { body, idempotencyKey, signal, onRetry }) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api.post(path, { body, idempotencyKey });
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt];
      if (!isUncertain(error) || delay === undefined || signal.aborted) throw error;
      onRetry();
      const asked = (/** @type {ApiError} */ (error).retryAfter ?? 0) * 1000;
      // Cộng thêm một khoảng ngẫu nhiên: server vừa sống lại thì không bị mọi người gửi lại cùng một lúc
      await wait(Math.max(delay, asked) + Math.random() * 500, signal);
      if (signal.aborted) throw error;
    }
  }
}

/** @param {number} ms @param {AbortSignal} signal @returns {Promise<void>} */
function wait(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}
