// Đơn của tôi: nơi tìm lại đơn đang giữ và kết quả thanh toán. Bản vẽ: docs/wireframes/06-don-va-ve-cua-toi.html
import { api } from "../api.js";
import { formatCountdown, secondsUntil } from "../clock.js";
import { el } from "../dom.js";
import { dateParts, formatDate, formatMoney } from "../format.js";
import { messageFor } from "../messages.js";
import { pollWhileVisible } from "../poll.js";
import { isSessionLost, loginUrl } from "../router.js";
import { orderFace } from "./order.js";

/** @typedef {import("./order.js").Order & { created_at: string }} Order */

const ASK_AGAIN_MS = 10_000;
const MORE = "Xem thêm đơn cũ hơn";

/**
 * Đơn -> câu trạng thái và nhãn nút. Dùng chung orderFace với trang thanh toán: hai trang không thể nói khác nhau.
 * @param {Pick<Order, "status" | "latest_payment" | "created_at">} order
 * @param {number} secondsLeft
 * @returns {{ status: string, action: string, pending: boolean }} pending: kết quả sẽ tự đổi, cần hỏi lại server
 */
export function orderSummary(order, secondsLeft) {
  switch (orderFace(order, secondsLeft === 0)) {
    case "waiting":
      return { status: `Đang giữ chỗ · còn ${formatCountdown(secondsLeft)}`, action: "Thanh toán tiếp", pending: false };
    case "confirming":
    case "late":
      return { status: "Đang xác nhận thanh toán", action: "Xem đơn", pending: true };
    case "checking": // hết giờ nhưng server chưa kết luận: không tự nói "hết hạn"
      return { status: "Đang kiểm tra đơn", action: "Xem đơn", pending: true };
    case "paid": {
      const at = `${formatDate(order.created_at)} ${dateParts(order.created_at).time}`;
      return { status: `Đã thanh toán · đặt lúc ${at}`, action: "Xem vé", pending: false };
    }
    case "expired":
      return { status: "Hết hạn · chưa bị trừ tiền", action: "Xem đơn", pending: false };
    default:
      return { status: "", action: "Xem đơn", pending: false };
  }
}

/** @param {import("../router.js").PageContext} context */
export async function ordersPage({ signal }) {
  /** @param {number | null} before @returns {Promise<{ orders: Order[], next_cursor: number | null }>} */
  const load = (before) => api.get(`/api/orders${before === null ? "" : `?before=${before}`}`, { signal });

  const first = await load(null);
  if (first.orders.length === 0) {
    return el("section", { class: "orders" },
      el("h1", null, "Đơn của tôi"),
      el("p", null, "Bạn chưa có đơn nào."),
      el("a", { href: "#/", class: "outline-link" }, "Xem sự kiện"));
  }

  /** @type {ReturnType<typeof orderRow>[]} */
  const rows = [];
  const list = el("ul", { class: "order-list" });
  /** @param {Order[]} orders */
  const append = (orders) => {
    for (const order of orders) {
      const row = orderRow(order);
      rows.push(row);
      list.append(row.node);
    }
  };
  append(first.orders);

  let cursor = first.next_cursor;
  let loading = false;
  const error = el("p", { class: "form-error", role: "alert" });
  const more = el("button", { type: "button", class: "secondary-button", onClick: loadMore }, MORE);
  const footer = el("div", { class: "load-more" }, error, more);

  async function loadMore() {
    if (loading) return;
    loading = true;
    error.textContent = "";
    more.textContent = "Đang tải…";
    try {
      const page = await load(cursor);
      const firstNew = rows.length;
      append(page.orders);
      cursor = page.next_cursor;
      rows[firstNew]?.link.focus(); // nút có thể sắp biến mất: người dùng bàn phím đi tiếp từ đơn mới hiện ra
      if (cursor === null) footer.remove();
    } catch (cause) {
      if (signal.aborted) return;
      if (isSessionLost(cause)) location.replace(loginUrl(location.hash));
      else error.textContent = `Chưa tải được đơn cũ hơn. ${messageFor(cause)}`;
    }
    loading = false;
    more.textContent = MORE;
  }

  // Chỉ hỏi lại đúng những đơn đang chờ kết quả (nhiều nhất vài đơn), không tải lại cả danh sách
  pollWhileVisible(async () => {
    try {
      await Promise.all(rows.filter((row) => row.isPending()).map(async (row) =>
        row.update((await api.get(`/api/orders/${row.id}`, { signal })).order)));
    } catch (cause) {
      if (!signal.aborted && isSessionLost(cause)) location.replace(loginUrl(location.hash));
      throw cause;
    }
  }, { delay: () => ASK_AGAIN_MS, signal });

  const tick = setInterval(() => { for (const row of rows) row.draw(); }, 500);
  signal.addEventListener("abort", () => clearInterval(tick));

  return el("section", { class: "orders" },
    el("div", { class: "page-title" }, el("h1", null, "Đơn của tôi"), el("span", null, "mới nhất trước")),
    list,
    cursor !== null && footer);
}

/** @param {Order} initial */
function orderRow(initial) {
  let order = initial;
  const count = order.items.reduce((sum, { qty }) => sum + qty, 0);
  const status = el("span", { class: "status" });
  const link = el("a", { href: `#/orders/${order.id}`, class: "outline-link" }); // CSS kéo vùng bấm ra cả hàng
  const summary = () => orderSummary(order, secondsUntil(order.expires_at));
  const draw = () => {
    const next = summary();
    if (status.textContent !== next.status) status.textContent = next.status;
    if (link.textContent !== next.action) link.textContent = next.action;
  };
  draw();
  return {
    id: order.id,
    node: el("li", null,
      el("b", null, order.event_name),
      el("span", null, `Đơn #${order.id} · ${count} vé · ${formatMoney(order.total)}`),
      status,
      link),
    link,
    draw,
    isPending: () => summary().pending,
    /** @param {Order} fresh */
    update(fresh) {
      order = fresh;
      draw();
    },
  };
}
