// Khởi động: nối các mảnh lại với nhau.
import { onSessionLost } from "./api.js";
import { renderHeader } from "./components/header.js";
import { loadingView } from "./components/status.js";
import { showToast } from "./components/toast.js";
import { messageFor } from "./messages.js";
import { accountPage } from "./pages/account.js";
import { loginPage, registerPage } from "./pages/auth.js";
import { eventPage } from "./pages/event.js";
import { homePage } from "./pages/home.js";
import { notFoundPage } from "./pages/not-found.js";
import { orderPage } from "./pages/order.js";
import { ordersPage } from "./pages/orders.js";
import { ticketsPage } from "./pages/tickets.js";
import { startRouter } from "./router.js";
import { ensureUser, getUser, onUserChange, setUser } from "./state.js";

const header = /** @type {HTMLElement} */ (document.getElementById("site-header"));
const root = /** @type {HTMLElement} */ (document.getElementById("app"));
const REVOKED_NOTICE = "revoked-notice-shown";

let path = "#/";
let dismissRevoked = () => {};
const drawHeader = () => renderHeader(header, path);
onUserChange(() => {
  if (getUser()) {
    sessionStorage.removeItem(REVOKED_NOTICE);
    dismissRevoked(); // đã đăng nhập lại: câu "bạn đã bị đăng xuất" không còn đúng
  }
  drawHeader();
});

onSessionLost((error) => {
  if (getUser()) setUser(null);
  // Cookie cũ còn đó nên server báo lại mã này ở mọi lần mở trang: chỉ nói với người dùng một lần mỗi tab
  if (error.code === "SESSION_REVOKED" && !sessionStorage.getItem(REVOKED_NOTICE)) {
    sessionStorage.setItem(REVOKED_NOTICE, "1");
    dismissRevoked = showToast(messageFor(error), { error: true });
  }
});

startRouter({
  root,
  routes: [
    { pattern: "#/", page: homePage },
    { pattern: "#/events/:id", page: eventPage, loading: () => loadingView({ heading: true }) },
    { pattern: "#/login", page: loginPage },
    { pattern: "#/register", page: registerPage },
    { pattern: "#/orders/:id", page: orderPage, needsLogin: true, loading: () => loadingView({ heading: true }) },
    { pattern: "#/orders", page: ordersPage, needsLogin: true },
    { pattern: "#/tickets", page: ticketsPage, needsLogin: true },
    { pattern: "#/account", page: accountPage, needsLogin: true },
  ],
  notFound: notFoundPage,
  onNavigate: (next) => {
    path = next;
    drawHeader();
    void ensureUser();
  },
});
