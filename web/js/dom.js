// NƠI DUY NHẤT tạo thẻ HTML. Mọi chữ (tên sự kiện, email...) vào trang dưới dạng VĂN BẢN, không bao giờ dưới
// dạng mã HTML: tên sự kiện là "<img src=x onerror=...>" thì người xem thấy đúng dòng chữ đó, không có gì chạy.
// Các cách chèn HTML từ chuỗi bị cấm trong cả thư mục web/ (api/test/frontend-safety.test.ts quét).

/** @typedef {Node | string | number | null | undefined | false} Child */
/** @typedef {Record<string, string | number | boolean | null | undefined | ((event: Event) => unknown)>} Props */

// Thẻ tự chạy mã, nhúng trang lạ hoặc đổi địa chỉ gốc: không màn hình nào cần
const FORBIDDEN_TAGS = new Set(["script", "iframe", "object", "embed", "base", "link", "meta", "style"]);
const URL_ATTRIBUTES = new Set(["href", "src", "action", "formaction"]);

// Chỉ địa chỉ trong trang mình: "#/..." hoặc "/..." ("//evil.com" là trang KHÁC nên bị loại).
// Văn bản an toàn KHÔNG cứu được chỗ này: href="javascript:..." vẫn chạy mã khi người dùng bấm vào link.
// "\" cũng bị loại: trình duyệt hiểu "/\evil.com" giống "//evil.com".
/** @param {string} url */
export function isInternalUrl(url) {
  return /^#\//.test(url) || (/^\/(?!\/)/.test(url) && !/[\\\t\n\r]/.test(url));
}

/**
 * Tạo một thẻ: el("a", { href: "#/", class: "logo" }, "Ticket Seller")
 * - onClick, onSubmit...: phải là HÀM -> gắn bằng addEventListener
 * - true -> thuộc tính không giá trị (disabled); false / null / undefined -> bỏ qua
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Props | null} [props]
 * @param {...(Child | Child[])} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, props, ...children) {
  if (FORBIDDEN_TAGS.has(tag.toLowerCase())) throw new Error(`Không được tạo thẻ <${tag}>`);
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    const lower = name.toLowerCase();
    if (lower.startsWith("on")) {
      // Chuỗi ở đây sẽ thành mã chạy được -> chỉ nhận hàm
      if (typeof value !== "function") throw new Error(`${name} phải là một hàm`);
      node.addEventListener(lower.slice(2), value);
      continue;
    }
    if (value === false || value === null || value === undefined) continue;
    if (typeof value === "function") throw new Error(`Thuộc tính ${name} không nhận hàm`);
    if (lower === "style" || lower === "srcdoc") throw new Error(`Không được đặt thuộc tính ${name}, hãy dùng class`);
    if (URL_ATTRIBUTES.has(lower) && !isInternalUrl(String(value))) {
      throw new Error(`Địa chỉ không được phép ở ${name}`);
    }
    node.setAttribute(name, value === true ? "" : String(value));
  }
  append(node, children);
  return node;
}

/** @param {Node} parent @param {(Child | Child[])[]} children */
function append(parent, children) {
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** Thay toàn bộ nội dung của một thẻ. @param {Element} parent @param {...Node} children */
export function replaceContent(parent, ...children) {
  parent.replaceChildren(...children);
}
