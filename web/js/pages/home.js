// TẠM: danh sách thật làm ở việc 7.6.1. Trang này chỉ chứng minh lớp nền nối được với API.
import { api } from "../api.js";
import { el } from "../dom.js";
import { formatDateTime } from "../format.js";

/** @param {import("../router.js").PageContext} context */
export async function homePage({ signal }) {
  /** @type {{ events: { name: string, starts_at: string }[] }} */
  const { events } = await api.get("/api/events", { signal });
  return el("div", null,
    el("h1", null, "Sự kiện"),
    el("ul", null, events.map((e) => el("li", null, `${e.name} · ${formatDateTime(e.starts_at)}`))));
}
