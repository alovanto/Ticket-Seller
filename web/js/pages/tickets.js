// Vé của tôi. Bản vẽ: docs/wireframes/06-don-va-ve-cua-toi.html
// Mã vé là chìa khóa vào cửa: ai cầm là vào được. Mã chỉ nằm trong bộ nhớ của trang này, và chỉ vào DOM khi
// người dùng bấm "Hiện mã". Không đưa lên URL, storage hay console.
import { api } from "../api.js";
import { serverNow } from "../clock.js";
import { el } from "../dom.js";
import { formatDate, formatDateTime } from "../format.js";

/**
 * @typedef {object} Ticket
 * @property {string} code
 * @property {string} status
 * @property {string} ticket_type_name
 * @property {number} event_id
 * @property {string} event_name
 * @property {string} venue
 * @property {string} starts_at
 */
/** @typedef {{ past: boolean, tickets: [Ticket, ...Ticket[]] }} Group */

// DB không có giờ kết thúc. Vừa bắt đầu đã xếp vào "đã diễn ra" thì khách đến muộn khó tìm ra vé của mình
const PAST_AFTER_MS = 12 * 60 * 60 * 1000;

/**
 * Nhóm theo sự kiện: sắp diễn ra trước (gần nhất lên đầu), đã diễn ra xuống cuối (mới nhất lên đầu).
 * @param {Ticket[]} tickets server đã xếp theo giờ diễn ra
 * @param {number} now
 * @returns {Group[]}
 */
export function groupByEvent(tickets, now) {
  /** @type {Map<number, Group>} */
  const groups = new Map();
  for (const ticket of tickets) {
    const group = groups.get(ticket.event_id);
    if (group) group.tickets.push(ticket);
    else groups.set(ticket.event_id, { past: Date.parse(ticket.starts_at) + PAST_AFTER_MS < now, tickets: [ticket] });
  }
  const all = [...groups.values()];
  return [...all.filter((g) => !g.past), ...all.filter((g) => g.past).reverse()];
}

/** Đủ để nhận ra vé nào, không đủ để vào cửa. @param {string} code */
export function maskCode(code) {
  return "•".repeat(Math.max(0, code.length - 4)) + code.slice(-4);
}

/** @param {import("../router.js").PageContext} context */
export async function ticketsPage({ signal }) {
  /** @type {Ticket[]} */
  const tickets = (await api.get("/api/tickets", { signal })).tickets;
  return el("section", { class: "tickets" },
    el("h1", null, "Vé của tôi"),
    tickets.length === 0
      ? [el("p", null, "Bạn chưa có vé nào."), el("a", { href: "#/", class: "outline-link" }, "Xem sự kiện")]
      : groupByEvent(tickets, serverNow()).map(eventGroup));
}

/** @param {Group} group */
function eventGroup({ past, tickets }) {
  const { event_name, starts_at, venue } = tickets[0];
  return el("section", { class: past ? "event-group past" : "event-group" },
    el("h2", null, event_name),
    el("p", null, past ? `Đã diễn ra · ${formatDate(starts_at)}` : `${formatDateTime(starts_at)} · ${venue}`),
    el("ul", null, tickets.map(ticketRow)));
}

/** @param {Ticket} ticket */
function ticketRow({ code, status, ticket_type_name }) {
  const name = el("span", { class: "ticket-type" }, ticket_type_name);
  if (status === "checked_in") return el("li", null, name, el("span", { class: "used" }, "Đã sử dụng (đã soát vé)"));

  const shown = el("code", null, maskCode(code));
  /** @type {HTMLButtonElement} */
  const toggle = el("button", {
    type: "button", class: "secondary-button", "aria-pressed": "false",
    onClick: () => {
      const reveal = toggle.getAttribute("aria-pressed") !== "true";
      shown.textContent = reveal ? code : maskCode(code);
      toggle.textContent = reveal ? "Ẩn mã" : "Hiện mã";
      toggle.setAttribute("aria-pressed", String(reveal));
    },
  }, "Hiện mã");
  return el("li", null, name, shown, toggle);
}
