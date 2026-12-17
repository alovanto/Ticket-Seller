// Một đơn hàng và thanh toán. Bản vẽ: docs/wireframes/05-thanh-toan.html
// Trang là một máy trạng thái: hiện bộ mặt nào là do dữ liệu server (orderFace), không do nút nào vừa được bấm.
import { api, ApiError } from "../api.js";
import { formatCountdown, secondsUntil } from "../clock.js";
import { notFoundView } from "../components/status.js";
import { showToast } from "../components/toast.js";
import { el, replaceContent } from "../dom.js";
import { dateParts, formatMoney } from "../format.js";
import { createKeyring, isUncertain, postUntilAnswered } from "../idempotent.js";
import { messageFor } from "../messages.js";
import { pollWhileVisible } from "../poll.js";
import { isSessionLost, loginUrl } from "../router.js";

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
/** @typedef {"paid" | "expired" | "confirming" | "late" | "waiting" | "checking" | "unknown"} Face */

// Token thử của cổng thanh toán giả (api/src/payments/fake-gateway.ts). Không bao giờ có ô nhập số thẻ
const CARDS = [
  ["pm_card_visa", "Thẻ thành công"],
  ["pm_card_declined", "Thẻ bị từ chối"],
  ["pm_card_insufficient_funds", "Tài khoản không đủ tiền"],
  ["pm_network_error", "Giả lỗi mạng"],
  ["pm_timeout_after_charge", "Giả \"đã trừ tiền nhưng mất phản hồi\""],
];

/** @param {import("../router.js").PageContext} context */
export async function orderPage({ params, signal }) {
  /** @returns {Promise<Order>} */
  const load = async () => (await api.get(`/api/orders/${params.id}`, { signal })).order;
  try {
    return orderView(await load(), { load, signal });
  } catch (error) {
    // Đơn của người khác cũng ra lỗi này: server cố ý không cho biết là nó có tồn tại
    if (error instanceof ApiError && error.code === "ORDER_NOT_FOUND") {
      return notFoundView("Không tìm thấy đơn hàng", "Đơn không tồn tại, hoặc thuộc về tài khoản khác.",
        { href: "#/orders", text: "Đơn của tôi" });
    }
    throw error;
  }
}

/**
 * Đơn đang ở bộ mặt nào. "Hết hạn" CHỈ khi server nói: hết giờ mà thanh toán đang được xác nhận thì vé vẫn được
 * giữ, tự kết luận "hết hạn" là nói sai với người có thể đã bị trừ tiền.
 * @param {Pick<Order, "status" | "latest_payment">} order
 * @param {boolean} overdue đồng hồ đã về 0
 * @returns {Face}
 */
export function orderFace({ status, latest_payment }, overdue) {
  if (status === "paid" || status === "expired") return status;
  if (status !== "held") return "unknown";
  if (latest_payment?.status === "processing") return overdue ? "late" : "confirming";
  return overdue ? "checking" : "waiting";
}

/** Câu báo thẻ hỏng. Mã 402 viết hoa, latest_payment viết thường: nhận cả hai. @param {string | null} code */
export function declineText(code) {
  switch (code?.toUpperCase()) {
    case "CARD_DECLINED": return "Thẻ bị từ chối. Hãy thử thẻ khác.";
    case "INSUFFICIENT_FUNDS": return "Tài khoản không đủ tiền.";
    default: return "Thanh toán không thành công.";
  }
}

/** Kèm câu trấn an: trên điện thoại, đồng hồ ở đầu trang đã bị cuộn khuất. @param {string} text */
const stillHeld = (text) => `${text} Vé vẫn đang được giữ.`;

/**
 * Lỗi khi bấm Thanh toán -> câu hiển thị và việc làm tiếp.
 * @param {unknown} error
 * @returns {{ text: string, then: "declined" | "elsewhere" | "paid" | "expired" | "retry" | "reload" }}
 */
