// Chi tiết sự kiện và chọn vé. Bản vẽ: docs/wireframes/03-chi-tiet-su-kien.html
import { api, ApiError } from "../api.js";
import { canAdd, countOf, fitToStock, itemsOf, MAX_PER_ORDER, saveCart, takeCart, totalOf } from "../cart.js";
import { notFoundView } from "../components/status.js";
import { showToast } from "../components/toast.js";
import { el, replaceContent } from "../dom.js";
import { formatDateTime, formatMoney } from "../format.js";
import { createKeyring, isUncertain, postUntilAnswered } from "../idempotent.js";
import { messageFor } from "../messages.js";
import { pollWhileVisible } from "../poll.js";
import { isSessionLost, loginUrl } from "../router.js";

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
    const refresh = async () => picker.update((await load()).ticket_types);
    const picker = ticketPicker(event.ticket_types, { eventId: String(event.id), refresh, signal });
    body = picker.node;
    pollWhileVisible(refresh, { delay: refreshDelay, signal });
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
 * Lỗi của server khi giữ chỗ -> câu hiển thị và việc làm tiếp.
 * @param {unknown} error
 * @returns {{ text: string, then: "refresh" | "orders" | "close" | "new-key" | "retry" | null }}
 */
export function holdFailure(error) {
  const code = error instanceof ApiError ? error.code : "";
  switch (code) {
    case "SOLD_OUT": return { text: "Số vé còn lại vừa thay đổi, không đủ cho lựa chọn của bạn.", then: "refresh" };
    case "TICKET_TYPE_NOT_FOUND": return { text: "Một loại vé không còn mở bán.", then: "refresh" };
    case "TOO_MANY_ACTIVE_HOLDS": return { text: "Bạn đang giữ 2 đơn chưa thanh toán.", then: "orders" };
    case "EVENT_ALREADY_STARTED": return { text: "Sự kiện đã bắt đầu, không bán vé nữa.", then: "close" };
    case "TOO_MANY_TICKETS":
    case "IDEMPOTENCY_KEY_REUSED":
    case "VALIDATION_ERROR": return { text: "Có lỗi với lựa chọn vé, vui lòng chọn lại.", then: "new-key" };
  }
  return { text: `Chưa giữ chỗ được. ${messageFor(error)}`, then: isUncertain(error) ? "retry" : null };
}

/**
 * Bảng loại vé + nút − / + + tạm tính + nút Giữ chỗ. Cập nhật tại chỗ, không vẽ lại cả bảng: vẽ lại thì cứ 30 giây
 * nút đang được chọn bằng bàn phím lại biến mất dưới tay người dùng.
 * @param {TicketType[]} initial
 * @param {{ eventId: string, refresh: () => Promise<void>, signal: AbortSignal }} options
 */
