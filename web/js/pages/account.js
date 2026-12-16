// Tài khoản. Bản vẽ: docs/wireframes/07-tai-khoan.html
// Mật khẩu chỉ nằm trong ô nhập và trong request: không vào biến dùng chung, storage, URL hay log.
import { api, ApiError } from "../api.js";
import { countDownRetry } from "../components/retry-countdown.js";
import { showToast } from "../components/toast.js";
import { el } from "../dom.js";
import { formatDate } from "../format.js";
import { messageFor } from "../messages.js";
import { isSessionLost, loginUrl } from "../router.js";
import { setUser } from "../state.js";
import { DEFAULT_WAIT_SECONDS, PASSWORD_MAX, PASSWORD_MIN, PASSWORD_RULE, passwordLength } from "./auth.js";

/** @typedef {"current" | "next"} Field */

const WRONG_CURRENT = "Mật khẩu hiện tại không đúng.";
const UNCHANGED = "Mật khẩu mới phải khác mật khẩu hiện tại.";
const CHANGE = "Đổi mật khẩu";

/** @param {import("../router.js").PageContext} context */
export async function accountPage({ signal }) {
  // Luôn hỏi lại server, không dùng tên đang nhớ: tab khác có thể đã đăng xuất hoặc đổi sang tài khoản khác
  /** @type {import("../state.js").User} */
  const user = (await api.get("/api/auth/me", { signal })).user;
  setUser(user);

  return el("article", { class: "account" },
    el("h1", null, "Tài khoản"),
    el("section", { "aria-labelledby": "info" },
      el("h2", { id: "info" }, "Thông tin"),
      el("dl", null,
        el("div", null, el("dt", null, "Email"), el("dd", null, user.email)),
        el("div", null, el("dt", null, "Tạo tài khoản"), el("dd", null, formatDate(user.created_at))),
        el("div", null, el("dt", null, "Mua sắm"), el("dd", null,
          el("a", { href: "#/orders" }, "Đơn của tôi"), " · ", el("a", { href: "#/tickets" }, "Vé của tôi"))))),
    passwordSection(user.email, signal),
    logoutSection(signal));
}

/**
 * Kiểm tra sớm cho đỡ một lượt gửi. Server vẫn kiểm tra lại tất cả.
 * @param {{ current: string, next: string }} input
 * @returns {Partial<Record<Field, string>>}
 */
export function checkPasswords({ current, next }) {
  /** @type {Partial<Record<Field, string>>} */
  const errors = {};
  if (current === "") errors.current = "Vui lòng nhập mật khẩu hiện tại.";
  const length = passwordLength(next);
  if (length === 0) errors.next = "Vui lòng nhập mật khẩu mới.";
  else if (length < PASSWORD_MIN || length > PASSWORD_MAX) errors.next = PASSWORD_RULE;
  else if (next.normalize("NFKC") === current.normalize("NFKC")) errors.next = UNCHANGED;
  return errors;
}

/** Lỗi của server -> câu gì, hiện ở đâu. @param {unknown} error @returns {{ place: Field | "form", text: string }} */
export function placePasswordError(error) {
  switch (error instanceof ApiError ? error.code : "") {
    case "INVALID_CURRENT_PASSWORD":
    case "VALIDATION_ERROR": // ô mới đã kiểm tra độ dài rồi, nên chỉ có thể là ô hiện tại dài quá mức server chịu đọc
      return { place: "current", text: WRONG_CURRENT };
    case "PASSWORD_UNCHANGED": return { place: "next", text: UNCHANGED };
    case "PASSWORD_TOO_SHORT":
    case "PASSWORD_TOO_LONG": return { place: "next", text: PASSWORD_RULE };
    case "TOO_MANY_ATTEMPTS": return { place: "form", text: "Bạn đã thử quá nhiều lần. Vui lòng chờ một chút." };
    // Server có thể đã đổi xong mà câu trả lời bị mất: nói "đổi thất bại" là có thể nói sai
    case "NETWORK_ERROR": return {
      place: "form",
      text: "Mất kết nối nên chưa rõ mật khẩu đã đổi hay chưa. Nếu bị đăng xuất, hãy thử mật khẩu mới trước.",
    };
  }
  return { place: "form", text: `Chưa đổi được mật khẩu. ${messageFor(error)}` };
}

