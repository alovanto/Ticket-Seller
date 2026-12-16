// Chi tiết sự kiện. Bản vẽ: docs/wireframes/03-chi-tiet-su-kien.html
// Mới có phần XEM. Chọn số lượng: việc 7.6.4. Giữ chỗ: việc 7.8.1.
import { api, ApiError } from "../api.js";
import { notFoundView } from "../components/status.js";
import { el } from "../dom.js";
import { formatDateTime, formatMoney } from "../format.js";

/** @typedef {{ id: number, name: string, price: number | null, available_qty: number }} TicketType */
/** @typedef {{ id: number, name: string, venue: string, starts_at: string, ticket_types: TicketType[] }} EventDetail */

// Còn ít hơn một đơn tối đa (10 vé) thì tô màu nhấn: có thể không đủ cho cả nhóm
const LOW_STOCK = 10;

/** @param {import("../router.js").PageContext} context */
export async function eventPage({ params, signal }) {
  /** @type {EventDetail} */
  let event;
  try {
    ({ event } = await api.get(`/api/events/${params.id}`, { signal }));
  } catch (error) {
    // Không có, hoặc còn là bản nháp: server cố ý trả lời giống hệt nhau. Lỗi khác để router vẽ kèm nút "Thử lại"
    if (error instanceof ApiError && error.code === "EVENT_NOT_FOUND") {
      return notFoundView("Không tìm thấy sự kiện", "Sự kiện có thể đã bị gỡ, hoặc địa chỉ bị sai.");
    }
    throw error;
  }

  return el("article", { class: "event" },
    el("a", { href: "#/", class: "back-link" }, "← Tất cả sự kiện"),
    el("h1", null, event.name),
    el("p", { class: "event-meta" },
      el("time", { datetime: event.starts_at }, el("b", null, formatDateTime(event.starts_at))),
      el("span", { class: "wide-only" }, " (giờ Việt Nam) · "),
      el("span", { class: "venue" }, event.venue)),
    event.ticket_types.length === 0
      ? el("p", { class: "no-tickets" }, "Chưa có loại vé nào được mở bán.")
      : ticketTable(event.ticket_types));
}

/** @param {TicketType[]} types */
function ticketTable(types) {
  return el("table", { class: "ticket-types" },
    el("thead", null, el("tr", null,
      ["Loại vé", "Giá", "Còn lại"].map((title) => el("th", { scope: "col" }, title)))),
    el("tbody", null, types.map((type) => {
      const stock = stockOf(type);
      return el("tr", { class: stock.state },
        el("th", { scope: "row" }, type.name),
        el("td", { class: "type-price" }, type.price === null ? "—" : formatMoney(type.price)),
        el("td", { class: "type-left" }, stock.text));
    })));
}

/**
 * Chưa có giá thì chưa mở bán, DÙ kho vẫn còn vé: phải xét giá trước số lượng.
 * @param {Pick<TicketType, "price" | "available_qty">} type
 * @returns {{ state: "closed" | "sold-out" | "low" | "open", text: string }}
 */
export function stockOf({ price, available_qty }) {
  if (price === null) return { state: "closed", text: "Chưa mở bán" };
  if (available_qty <= 0) return { state: "sold-out", text: "Hết vé" };
  return { state: available_qty < LOW_STOCK ? "low" : "open", text: `${available_qty} vé` };
}