export function payFailure(error) {
  const { status, code, requestId } = error instanceof ApiError ? error : { status: 0, code: "", requestId: null };
  const reference = requestId ? ` Mã yêu cầu: ${requestId}` : "";
  if (status === 402) return { text: declineText(code), then: "declined" };
  if (isUncertain(error)) return { text: "Mất kết nối khi đang thanh toán. Bấm Thử lại, bạn không bị trừ tiền hai lần.", then: "retry" };
  switch (code) {
    case "PAYMENT_IN_PROGRESS": return { text: "", then: "elsewhere" };
    case "ORDER_ALREADY_PAID": return { text: "", then: "paid" };
    case "ORDER_EXPIRED": return { text: "", then: "expired" };
    case "ORDER_NOT_PAYABLE":
    case "IDEMPOTENCY_KEY_REUSED":
    case "VALIDATION_ERROR": return { text: `Đơn này không thể thanh toán.${reference}`, then: "reload" };
  }
  return { text: `${messageFor(error)}.${reference}`, then: "reload" };
}

/** Hỏi dày lúc đầu (đa số có kết quả ngay), rồi thưa dần. @param {number} askingForMs */
export function askAgainDelay(askingForMs) {
  return askingForMs < 30_000 ? 3_000 : 10_000;
}

/** @param {Order} initial @param {{ load: () => Promise<Order>, signal: AbortSignal }} options */
function orderView(initial, { load, signal }) {
  let order = initial;
  const keyring = createKeyring();
  let sending = false;
  let uncertain = false; // đã gửi mà không biết kết quả: lần bấm sau gửi lại CÙNG mã
  let elsewhere = false; // server nói tab hoặc máy khác đang thanh toán đơn này
  let refused = false; // server đã từ chối thanh toán vì hết hạn
  let version = 0; // tăng khi có tin mới hơn: câu trả lời hỏi từ TRƯỚC đó mà về sau thì bỏ
  /** @type {Face | null} */
  let shown = null;

  const timer = countdown(order);
  const form = payForm(order.total, { onSubmit: pay, onChange: () => {
    if (sending) return;
    uncertain = false;
    form.draw({ sending, uncertain, text: "" });
  } });
  const status = el("section", { class: "order-status", "aria-live": "polite", tabindex: -1 });
  const checkout = el("div", { class: "checkout" }, orderSection(order), form.node);
  const article = el("article", { class: "order" }, timer.node, status, checkout);

  const face = () => orderFace(order, secondsUntil(order.expires_at) === 0);

  /** Chỉ đụng vào trang khi bộ mặt thật sự đổi: hỏi lại 3 giây một lần không được làm mất con trỏ hay thẻ đang chọn. */
  function draw() {
    const next = face();
    timer.draw(next === "confirming");
    if (next === shown || sending) return; // đang gửi: câu trả lời sắp về sẽ quyết định
    shown = next;
    const hadFocus = form.node.contains(document.activeElement);
    timer.node.hidden = next !== "waiting" && next !== "confirming";
    form.node.hidden = next !== "waiting";
    replaceContent(status, ...statusContent(order, next, elsewhere));
    if (hadFocus && form.node.hidden) status.focus(); // nút vừa biến mất dưới tay người dùng bàn phím
    ask();
  }

  // ── Hỏi lại server ──────────────────────────────────────────
  let asking = new AbortController();
  function ask() {
    asking.abort();
    asking = new AbortController();
    const current = face();
    if (current === "paid" || current === "expired" || current === "unknown") return; // đã ngã ngũ
    const since = Date.now();
    pollWhileVisible(refresh, {
      signal: AbortSignal.any([signal, asking.signal]),
      // Đang chờ khách trả tiền thì không có gì để hỏi cho tới lúc hết giờ (trừ khi quay lại tab)
      delay: () => current === "waiting" && !uncertain
        ? secondsUntil(order.expires_at) * 1000 + 1000
        : askAgainDelay(Date.now() - since),
    });
  }

  async function refresh() {
    if (sending) return;
    const asked = version;
    /** @type {Order} */
    let fresh;
    try {
      fresh = await load();
    } catch (error) {
      if (!signal.aborted && isSessionLost(error)) location.replace(loginUrl(location.hash));
      throw error;
    }
    if (!signal.aborted && !sending && asked === version) accept(fresh);
  }

  /** @param {Order} fresh */
  function accept(fresh) {
    version++;
    const wasConfirming = order.latest_payment?.status === "processing";
    order = fresh;
    const payment = order.latest_payment?.status;
    // Server đã từ chối vì hết hạn và không có tiền nào đang treo: hết hạn thật, chỉ là worker chưa dọn tới
    if (refused && order.status === "held" && payment !== "processing") order = { ...order, status: "expired" };
    if (payment !== "processing") elsewhere = false;
    if (wasConfirming && payment === "failed") {
      keyring.forget(); // mã cũ đã có kết quả: gửi lại nó chỉ nhận lại đúng lỗi cũ
      uncertain = false;
      form.draw({ sending, uncertain, text: stillHeld(declineText(order.latest_payment?.failure_code ?? null)) });
    }
    draw();
  }

  // ── Thanh toán ──────────────────────────────────────────────
  /** @param {string} card */
  async function pay(card) {
    if (sending || face() !== "waiting") return;
    const idempotencyKey = keyring.keyFor(card);
    sending = true;
    version++;
    form.draw({ sending, uncertain, text: "" });
    try {
      // Không gửi số tiền: server lấy từ đơn trong DB
      const result = await postUntilAnswered(`/api/orders/${order.id}/pay`, {
        body: { payment_method: card }, idempotencyKey, signal,
        onRetry: () => form.draw({ sending, uncertain, text: "Mất kết nối khi đang thanh toán. Đang kiểm tra lại…" }),
      });
      sending = uncertain = false;
      if (signal.aborted) {
        showToast(result.order.status === "paid" ? `Đã thanh toán đơn #${order.id}.`
          : `Đơn #${order.id} đang được xác nhận thanh toán.`);
        return;
      }
      form.draw({ sending, uncertain, text: "" });
      accept(result.order);
    } catch (error) {
      sending = false;
      if (isSessionLost(error)) {
        if (!signal.aborted) location.hash = loginUrl(location.hash);
        return;
      }
      // 4xx: server đã trả lời rõ, mã này xong việc. Mất mạng, 5xx: có thể tiền đã bị trừ -> GIỮ mã để lần sau gửi lại đúng nó
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) keyring.forget();
      const failure = payFailure(error);
      if (signal.aborted) {
        // Chuyện tiền bạc: đã sang trang khác cũng phải biết
        if (failure.then === "declined") showToast(`Đơn #${order.id}: ${failure.text}`, { error: true });
        else if (failure.then === "retry") showToast(`Chưa rõ kết quả thanh toán đơn #${order.id}. Hãy mở lại đơn để xem.`, { error: true });
        return;
      }
      await afterFailure(failure);
    }
  }

  /** @param {ReturnType<typeof payFailure>} failure */
  async function afterFailure({ text, then }) {
    uncertain = then === "retry";
    form.draw({ sending, uncertain, text: then === "declined" ? stillHeld(text) : text });
    if (then === "paid") return accept({ ...order, status: "paid" });
    if (then === "elsewhere") {
      elsewhere = true;
      return accept({ ...order, latest_payment: { status: "processing", failure_code: null } });
    }
    if (then === "expired") refused = true;
    draw();
    if (then === "declined") return;
    if (uncertain) ask();
    // Đọc lại đơn rồi mới kết luận. Hết hạn cũng vậy: tab khác có thể đang trả dở, nói "chưa bị trừ tiền" là sai.
    // Đọc hỏng thì thôi, câu lỗi vẫn đúng
    await refresh().catch(() => {});
  }

  if (order.latest_payment?.status === "failed") {
    form.draw({ sending, uncertain, text: stillHeld(declineText(order.latest_payment.failure_code)) });
  }
  draw();
  const tick = setInterval(draw, 250);
  signal.addEventListener("abort", () => clearInterval(tick));
  return article;
}

