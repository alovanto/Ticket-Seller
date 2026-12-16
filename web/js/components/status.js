// Các trạng thái dùng chung của vùng nội dung: đang tải, rỗng, lỗi.
import { el } from "../dom.js";
import { messageFor } from "../messages.js";

/** @param {{ heading?: boolean }} [options] heading: thêm khung xám cho tiêu đề, khi tiêu đề cũng phải chờ dữ liệu */
export function loadingView({ heading = false } = {}) {
  return el("div", { class: "state", "aria-busy": "true" },
    el("span", { class: "visually-hidden" }, "Đang tải…"),
    heading && el("div", { class: "skeleton heading" }),
    [1, 2, 3].map(() => el("div", { class: "skeleton" })));
}

/** @param {string} title @param {string} hint */
export function emptyView(title, hint) {
  return el("div", { class: "state" }, el("h1", null, title), el("p", null, hint));
}

/** Địa chỉ sai hoặc thứ cần xem không tồn tại: thử lại cũng vô ích, nên cho lối về. @param {string} title @param {string} hint @param {{ href: string, text: string }} [back] */
export function notFoundView(title, hint, back = { href: "#/", text: "Về trang sự kiện" }) {
  return el("div", { class: "state" },
    el("h1", null, title),
    el("p", null, hint),
    el("a", { href: back.href, role: "button" }, back.text));
}

/** @param {unknown} error @param {{ onRetry: () => unknown }} options */
export function errorView(error, { onRetry }) {
  const requestId = /** @type {{ requestId?: string | null }} */ (error ?? {}).requestId;
  return el("div", { class: "state", role: "alert" },
    el("h1", null, messageFor(error)),
    el("button", { type: "button", onClick: () => onRetry() }, "Thử lại"),
    // Khách đọc mã này cho người hỗ trợ -> tìm đúng dòng log
    requestId && el("p", { class: "request-id" }, `Mã yêu cầu: ${requestId}`));
}
