// Thanh điều hướng. Vẽ lại khi đổi trang hoặc khi đăng nhập / đăng xuất.
import { el, replaceContent } from "../dom.js";
import { getUser } from "../state.js";

/** @param {HTMLElement} header @param {string} path màn hình đang xem, vd "#/orders" */
export function renderHeader(header, path) {
  const user = getUser();
  /** @param {string} href @param {string} text @param {string} [className] */
  const link = (href, text, className) =>
    el("a", { href, class: className, "aria-current": path === href ? "page" : null }, text);

  const links = el("div", { class: "nav-links", id: "nav-links" },
    link("#/", "Sự kiện"),
    user && [link("#/orders", "Đơn của tôi"), link("#/tickets", "Vé của tôi"), link("#/account", user.email, "nav-email")],
    // user === undefined: chưa biết là ai (mất mạng) -> không mời đăng nhập nhầm người đã đăng nhập
    user === null && [link("#/login", "Đăng nhập"), link("#/register", "Đăng ký")]);

  /** @type {HTMLButtonElement} */
  const toggle = el("button", {
    type: "button", class: "nav-toggle", "aria-expanded": "false", "aria-controls": "nav-links",
    onClick: () => toggle.setAttribute("aria-expanded", String(links.classList.toggle("open"))),
  }, "Menu");

  replaceContent(header, el("nav", { class: "site-nav", "aria-label": "Điều hướng chính" },
    el("a", { href: "#/", class: "logo" }, "TICKET SELLER"), toggle, links));
}