/** @param {Order} order */
function orderSection(order) {
  return el("section", { "aria-label": "Nội dung đơn" },
    el("p", { class: "order-number" }, `Đơn #${order.id}`),
    el("h1", null, el("a", { href: `#/events/${order.event_id}` }, order.event_name)),
    el("ul", { class: "order-lines" }, order.items.map(({ name, qty, unit_price }) =>
      el("li", null, el("span", null, `${name} × ${qty}`), el("span", null, formatMoney(unit_price * qty))))),
    // Tổng lấy của server, không tự cộng: đây là số tiền sẽ bị trừ
    el("p", { class: "order-total" }, el("span", null, "Tổng"), el("b", null, formatMoney(order.total))));
}

/** @param {Order} order */
function countdown({ expires_at }) {
  const clock = el("b", { class: "clock" });
  const title = el("b", null);
  const hint = el("span", null);
  // role="timer" không tự đọc từng giây. Trình đọc màn hình chỉ nghe hai mốc, ở vùng riêng này
  const spoken = el("p", { class: "visually-hidden", role: "status" });
  const deadline = `Hết giờ lúc ${dateParts(expires_at).time}.`;
  let previous = secondsUntil(expires_at);

  /** @param {Element} node @param {string} text */
  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  return {
    node: el("section", { class: "timer" },
      el("div", { class: "timer-row", role: "timer" }, clock, el("div", null, title, hint)), spoken),
    /** @param {boolean} confirming đang xác nhận thì vé KHÔNG bị trả lại khi hết giờ */
    draw(confirming) {
      const left = secondsUntil(expires_at);
      set(clock, formatCountdown(left));
      clock.classList.toggle("last-minute", left < 60);
      set(title, left < 60 ? "Còn dưới 1 phút" : "Vé đang được giữ cho bạn");
      set(hint, confirming ? deadline : `${deadline} Sau đó vé được trả lại cho người khác.`);
      for (const minutes of [5, 1]) {
        if (previous > minutes * 60 && left <= minutes * 60) set(spoken, `Còn ${minutes} phút để thanh toán.`);
      }
      previous = left;
    },
  };
}

