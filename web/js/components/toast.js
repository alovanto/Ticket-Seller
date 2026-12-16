// Thông báo nổi cho việc VỪA xảy ra. Thành công: tự ẩn sau 5 giây. Lỗi: ở lại tới khi người dùng đóng.
import { el } from "../dom.js";

const SUCCESS_MS = 5_000;

/** @param {string} message @param {{ error?: boolean }} [options] @returns {() => void} gọi để gỡ thông báo khi nó không còn đúng */
export function showToast(message, { error = false } = {}) {
  /** @type {HTMLDivElement} */
  const toast = el("div", { class: error ? "toast error" : "toast", role: error ? "alert" : null },
    el("span", null, message),
    el("button", { type: "button", "aria-label": "Đóng thông báo", onClick: () => toast.remove() }, "×"));
  document.getElementById("toasts")?.append(toast);
  if (!error) setTimeout(() => toast.remove(), SUCCESS_MS);
  return () => toast.remove();
}
