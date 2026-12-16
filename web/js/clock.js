// Giờ của SERVER, đoán từ header Date của mỗi câu trả lời. Đồng hồ máy khách có thể lệch vài phút:
// lấy thẳng nó để đếm ngược thì khách thấy "còn 3 phút" trong khi vé đã bị nhả.
// Chỉ dùng để HIỂN THỊ. Đơn hết hạn hay chưa luôn do server quyết định.

const JITTER_MS = 1000; // header Date chỉ chính xác tới giây: lệch ít hơn thế thì bỏ qua, kẻo đồng hồ giật tới giật lui
/** @type {number | null} */
let offset = null;

/**
 * @param {string | null} dateHeader
 * @param {number} receivedAt giờ máy khách lúc NHẬN trả lời. Không lấy lúc gửi: thanh toán có thể mất 10 giây,
 *   mà server chỉ đóng dấu giờ khi trả lời
 */
export function noteServerTime(dateHeader, receivedAt) {
  const serverTime = Date.parse(dateHeader ?? "");
  if (Number.isNaN(serverTime)) return;
  const fresh = serverTime + 500 - receivedAt; // 20:31:07 có thể là 07,0 tới 07,999: lấy giữa
  if (offset === null || Math.abs(fresh - offset) > JITTER_MS) offset = fresh;
}

/** Bây giờ là mấy giờ theo server (ms). */
export function serverNow() {
  return Date.now() + (offset ?? 0);
}

/** Số giây còn lại, làm tròn lên; 0 = đã hết giờ. @param {string} iso */
export function secondsUntil(iso) {
  return Math.max(0, Math.ceil((Date.parse(iso) - serverNow()) / 1000));
}

/** 522 -> "08:42" @param {number} seconds */
export function formatCountdown(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}