/** @param {number} total @param {{ onSubmit: (card: string) => void, onChange: () => void }} options */
function payForm(total, { onSubmit, onChange }) {
  const error = el("p", { class: "form-error", role: "alert" });
  const submit = el("button", { type: "submit" });
  const label = `Thanh toán ${formatMoney(total)}`;
  const node = el("form", {
    id: "pay-form", method: "post", onChange,
    onSubmit: (event) => {
      event.preventDefault();
      onSubmit(String(new FormData(node).get("payment_method")));
    },
  },
  el("fieldset", null,
    el("legend", null, "Chọn thẻ thử"),
    el("p", { class: "fake-note" }, "Cổng thanh toán giả lập. Không nhập số thẻ thật ở đây."),
    CARDS.map(([value, text], i) => el("label", null,
      el("input", { type: "radio", name: "payment_method", value, checked: i === 0 }), text))),
  error,
  submit);

  /** @param {{ sending: boolean, uncertain: boolean, text: string }} state */
  const draw = ({ sending, uncertain, text }) => {
    error.textContent = text;
    submit.textContent = sending ? "Đang thanh toán…" : uncertain ? "Thử lại" : label;
    submit.setAttribute("aria-disabled", String(sending));
  };
  draw({ sending: false, uncertain: false, text: "" });
  return { node, draw };
}

/** @param {Order} order @param {Face} face @param {boolean} elsewhere @returns {Node[]} */
function statusContent(order, face, elsewhere) {
  const count = order.items.reduce((sum, { qty }) => sum + qty, 0);
  /** @param {string} title @param {string} hint @param {Node} [action] */
  const box = (title, hint, action) => [el("b", null, title), el("p", null, hint), ...(action ? [action] : [])];
  switch (face) {
    case "paid":
      return box("Thanh toán thành công", `${count} vé đã được phát cho bạn.`,
        el("a", { href: "#/tickets", class: "outline-link" }, "Xem vé"));
    case "expired":
      return box("Giữ chỗ đã hết hạn", "Vé đã được trả lại. Bạn chưa bị trừ tiền.",
        el("a", { href: `#/events/${order.event_id}`, class: "outline-link" }, "Chọn lại vé"));
    case "confirming":
      return box("Đang xác nhận thanh toán…", `${elsewhere ? "Đơn đang được thanh toán ở nơi khác. " : ""}`
        + "Có thể mất vài phút. Bạn có thể rời trang; kết quả sẽ có ở Đơn của tôi.");
    case "late":
      return box("Hết giờ giữ chỗ, nhưng thanh toán của bạn đang được xác nhận",
        "Vé của bạn vẫn được giữ cho tới khi có kết quả.");
    case "checking":
      return box("Đang kiểm tra đơn…", "Đã hết giờ giữ chỗ. Trang sẽ tự cập nhật khi có kết quả.");
    default:
      return []; // "waiting": đã có đồng hồ và form. "unknown": trạng thái mới, im lặng còn hơn nói sai
  }
}
