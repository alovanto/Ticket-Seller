// Chi tiết sự kiện và chọn vé. Bản vẽ: docs/wireframes/03-chi-tiet-su-kien.html
// Chưa có nút Giữ chỗ: việc 7.8.1 (cần đăng nhập trước, việc 7.7).
import { api, ApiError } from "../api.js";
import { canAdd, countOf, fitToStock, MAX_PER_ORDER, totalOf } from "../cart.js";
import { notFoundView } from "../components/status.js";
import { el, replaceContent } from "../dom.js";
import { formatDateTime, formatMoney } from "../format.js";
import { pollWhileVisible } from "../poll.js";

/** @typedef {import("../cart.js").TicketType} TicketType */
/** @typedef {{ id: number, name: string, venue: string, starts_at: string, ticket_types: TicketType[] }} EventDetail */

// Còn ít hơn một đơn tối đa thì tô màu nhấn: có thể không đủ cho cả nhóm
const LOW_STOCK = MAX_PER_ORDER;
// 30 giây ± 5: lệch ngẫu nhiên để hàng nghìn người mở trang cùng lúc không hỏi lại cùng một lúc
const refreshDelay = () => 25_000 + Math.random() * 10_000;

/** @param {import("../router.js").PageContext} context */
export async function eventPage({ params, signal }) {
  /** @returns {Promise<EventDetail>} */
  const load = async () => (await api.get(`/api/events/${params.id}`, { signal })).event;

  /** @type {EventDetail} */
  let event;
  try {
    event = await load();
  } catch (error) {
    // Không có, hoặc còn là bản nháp: server cố ý trả lời giống hệt nhau. Lỗi khác để router vẽ kèm nút "Thử lại"
    if (error instanceof ApiError && error.code === "EVENT_NOT_FOUND") {
      return notFoundView("Không tìm thấy sự kiện", "Sự kiện có thể đã bị gỡ, hoặc địa chỉ bị sai.");
    }
    throw error;
  }

  /** @type {Node} */
  let body = el("p", { class: "no-tickets" }, "Chưa có loại vé nào được mở bán.");
  if (event.ticket_types.length > 0) {
    const picker = ticketPicker(event.ticket_types);
    body = picker.node;
    pollWhileVisible(async () => picker.update((await load()).ticket_types), { delay: refreshDelay, signal });
  }

  return el("article", { class: "event" },
    el("a", { href: "#/", class: "back-link" }, "← Tất cả sự kiện"),
    el("h1", null, event.name),
    el("p", { class: "event-meta" },
      el("time", { datetime: event.starts_at }, el("b", null, formatDateTime(event.starts_at))),
      el("span", { class: "wide-only" }, " (giờ Việt Nam) · "),
      el("span", { class: "venue" }, event.venue)),
    body);
}

/**
 * Bảng loại vé + nút − / + + tạm tính. Cập nhật tại chỗ, không vẽ lại cả bảng: vẽ lại thì cứ 30 giây
 * nút đang được chọn bằng bàn phím lại biến mất dưới tay người dùng.
 * @param {TicketType[]} initial
 */
