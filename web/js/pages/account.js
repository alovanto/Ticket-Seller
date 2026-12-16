// Tài khoản. Bản vẽ: docs/wireframes/07-tai-khoan.html
// Chưa có: đổi mật khẩu (việc 7.9.3), đăng xuất mọi thiết bị (việc 7.9.4).
import { api } from "../api.js";
import { showToast } from "../components/toast.js";
import { el } from "../dom.js";
import { dateParts } from "../format.js";
import { messageFor } from "../messages.js";
import { setUser } from "../state.js";

/** @param {import("../router.js").PageContext} context */
export async function accountPage({ signal }) {
  // Luôn hỏi lại server, không dùng tên đang nhớ: tab khác có thể đã đăng xuất hoặc đổi sang tài khoản khác
  /** @type {import("../state.js").User} */
  const user = (await api.get("/api/auth/me", { signal })).user;
  setUser(user);
  const created = dateParts(user.created_at);

  return el("article", { class: "account" },
    el("h1", null, "Tài khoản"),
    el("section", { "aria-labelledby": "info" },
      el("h2", { id: "info" }, "Thông tin"),
      el("dl", null,
        el("div", null, el("dt", null, "Email"), el("dd", null, user.email)),
        el("div", null, el("dt", null, "Tạo tài khoản"), el("dd", null, `${created.day}/${created.month}/${created.year}`)),
        el("div", null, el("dt", null, "Mua sắm"), el("dd", null,
          el("a", { href: "#/orders" }, "Đơn của tôi"), " · ", el("a", { href: "#/tickets" }, "Vé của tôi"))))),
    logoutSection(signal));
}

/** @param {AbortSignal} signal */
function logoutSection(signal) {
  const error = el("p", { class: "form-error", role: "alert" });
  const button = el("button", { type: "button", class: "secondary-button", onClick: logout }, "Đăng xuất khỏi máy này");

  async function logout() {
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = "";
    try {
      await api.post("/api/auth/logout"); // không truyền signal: rời trang giữa chừng thì vẫn phải đăng xuất cho xong
    } catch (cause) {
      // Cookie HttpOnly chỉ server xóa được. Nói "đã đăng xuất" lúc này là nói dối: người ngồi sau vẫn vào được
      button.disabled = false;
      error.textContent = `Bạn CHƯA được đăng xuất. ${messageFor(cause)}`;
      return;
    }
    setUser(null);
    showToast("Đã đăng xuất.");
    if (!signal.aborted) location.replace("#/");
  }

  return el("section", { "aria-labelledby": "logout" }, el("h2", { id: "logout" }, "Đăng xuất"), error, button);
}
