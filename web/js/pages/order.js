// Một đơn hàng. Bản vẽ: docs/wireframes/05-thanh-toan.html
// Chưa có: đồng hồ đếm ngược (việc 7.8.4), form thanh toán (7.8.5), tự hỏi lại khi đang xác nhận (7.8.6, 7.8.7).
import { api, ApiError } from "../api.js";
import { notFoundView } from "../components/status.js";
import { el } from "../dom.js";
import { dateParts, formatMoney } from "../format.js";

/**
 * @typedef {object} Order
 * @property {number} id
 * @property {string} status
 * @property {number} total
 * @property {string} expires_at
 * @property {number} event_id
 * @property {string} event_name
 * @property {{ status: string, failure_code: string | null } | null} latest_payment
 * @property {{ ticket_type_id: number, name: string, qty: number, unit_price: number }[]} items
 */

/** @param {import("../router.js").PageContext} context */
export async function orderPage({ params, signal }) {
  /** @type {Order} */
  let order;
  try {
    order = (await api.get(`/api/orders/${params.id}`, { signal })).order;
  } catch (error) {
    // Đơn của người khác cũng ra lỗi này: server cố ý không cho biết là nó có tồn tại
    if (error instanceof ApiError && error.code === "ORDER_NOT_FOUND") {
      return notFoundView("Không tìm thấy đơn hàng", "Đơn không tồn tại, hoặc thuộc về tài khoản khác.",
        { href: "#/orders", text: "Đơn của tôi" });
    }
    throw error;
  }

  return el("article", { class: "order" },
    statusSection(order),
    el("section", { "aria-label": "Nội dung đơn" },
      el("p", { class: "order-number" }, `Đơn #${order.id}`),
      el("h1", null, el("a", { href: `#/events/${order.event_id}` }, order.event_name)),
      el("ul", { class: "order-lines" }, order.items.map(({ name, qty, unit_price }) =>
        el("li", null, el("span", null, `${name} × ${qty}`), el("span", null, formatMoney(unit_price * qty))))),
      // Tổng lấy của server, không tự cộng: đây là số tiền sẽ bị trừ
      el("p", { class: "order-total" }, el("span", null, "Tổng"), el("b", null, formatMoney(order.total)))));
}

/**
 * Đơn đang ở bộ mặt nào. Chỉ dựa vào lời server, KHÔNG so giờ của máy khách: hết giờ mà thanh toán đang
 * được xác nhận thì vé vẫn được giữ, tự kết luận "hết hạn" là nói sai với người có thể đã bị trừ tiền.
 * @param {Pick<Order, "status" | "latest_payment">} order
 * @returns {"paid" | "expired" | "confirming" | "waiting" | "unknown"}
 */
export function orderFace({ status, latest_payment }) {
  if (status === "paid" || status === "expired") return status;
  if (status !== "held") return "unknown";
  return latest_payment?.status === "processing" ? "confirming" : "waiting";
}

/** @param {Order} order */
function statusSection(order) {
  const count = order.items.reduce((sum, { qty }) => sum + qty, 0);
  /** @param {string} title @param {string} hint @param {Node} [action] */
  const box = (title, hint, action) =>
    el("section", { class: "order-status", "aria-live": "polite" }, el("b", null, title), el("p", null, hint), action);

  switch (orderFace(order)) {
    case "paid":
      return box("Thanh toán thành công", `${count} vé đã được phát cho bạn.`,
        el("a", { href: "#/tickets", class: "outline-link" }, "Xem vé"));
    case "expired":
      return box("Giữ chỗ đã hết hạn", "Vé đã được trả lại. Bạn chưa bị trừ tiền.",
        el("a", { href: `#/events/${order.event_id}`, class: "outline-link" }, "Chọn lại vé"));
    case "confirming":
      return box("Đang xác nhận thanh toán…", "Có thể mất vài phút. Bạn có thể rời trang; kết quả sẽ có ở Đơn của tôi.");
    case "waiting":
      return box("Vé đang được giữ cho bạn",
        `Hết giờ lúc ${dateParts(order.expires_at).time}. Sau đó vé được trả lại cho người khác.`);
    default:
      return null; // trạng thái mới mà trang này chưa biết: im lặng còn hơn nói sai
  }
}
