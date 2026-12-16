// Đăng nhập và Đăng ký. Bản vẽ: docs/wireframes/04-dang-nhap-dang-ky.html
// Mật khẩu chỉ nằm trong ô nhập và trong request: không vào biến dùng chung, storage, URL hay log.
import { api, ApiError } from "../api.js";
import { showToast } from "../components/toast.js";
import { el, replaceContent } from "../dom.js";
import { messageFor } from "../messages.js";
import { ensureUser, getUser, setUser } from "../state.js";

/** @typedef {import("../router.js").PageContext} PageContext */
/** @typedef {"email" | "password"} Field */

const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
const PASSWORD_RULE = `Mật khẩu cần từ ${PASSWORD_MIN} đến ${PASSWORD_MAX} ký tự.`;
const BAD_EMAIL = "Email chưa đúng định dạng.";
const BAD_CREDENTIALS = "Sai email hoặc mật khẩu.";
const DEFAULT_WAIT_SECONDS = 30; // 429 mà thiếu Retry-After

const LOGIN = { title: "Đăng nhập", submit: "Đăng nhập", sending: "Đang đăng nhập…", autocomplete: "current-password" };
const REGISTER = { title: "Tạo tài khoản", submit: "Tạo tài khoản", sending: "Đang tạo tài khoản…", autocomplete: "new-password" };

// Email mang từ Đăng ký sang Đăng nhập. Không đưa lên URL: URL nằm lại trong lịch sử trình duyệt
let carriedEmail = "";

/**
 * Trang cần quay lại sau khi đăng nhập. CHỈ nhận màn hình của chính trang này. Nếu nhận mọi địa chỉ, kẻ xấu gửi
 * link thật kèm next=https://trang-gia: nạn nhân đăng nhập ở trang thật rồi bị đưa sang trang giả (open redirect).
 * @param {string | null} value
 */
export function safeNext(value) {
  return value !== null && /^#\/[A-Za-z0-9/_-]*$/.test(value) ? value : null;
}

/**
 * Kiểm tra sớm cho đỡ một lượt gửi. Server vẫn kiểm tra lại tất cả.
 * @param {{ email: string, password: string }} input
 * @param {boolean} registering
 * @returns {Partial<Record<Field, string>>}
 */
export function checkInput({ email, password }, registering) {
  /** @type {Partial<Record<Field, string>>} */
  const errors = {};
  if (email.trim() === "") errors.email = "Vui lòng nhập email.";
  else if (!email.includes("@")) errors.email = BAD_EMAIL;

  // Đếm giống server: sau khi chuẩn hóa, "ệ" là 1 ký tự dù gõ bằng bộ gõ nào
  const length = [...password.normalize("NFKC")].length;
  if (length === 0) errors.password = "Vui lòng nhập mật khẩu.";
  else if (registering && (length < PASSWORD_MIN || length > PASSWORD_MAX)) errors.password = PASSWORD_RULE;
  return errors;
}

/**
 * Lỗi của server -> câu gì, hiện ở đâu.
 * @param {unknown} error
 * @param {boolean} registering
 * @returns {{ place: Field | "form", text: string }}
 */
