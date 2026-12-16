// Đổi dữ liệu thô của API thành chữ cho người đọc. Hàm thuần: không chạm DOM, không gọi mạng.

const TIME_ZONE = "Asia/Ho_Chi_Minh"; // giờ diễn ra là giờ Việt Nam, dù người xem đang ở múi giờ nào
const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });
const parts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
});
/** @type {Record<string, string>} */
const WEEKDAYS = { Mon: "Thứ Hai", Tue: "Thứ Ba", Wed: "Thứ Tư", Thu: "Thứ Năm", Fri: "Thứ Sáu", Sat: "Thứ Bảy", Sun: "Chủ Nhật" };
/** @type {Record<string, string>} */
const WEEKDAYS_SHORT = { Mon: "Th 2", Tue: "Th 3", Wed: "Th 4", Thu: "Th 5", Fri: "Th 6", Sat: "Th 7", Sun: "CN" };

/** 1500000 -> "1.500.000 ₫" @param {number} vnd */
export function formatMoney(vnd) {
  return money.format(vnd);
}

/** Tách một thời điểm (chuỗi ISO, giờ UTC) thành các phần theo giờ Việt Nam. @param {string} iso */
export function dateParts(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error(`Thời điểm không hợp lệ: ${iso}`);
  const p = Object.fromEntries(parts.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    day: p.day ?? "", month: p.month ?? "", year: p.year ?? "",
    time: `${p.hour}:${p.minute}`,
    weekday: WEEKDAYS[p.weekday ?? ""] ?? "",
    weekdayShort: WEEKDAYS_SHORT[p.weekday ?? ""] ?? "",
  };
}

/** "08/01/2027" @param {string} iso */
export function formatDate(iso) {
  const { day, month, year } = dateParts(iso);
  return `${day}/${month}/${year}`;
}

/** "Thứ Sáu, 08/01/2027 · 20:00" @param {string} iso */
export function formatDateTime(iso) {
  const d = dateParts(iso);
  return `${d.weekday}, ${d.day}/${d.month}/${d.year} · ${d.time}`;
}
