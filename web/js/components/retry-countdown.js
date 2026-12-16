/**
 * Bị chặn tạm (429): gọi onTick mỗi giây với số giây còn lại, hết giờ thì gọi onDone.
 * @param {number} seconds
 * @param {{ signal: AbortSignal, onTick: (left: number) => void, onDone: () => void }} options
 */
export function countDownRetry(seconds, { signal, onTick, onDone }) {
  // So với mốc thời gian, không trừ dần: tab ẩn thì trình duyệt làm chậm hẹn giờ, trừ dần sẽ đếm thiếu
  const until = performance.now() + seconds * 1000;
  const tick = () => {
    if (signal.aborted) return;
    const left = Math.ceil((until - performance.now()) / 1000);
    if (left <= 0) {
      onDone();
      return;
    }
    onTick(left);
    setTimeout(tick, 1000);
  };
  tick();
}