/** @param {string} email @param {AbortSignal} signal */
function passwordSection(email, signal) {
  // KHÔNG đặt maxlength: trình duyệt sẽ lặng lẽ cắt mật khẩu dán vào
  /** @param {string} id @param {string} describedby */
  const input = (id, describedby) =>
    el("input", { id, type: "password", autocomplete: id, required: true, "aria-describedby": describedby });
  const fields = {
    current: input("current-password", "current-error"),
    next: input("new-password", "new-hint new-error"),
  };
  const messages = {
    current: el("p", { class: "field-error", id: "current-error" }),
    next: el("p", { class: "field-error", id: "new-error" }),
    form: el("p", { class: "form-error", role: "alert" }),
  };
  const submit = el("button", { type: "submit" }, CHANGE);
  /** @param {string} label @param {boolean} disabled */
  const setSubmit = (label, disabled) => {
    submit.textContent = label;
    submit.disabled = disabled;
  };

  function clearErrors() {
    for (const message of Object.values(messages)) message.textContent = "";
    for (const field of Object.values(fields)) field.removeAttribute("aria-invalid");
  }

  /** @param {Field} field @param {string} text */
  function showFieldError(field, text) {
    messages[field].textContent = text;
    fields[field].setAttribute("aria-invalid", "true");
  }

  /** @param {Event} event */
  async function change(event) {
    event.preventDefault();
    if (submit.disabled) return;
    clearErrors();
    const errors = checkPasswords({ current: fields.current.value, next: fields.next.value });
    if (errors.next) showFieldError("next", errors.next);
    if (errors.current) showFieldError("current", errors.current);
    if (errors.current || errors.next) {
      fields[errors.current ? "current" : "next"].focus();
      return;
    }

    setSubmit("Đang đổi…", true);
    try {
      // Không truyền signal: rời trang giữa chừng thì server vẫn đổi, phải nhận được cookie phiên mới
      await api.post("/api/auth/password", {
        body: { current_password: fields.current.value, new_password: fields.next.value },
      });
    } catch (error) {
      showError(error);
      return;
    }
    fields.current.value = fields.next.value = "";
    setSubmit(CHANGE, false);
    showToast("Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.");
  }

  /** @param {unknown} error */
  function showError(error) {
    const changedElsewhere = error instanceof ApiError && error.code === "PASSWORD_CHANGED_CONCURRENTLY";
    if (changedElsewhere) {
      showToast("Mật khẩu vừa được đổi ở nơi khác. Vui lòng đăng nhập lại.", { error: true });
      setUser(null);
    }
    if (changedElsewhere || isSessionLost(error)) {
      if (!signal.aborted) location.replace(loginUrl("#/account"));
      return;
    }
    const { place, text } = placePasswordError(error);
    if (signal.aborted) {
      showToast(text, { error: true });
      return;
    }
    if (error instanceof ApiError && error.code === "TOO_MANY_ATTEMPTS") {
      messages.form.textContent = text;
      countDownRetry(error.retryAfter ?? DEFAULT_WAIT_SECONDS, {
        signal,
        onTick: (left) => setSubmit(`Thử lại sau ${left} giây`, true),
        onDone: () => { clearErrors(); setSubmit(CHANGE, false); },
      });
      return;
    }
    setSubmit(CHANGE, false);
    if (place === "form") {
      messages.form.textContent = text;
      return;
    }
    if (place === "current") fields.current.value = "";
    showFieldError(place, text);
    fields[place].focus();
  }

  return el("section", { "aria-labelledby": "pw" },
    el("h2", { id: "pw" }, CHANGE),
    el("form", { id: "pw-form", method: "post", novalidate: true, onSubmit: change },
      // Cho trình quản lý mật khẩu biết đây là tài khoản nào; người dùng không thấy ô này
      el("input", { type: "text", autocomplete: "username", value: email, hidden: true, readonly: true }),
      el("div", { class: "password-fields" },
        el("div", null, el("label", { for: "current-password" }, "Mật khẩu hiện tại"), fields.current, messages.current),
        el("div", null, el("label", { for: "new-password" }, "Mật khẩu mới"), fields.next, messages.next,
          el("p", { class: "hint", id: "new-hint" }, `${PASSWORD_MIN} đến ${PASSWORD_MAX} ký tự, khác mật khẩu hiện tại.`))),
      messages.form,
      submit,
      el("p", { class: "hint" }, "Sau khi đổi, mọi thiết bị khác sẽ bị đăng xuất. Máy này vẫn giữ đăng nhập.")));
}

/** @param {AbortSignal} signal */
function logoutSection(signal) {
  const error = el("p", { class: "form-error", role: "alert" });
  const here = el("button", { type: "button", class: "secondary-button", onClick: () => logout("/api/auth/logout") },
    "Đăng xuất khỏi máy này");
  const everywhere = el("button", {
    type: "button", class: "secondary-button", "aria-expanded": "false", "aria-controls": "logout-all",
    onClick: () => showConfirm(Boolean(confirm.hidden)),
  }, "Đăng xuất khỏi mọi thiết bị…");
  const yes = el("button", { type: "button", onClick: () => logout("/api/auth/logout-all") }, "Đăng xuất tất cả");
  const cancel = el("button", {
    type: "button", class: "secondary-button",
    onClick: () => { showConfirm(false); everywhere.focus(); },
  }, "Hủy");
  /** @type {HTMLDivElement} */
  const confirm = el("div", { class: "confirm", id: "logout-all", hidden: true },
    el("b", null, "Đăng xuất khỏi mọi thiết bị?"),
    el("p", null,
      "Điện thoại, máy tính khác và cả máy này đều phải đăng nhập lại. Dùng khi bạn nghi ai đó đang dùng tài khoản của mình. Nếu nghi lộ mật khẩu, hãy ",
      el("b", null, "đổi mật khẩu"), " thay vì chỉ đăng xuất."),
    el("div", { class: "buttons" }, yes, cancel));

  /** @param {boolean} visible */
  function showConfirm(visible) {
    confirm.hidden = !visible;
    everywhere.setAttribute("aria-expanded", String(visible));
  }

  /** @param {string} path */
  async function logout(path) {
    if (here.disabled) return;
    here.disabled = everywhere.disabled = yes.disabled = true;
    error.textContent = "";
    try {
      await api.post(path); // không truyền signal: rời trang giữa chừng thì vẫn phải đăng xuất cho xong
    } catch (cause) {
      if (isSessionLost(cause)) {
        if (!signal.aborted) location.replace(loginUrl("#/account"));
        return;
      }
      // Cookie HttpOnly chỉ server xóa được. Nói "đã đăng xuất" lúc này là nói dối: người ngồi sau vẫn vào được
      here.disabled = everywhere.disabled = yes.disabled = false;
      error.textContent = `Bạn CHƯA được đăng xuất. ${messageFor(cause)}`;
      return;
    }
    setUser(null);
    showToast("Đã đăng xuất.");
    if (!signal.aborted) location.replace("#/");
  }

  return el("section", { "aria-labelledby": "logout" },
    el("h2", { id: "logout" }, "Đăng xuất"),
    error,
    el("div", { class: "buttons" }, here, everywhere),
    confirm);
}
