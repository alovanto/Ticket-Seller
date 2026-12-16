// URL (#/...) -> màn hình. Một lúc chỉ có MỘT màn hình sống: chuyển trang thì màn hình cũ bị hủy (signal).
import { ApiError } from "./api.js";
import { replaceContent } from "./dom.js";
import { errorView, loadingView } from "./components/status.js";

const LOADING_DELAY_MS = 300; // nhanh hơn thế thì không hiện "đang tải", tránh nhấp nháy

/**
 * @typedef {object} PageContext
 * @property {Record<string, string>} params phần thay đổi trong URL, vd { id: "12" }
 * @property {URLSearchParams} query phần sau dấu ?, vd #/login?next=...
 * @property {AbortSignal} signal bị hủy khi rời màn hình: truyền vào api.get, và dùng để dừng hẹn giờ
 */
/** @typedef {(context: PageContext) => Node | Promise<Node>} Page */
/**
 * @typedef {object} Route
 * @property {string} pattern
 * @property {Page} page
 * @property {() => Node} [loading] khung xám riêng, không có thì dùng khung chung
 * @property {boolean} [needsLogin] server trả 401 thì chuyển sang Đăng nhập. Trang công khai KHÔNG đặt: khách là bình thường
 */

/**
 * "#/events/12?x=1" + "#/events/:id" -> { route, params: { id: "12" }, query }
 * @param {Route[]} routes
 * @param {string} hash
 */
export function matchRoute(routes, hash) {
  const [path = "", search = ""] = (hash === "" || hash === "#" ? "#/" : hash).split("?", 2);
  const query = new URLSearchParams(search);
  const actual = path.split("/");
  for (const route of routes) {
    const expected = route.pattern.split("/");
    if (expected.length !== actual.length) continue;
    /** @type {Record<string, string>} */
    const params = {};
    const matches = expected.every((part, i) => {
      const value = actual[i] ?? "";
      if (!part.startsWith(":")) return part === value;
      // Mọi tham số của trang này đều là id: số nguyên dương. Khác thế thì là trang không tồn tại,
      // không đưa chữ lạ từ URL vào đường dẫn API.
      if (!/^[1-9]\d{0,14}$/.test(value)) return false;
      params[part.slice(1)] = value;
      return true;
    });
    if (matches) return { route, params, query };
  }
  return null;
}

/** Trang Đăng nhập, nhớ màn hình đang xem để quay lại. @param {string} hash */
export function loginUrl(hash) {
  return `#/login?next=${encodeURIComponent(hash.split("?")[0] || "#/")}`;
}

/** Phiên đã hết hoặc bị thu hồi (đăng xuất ở tab khác, đổi mật khẩu ở máy khác). @param {unknown} error */
export function isSessionLost(error) {
  return error instanceof ApiError && (error.code === "UNAUTHENTICATED" || error.code === "SESSION_REVOKED");
}

/**
 * @param {{ root: HTMLElement, routes: Route[], notFound: Page, onNavigate: (path: string) => void }} options
 */
export function startRouter({ root, routes, notFound, onNavigate }) {
  let current = new AbortController();

  async function render() {
    current.abort(); // dừng mọi request và hẹn giờ của màn hình cũ
    const controller = (current = new AbortController());
    const { signal } = controller;

    const match = matchRoute(routes, location.hash);
    onNavigate(match ? (location.hash.split("?")[0] || "#/") : "");
    const page = match ? match.route.page : notFound;
    const loading = setTimeout(() => replaceContent(root, (match?.route.loading ?? loadingView)()), LOADING_DELAY_MS);
    signal.addEventListener("abort", () => clearTimeout(loading));

    /** @type {Node} */
    let view;
    try {
      view = await page({ params: match?.params ?? {}, query: match?.query ?? new URLSearchParams(), signal });
    } catch (error) {
      if (signal.aborted) return;
      if (match?.route.needsLogin && isSessionLost(error)) {
        clearTimeout(loading);
        location.replace(loginUrl(location.hash)); // replace: bấm Back không rơi lại vào trang vừa bị chặn
        return;
      }
      console.error(error);
      view = errorView(error, { onRetry: render });
    }
    // Trang chậm về sau khi người dùng đã sang trang khác: bỏ, không được vẽ đè lên trang mới
    if (signal.aborted) return;
    clearTimeout(loading);
    replaceContent(root, view);
    announce(root);
  }

  window.addEventListener("hashchange", () => {
    window.scrollTo(0, 0);
    void render();
  });
  void render();
  return { refresh: render };
}

// Trang không tải lại nên trình đọc màn hình không biết đã sang trang mới: đổi tiêu đề và đưa focus về h1
/** @param {HTMLElement} root */
function announce(root) {
  const heading = root.querySelector("h1");
  document.title = heading?.textContent ? `${heading.textContent} · Ticket Seller` : "Ticket Seller";
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}