function ticketPicker(initial, { eventId, refresh, signal }) {
  let types = initial;
  const cart = takeCart(eventId); // có sẵn khi vừa đi đăng nhập về
  const keyring = createKeyring();
  let sending = false;
  let closed = false; // server nói sự kiện đã bắt đầu
  /** @type {Map<number, ReturnType<typeof ticketRow>>} */
  const rows = new Map();

  const tbody = el("tbody", null);
  const summary = el("p", { class: "summary", "aria-live": "polite", "aria-atomic": "true" });
  const notice = el("p", { class: "stock-notice", role: "status" });
  const error = el("p", { class: "form-error", role: "alert" });
  const submit = el("button", { type: "submit" }, "Giữ chỗ");
  const holdBar = el("div", { class: "hold-bar" },
    summary,
    el("p", { class: "hint" }, `Tối đa ${MAX_PER_ORDER} vé mỗi đơn. Vé được giữ 10 phút để thanh toán.`),
    error,
    submit);

  /** @param {number} id @param {1 | -1} step */
  function change(id, step) {
    const type = types.find((t) => t.id === id);
    const qty = cart.get(id) ?? 0;
    if (sending || !type || (step > 0 ? !canAdd(type, cart) : qty === 0)) return;
    cart.set(id, qty + step);
    notice.textContent = "";
    error.textContent = "";
    submit.textContent = "Giữ chỗ";
    draw();
  }

  function draw() {
    const nodes = types.map((type) => {
      const row = rows.get(type.id) ?? ticketRow(type, change);
      rows.set(type.id, row);
      const qty = cart.get(type.id) ?? 0;
      row.draw(type, qty, { less: !sending && qty > 0, more: !sending && canAdd(type, cart), closed });
      return row.node;
    });
    // Chỉ xếp lại khi có loại vé được thêm, bớt hoặc đổi thứ tự
    if (nodes.length !== tbody.children.length || nodes.some((node, i) => node !== tbody.children[i])) {
      replaceContent(tbody, ...nodes);
    }
    // Giống nút − / +: không dùng "disabled" để người dùng bàn phím không mất con trỏ; hold() tự kiểm tra lại
    submit.setAttribute("aria-disabled", String(sending || countOf(cart) === 0));
    const count = `${countOf(cart)} vé · Tạm tính `;
    const total = formatMoney(totalOf(types, cart));
    // Không đổi thì không đụng vào, để trình đọc màn hình không đọc lại mỗi 30 giây
    if (summary.textContent !== count + total) replaceContent(summary, el("span", null, count), el("b", null, total));
  }

  /** @param {Event} event */
  async function hold(event) {
    event.preventDefault();
    if (sending || closed || countOf(cart) === 0) return;
    // Chụp lại nội dung và mã NGAY LÚC BẤM: số vé tự cập nhật giữa chừng không được làm lần gửi lại khác lần đầu.
    // Không gửi giá hay tổng tiền: server tự lấy từ DB.
    const items = itemsOf(cart);
    const idempotencyKey = keyring.keyFor(JSON.stringify(items));
    sending = true;
    error.textContent = "";
    notice.textContent = "";
    submit.textContent = "Đang giữ chỗ…";
    draw();
    try {
      const { order } = await postUntilAnswered("/api/orders", {
        body: { items }, idempotencyKey, signal,
        onRetry: () => { error.textContent = "Chưa giữ chỗ được, đang thử lại…"; },
      });
      if (signal.aborted) showToast(`Đã giữ chỗ: đơn #${order.id}.`); // đã sang trang khác: báo, không kéo về
      else location.hash = `#/orders/${order.id}`;
    } catch (cause) {
      if (signal.aborted) return;
      if (isSessionLost(cause)) {
        // Khách chọn vé trước, đăng nhập sau. Server nói 401 mới tính: tab khác có thể vừa đăng nhập xong
        saveCart(eventId, cart);
        location.hash = loginUrl(location.hash);
        return;
      }
      sending = false;
      await showFailure(cause);
    }
  }

  /** @param {unknown} cause */
  async function showFailure(cause) {
    const { text, then } = holdFailure(cause);
    submit.textContent = then === "retry" ? "Thử lại" : "Giữ chỗ";
    if (then === "orders") replaceContent(error, el("span", null, `${text} `), el("a", { href: "#/orders" }, "Xem đơn của tôi"));
    else error.textContent = text;
    if (then === "new-key") keyring.forget();
    if (then === "close") {
      closed = true;
      holdBar.replaceWith(error);
    }
    draw();
    // Tải lại hỏng thì thôi: câu lỗi vẫn đúng, vòng cập nhật 30 giây sẽ hỏi tiếp
    if (then === "refresh") await refresh().catch(() => {});
  }

  /** @param {TicketType[]} fresh */
  function update(fresh) {
    types = fresh;
    const reduced = fitToStock(types, cart);
    if (reduced.length > 0) {
      notice.textContent = reduced.map(({ name, left }) => left === 0
        ? `Loại vé ${name} vừa hết. Đã bỏ khỏi lựa chọn của bạn.`
        : `Loại vé ${name} chỉ còn ${left} vé. Đã giảm số bạn chọn.`).join(" ");
    }
    draw();
  }

  update(initial); // không chỉ draw(): giỏ mang về từ trang Đăng nhập có thể đã vượt số vé còn lại
  return {
    node: el("form", { id: "hold-form", onSubmit: hold },
      el("table", { class: "ticket-types" },
        el("thead", null, el("tr", null,
          ["Loại vé", "Giá", "Còn lại", "Số lượng"].map((title) => el("th", { scope: "col" }, title)))),
        tbody),
      notice,
      holdBar),
    update,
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
    /** @param {TicketType} type @param {number} qty @param {{ less: boolean, more: boolean, closed: boolean }} can */
    draw(type, qty, can) {
      const stock = stockOf(type);
      node.className = stock.state;
      price.textContent = type.price === null ? "—" : formatMoney(type.price);
      left.textContent = stock.text;
      output.textContent = String(qty);
      // Không dùng "disabled": nút bị tắt ngay dưới tay thì người dùng bàn phím mất con trỏ.
      // Bấm vào nút mờ không sao: change() tự kiểm tra lại giới hạn.
      minus.setAttribute("aria-disabled", String(!can.less));
      plus.setAttribute("aria-disabled", String(!can.more));
      if (can.closed) replaceContent(quantity);
      else if (quantity.firstChild !== contents[stock.state]) replaceContent(quantity, contents[stock.state]);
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
