import { el } from "../dom.js";

export function notFoundPage() {
  return el("div", { class: "state" },
    el("h1", null, "Không tìm thấy trang này"),
    el("p", null, "Địa chỉ có thể đã sai, hoặc màn hình này chưa được làm xong."),
    el("a", { href: "#/", role: "button" }, "Về trang sự kiện"));
}
