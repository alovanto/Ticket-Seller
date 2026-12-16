// Hỏi lại server theo chu kỳ, CHỈ khi người dùng đang nhìn tab này: 20 tab bị bỏ quên không tạo ra request nào.

/**
 * - Tab bị ẩn: ngừng. Quay lại tab: hỏi ngay một lần, rồi theo chu kỳ.
 * - Một lúc chỉ có MỘT lần hỏi: câu trả lời cũ không thể về sau và đè lên câu trả lời mới.
 * - Hỏi hỏng (mất mạng) thì thôi, lần sau hỏi tiếp: số trên màn hình vốn chỉ là gợi ý.
 * @param {() => Promise<unknown>} task
 * @param {{ delay: () => number, signal: AbortSignal }} options delay: được gọi lại trước MỖI lần chờ, để mỗi lần một khác
 */
export function pollWhileVisible(task, { delay, signal }) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  let running = false;

  const schedule = () => {
    clearTimeout(timer);
    if (!signal.aborted && document.visibilityState === "visible") timer = setTimeout(run, delay());
  };

  async function run() {
    if (running) return;
    running = true;
    clearTimeout(timer);
    try {
      await task();
    } catch (error) {
      if (!signal.aborted) console.warn("Không cập nhật được, sẽ thử lại sau", error);
    }
    running = false;
    schedule();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void run();
    else clearTimeout(timer);
  }, { signal });
  signal.addEventListener("abort", () => clearTimeout(timer));
  schedule();
}
