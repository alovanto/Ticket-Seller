// Trang chủ: sự kiện đang mở bán. Bản vẽ: docs/wireframes/02-trang-chu.html
import { api } from "../api.js";
import { emptyView } from "../components/status.js";
import { el } from "../dom.js";
import { dateParts, formatMoney } from "../format.js";

/** @typedef {{ id: number, name: string, venue: string, starts_at: string, min_price: number | null }} EventSummary */

/** @param {import("../router.js").PageContext} context */
export async function homePage({ signal }) {
  /** @type {{ events: EventSummary[] }} */
  const { events } = await api.get("/api/events", { signal });
  if (events.length === 0) return emptyView("Chưa có sự kiện mở bán", "Quay lại sau nhé.");
  return el("section", { class: "events", "aria-labelledby": "events-title" },
    el("h1", { id: "events-title" }, "Sự kiện đang mở bán"),
    el("p", null, `${events.length} sự kiện · sắp diễn ra trước`),
    // Giữ nguyên thứ tự server trả về: server so giờ bằng đồng hồ của nó, đồng hồ máy khách có thể sai
    el("ul", { class: "event-list" }, events.map(eventRow)));
}

/** @param {EventSummary} event */
function eventRow(event) {
  // Ép về số: dù API trả gì lạ, không chữ nào từ dữ liệu lọt được vào đường dẫn
  const href = `#/events/${Number(event.id)}`;
  const at = dateParts(event.starts_at);
  return el("li", { class: "event-row" },
    el("time", { datetime: event.starts_at },
      el("b", null, `${at.weekdayShort}, ${at.day}/${at.month}`),
      el("span", { class: "year-slash" }, "/"), // chỉ hiện trên điện thoại, khi ngày và năm nằm cùng một dòng
      el("span", null, `${at.year} · ${at.time}`)),
    el("div", null,
      el("a", { href, class: "event-name" }, event.name),
      el("span", { class: "venue" }, event.venue)),
    // So với null, không dùng "nếu không có giá": 0 đồng là vé miễn phí, khác với chưa có giá
    event.min_price === null
      ? el("span", { class: "price none" }, "Chưa có giá")
      : el("span", { class: "price" }, "Từ ", el("b", null, formatMoney(event.min_price))),
    // Nhiều link cùng chữ "Xem vé": trình đọc màn hình cần biết của sự kiện nào
    el("a", { href, class: "outline-link", "aria-label": `Xem vé ${event.name}` }, "Xem vé"));
}