export function placeError(error, registering) {
  const code = error instanceof ApiError ? error.code : "";
  if (code === "EMAIL_TAKEN") return { place: "email", text: "Email này đã có tài khoản." };
  if (code === "INVALID_EMAIL") return { place: "email", text: BAD_EMAIL };
  if (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG") return { place: "password", text: PASSWORD_RULE };
  return {
    place: "form",
    text: messageFor(error, {
      INVALID_CREDENTIALS: BAD_CREDENTIALS,
      TOO_MANY_ATTEMPTS: "Bạn đã thử quá nhiều lần. Vui lòng chờ một chút.", // số giây đếm lùi nằm trên nút
      // Đăng nhập với mật khẩu dài hơn mức server chịu đọc: chắc chắn không phải mật khẩu của ai
      ...(registering ? {} : { VALIDATION_ERROR: BAD_CREDENTIALS }),
    }),
  };
}

/** @param {PageContext} context */
export const loginPage = (context) => authPage(context, false);
/** @param {PageContext} context */
export const registerPage = (context) => authPage(context, true);

/** @param {PageContext} context @param {boolean} registering */
function authPage({ query, signal }, registering) {
  const text = registering ? REGISTER : LOGIN;
  const next = safeNext(query.get("next"));
  const withNext = (/** @type {string} */ path) => (next ? `${path}?next=${encodeURIComponent(next)}` : path);
  // replace: bấm Back sau khi đăng nhập không quay lại form
  const leave = () => { if (!signal.aborted) location.replace(next ?? "#/"); };

  if (getUser()) {
    leave();
    return el("div", null);
  }
  // Vừa mở trang nên có thể chưa biết là ai: cứ hiện form, biết là đã đăng nhập rồi thì chuyển đi
  void ensureUser().then(() => { if (getUser()) leave(); });

  const email = el("input", {
    id: "email", type: "email", autocomplete: "username", maxlength: 320, required: true, "aria-describedby": "email-error",
  });
  // KHÔNG đặt maxlength: trình duyệt sẽ lặng lẽ cắt mật khẩu dán vào, lần sau không đăng nhập được
  const password = el("input", {
    id: "password", type: "password", autocomplete: text.autocomplete, required: true,
    "aria-describedby": registering ? "password-hint password-error" : "password-error",
  });
  if (!registering) {
    email.value = carriedEmail;
    carriedEmail = "";
  }
  const fields = { email, password };
  const messages = {
    email: el("p", { class: "field-error", id: "email-error" }),
    password: el("p", { class: "field-error", id: "password-error" }),
    form: el("p", { class: "form-error", role: "alert" }),
  };

  const reveal = el("button", {
    type: "button", class: "reveal", "aria-label": "Hiện mật khẩu", "aria-pressed": "false",
    onClick: () => showPassword(password.type === "password"),
  }, "Hiện");
  /** @param {boolean} visible */
  function showPassword(visible) {
    password.type = visible ? "text" : "password";
    reveal.setAttribute("aria-pressed", String(visible));
  }

  const submit = el("button", { type: "submit" }, text.submit);
  /** @param {string} label @param {boolean} disabled */
  function setSubmit(label, disabled) {
    submit.textContent = label;
    submit.disabled = disabled;
  }

  function clearErrors() {
    for (const message of Object.values(messages)) message.textContent = "";
    for (const input of Object.values(fields)) input.removeAttribute("aria-invalid");
  }

  /** @param {Field} field @param {string} message */
  function showFieldError(field, message) {
    messages[field].textContent = message;
    fields[field].setAttribute("aria-invalid", "true");
  }

  /** Bị chặn tạm (429): nút đếm lùi rồi tự bật lại. @param {number} seconds */
  function countDown(seconds) {
    // So với mốc thời gian, không trừ dần: tab ẩn thì trình duyệt làm chậm hẹn giờ, trừ dần sẽ đếm thiếu
    const until = performance.now() + seconds * 1000;
    const tick = () => {
      if (signal.aborted) return;
      const left = Math.ceil((until - performance.now()) / 1000);
      if (left <= 0) {
        clearErrors();
        setSubmit(text.submit, false);
        return;
      }
      setSubmit(`Thử lại sau ${left} giây`, true);
      setTimeout(tick, 1000);
    };
    tick();
  }

  /** @param {unknown} error */
  function showError(error) {
    const { place, text: message } = placeError(error, registering);
    if (!registering) password.value = "";
    if (error instanceof ApiError && error.code === "TOO_MANY_ATTEMPTS") {
      messages.form.textContent = message;
      countDown(error.retryAfter ?? DEFAULT_WAIT_SECONDS);
      return;
    }
    setSubmit(text.submit, false);
    if (place === "form") {
      messages.form.textContent = message;
      if (!registering) password.focus(); // vừa bị xóa trắng: gõ lại được ngay
      return;
    }
    showFieldError(place, message);
    if (error instanceof ApiError && error.code === "EMAIL_TAKEN") {
      replaceContent(messages.email, el("span", null, `${message} `),
        el("a", { href: withNext("#/login"), onClick: () => { carriedEmail = email.value; } }, "Đăng nhập"));
    }
    fields[place].focus();
  }

  /** @param {Event} event */
  async function send(event) {
    event.preventDefault();
    if (submit.disabled) return;
    clearErrors();
    const input = { email: email.value, password: password.value };
    const errors = checkInput(input, registering);
    if (errors.password) showFieldError("password", errors.password);
    if (errors.email) showFieldError("email", errors.email);
    if (errors.email || errors.password) {
      (errors.email ? email : password).focus();
      return;
    }

    showPassword(false);
    setSubmit(text.sending, true);
    // Không truyền signal: rời trang giữa chừng thì server vẫn cấp phiên, phải nhận trả lời để thanh điều hướng vẽ đúng
    try {
      if (registering) await api.post("/api/auth/register", { body: input });
    } catch (error) {
      showError(error);
      return;
    }
    try {
      setUser((await api.post("/api/auth/login", { body: input })).user);
      leave();
    } catch (error) {
      if (!registering) {
        showError(error);
        return;
      }
      // Tài khoản ĐÃ tạo, chỉ bước đăng nhập hỏng: không được báo như thể đăng ký thất bại
      showToast("Đã tạo tài khoản. Vui lòng đăng nhập.");
      if (signal.aborted) return;
      carriedEmail = input.email;
      location.replace(withNext("#/login"));
    }
  }

  return el("section", { class: "auth" },
    el("h1", null, text.title),
    !registering && next && el("p", { class: "notice" },
      next.startsWith("#/events/") ? "Đăng nhập để tiếp tục giữ chỗ." : "Bạn cần đăng nhập để xem trang này."),
    // method="post": lỡ JS hỏng, gửi kiểu mặc định (GET) sẽ đưa dữ liệu lên URL
    el("form", { method: "post", novalidate: true, onSubmit: send },
      el("div", { class: "field" }, el("label", { for: "email" }, "Email"), email, messages.email),
      el("div", { class: "field" },
        el("label", { for: "password" }, "Mật khẩu"),
        el("div", { class: "password-row" }, password, reveal),
        messages.password,
        registering && el("p", { class: "hint", id: "password-hint" },
          `${PASSWORD_MIN} đến ${PASSWORD_MAX} ký tự. Nên dùng một câu dài dễ nhớ, ví dụ ba bốn từ ghép lại.`)),
      messages.form,
      submit),
    registering
      ? el("p", { class: "switch" }, "Đã có tài khoản? ", el("a", { href: withNext("#/login") }, "Đăng nhập"))
      : el("p", { class: "switch" }, "Chưa có tài khoản? ", el("a", { href: withNext("#/register") }, "Đăng ký")));
}