function ticketPicker(initial) {
  let types = initial;
  /** @type {import("../cart.js").Cart} */
  const cart = new Map();
  /** @type {Map<number, ReturnType<typeof ticketRow>>} */
  const rows = new Map();

  const tbody = el("tbody", null);
  const summary = el("p", { class: "summary", "aria-live": "polite", "aria-atomic": "true" });
  const notice = el("p", { class: "stock-notice", role: "status" });

  /** @param {number} id @param {1 | -1} step */
  function change(id, step) {
    const type = types.find((t) => t.id === id);
    const qty = cart.get(id) ?? 0;
    if (!type || (step > 0 ? !canAdd(type, cart) : qty === 0)) return;
    cart.set(id, qty + step);
    notice.textContent = "";
    draw();
  }

  function draw() {
    const nodes = types.map((type) => {
      const row = rows.get(type.id) ?? ticketRow(type, change);
      rows.set(type.id, row);
      row.draw(type, cart.get(type.id) ?? 0, canAdd(type, cart));
      return row.node;
    });
    // Chỉ xếp lại khi có loại vé được thêm, bớt hoặc đổi thứ tự
    if (nodes.length !== tbody.children.length || nodes.some((node, i) => node !== tbody.children[i])) {
      replaceContent(tbody, ...nodes);
    }
    const count = `${countOf(cart)} vé · Tạm tính `;
    const total = formatMoney(totalOf(types, cart));
    // Không đổi thì không đụng vào, để trình đọc màn hình không đọc lại mỗi 30 giây
    if (summary.textContent !== count + total) replaceContent(summary, el("span", null, count), el("b", null, total));
  }

  draw();
  return {
    node: el("form", { id: "hold-form" },
      el("table", { class: "ticket-types" },
        el("thead", null, el("tr", null,
          ["Loại vé", "Giá", "Còn lại", "Số lượng"].map((title) => el("th", { scope: "col" }, title)))),
        tbody),
      notice,
      el("div", { class: "hold-bar" },
        summary,
        el("p", { class: "hint" }, `Tối đa ${MAX_PER_ORDER} vé mỗi đơn. Vé được giữ 10 phút để thanh toán.`))),
    /** @param {TicketType[]} fresh */
    update(fresh) {
      types = fresh;
      const reduced = fitToStock(types, cart);
      if (reduced.length > 0) {
        notice.textContent = reduced.map(({ name, left }) => left === 0
          ? `Loại vé ${name} vừa hết. Đã bỏ khỏi lựa chọn của bạn.`
          : `Loại vé ${name} chỉ còn ${left} vé. Đã giảm số bạn chọn.`).join(" ");
      }
      draw();
    },
  };
}

/** @param {TicketType} type @param {(id: number, step: 1 | -1) => void} change */
function ticketRow({ id, name }, change) {
  const price = el("td", { class: "type-price" });
  const left = el("td", { class: "type-left" });
  const quantity = el("td", { class: "type-qty" });
  const node = el("tr", null, el("th", { scope: "row" }, name), price, left, quantity);

  const minus = el("button", { type: "button", "aria-label": `Bớt 1 vé ${name}`, onClick: () => change(id, -1) }, "−");
  const output = el("output", null);
  const plus = el("button", { type: "button", "aria-label": `Thêm 1 vé ${name}`, onClick: () => change(id, 1) }, "+");
  const stepper = el("div", { class: "stepper" }, minus, output, plus);
  const soldOut = el("span", { class: "type-note" }, "Có thể có lại sau ít phút");
  const closed = el("span", { class: "type-note" }, "Chưa mở bán");
  const contents = { open: stepper, low: stepper, "sold-out": soldOut, closed };

  return {
    node,
    /** @param {TicketType} type @param {number} qty @param {boolean} more còn thêm được nữa không */
    draw(type, qty, more) {
      const stock = stockOf(type);
      node.className = stock.state;
      price.textContent = type.price === null ? "—" : formatMoney(type.price);
      left.textContent = stock.text;
      output.textContent = String(qty);
      // Không dùng "disabled": nút bị tắt ngay dưới tay thì người dùng bàn phím mất con trỏ.
      // Bấm vào nút mờ không sao: change() tự kiểm tra lại giới hạn.
      minus.setAttribute("aria-disabled", String(qty === 0));
      plus.setAttribute("aria-disabled", String(!more));
      if (quantity.firstChild !== contents[stock.state]) replaceContent(quantity, contents[stock.state]);
    },
  };
}

/**
 * Chưa có giá thì chưa mở bán, DÙ kho vẫn còn vé: phải xét giá trước số lượng.
 * @param {Pick<TicketType, "price" | "available_qty">} type
 * @returns {{ state: "closed" | "sold-out" | "low" | "open", text: string }}
 */
export function stockOf({ price, available_qty }) {
  if (price === null) return { state: "closed", text: "—" };
  if (available_qty <= 0) return { state: "sold-out", text: "Hết vé" };
  return { state: available_qty < LOW_STOCK ? "low" : "open", text: `${available_qty} vé` };
}
