// npm run lab:attacker — "máy chủ của kẻ xấu": ghi lại mọi thứ được gửi tới /hung và hiện ra cho xem.
// Chỉ nghe trên máy mình, chỉ giữ trong bộ nhớ, tắt đi là mất.
import { createServer } from "node:http";

const HOST = "127.0.0.1";
const PORT = 9000;
const ORIGIN = `http://${HOST}:${PORT}`;
const MAX_BODY = 64 * 1024;
const MAX_ITEMS = 50;

type Item = { at: string; from: string; cookie: boolean; data: string };
const items: Item[] = [];

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const row = (i: Item) => `<li><p><b>${i.at}</b> · gửi từ ${escapeHtml(i.from)} · cookie kèm theo: ${i.cookie ? "CÓ" : "không"}</p>
<pre>${escapeHtml(i.data)}</pre></li>`;

const page = () => `<!doctype html><html lang="vi"><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Máy kẻ xấu</title>
<style>body{font:16px/1.5 system-ui;max-width:52rem;margin:2rem auto;padding:0 1rem;background:#111;color:#eee}
li{list-style:none;border-top:1px solid #555}ul{padding:0}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#222;padding:.75rem}</style>
<h1>Máy kẻ xấu (lab)</h1>
<p>${items.length === 0 ? "Chưa lấy được gì." : `Đã lấy được ${items.length} thứ, mới nhất ở trên.`} Trang tự tải lại mỗi 3 giây.</p>
<form method="post" action="/xoa"><button>Xóa hết</button></form><ul>${items.map(row).join("")}</ul></html>`;

const server = createServer((req, res) => {
  // Cookie không phân biệt CỔNG: mở bằng localhost:9000 thì trình duyệt tự gửi cookie của localhost:8088 sang đây,
  // giống như kẻ xấu ngồi cùng tên miền. Ngoài đời hắn ở tên miền khác, nên lab chỉ nhận đúng 127.0.0.1.
  if (req.headers.host !== `${HOST}:${PORT}`) {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end(`Hãy dùng đúng địa chỉ ${ORIGIN}`);
    return;
  }
  const url = new URL(req.url ?? "/", ORIGIN);
  let body = "";
  let tooBig = false;
  req.setEncoding("utf8");
  req.on("data", (chunk: string) => {
    if (body.length + chunk.length > MAX_BODY) tooBig = true;
    else body += chunk;
  });
  req.on("end", () => {
    if (url.pathname === "/hung") {
      items.unshift({
        at: new Date().toLocaleTimeString("vi-VN"),
        from: req.headers.origin ?? req.headers.referer ?? "không rõ",
        cookie: req.headers.cookie !== undefined,
        data: (body || (url.searchParams.get("d") ?? "") || "(trống)") + (tooBig ? "\n…(dài quá, đã cắt)" : ""),
      });
      items.length = Math.min(items.length, MAX_ITEMS);
      console.log(`Nhận được ${body.length || url.search.length} ký tự`);
      res.writeHead(204).end();
    } else if (url.pathname === "/xoa" && req.method === "POST") {
      items.length = 0;
      res.writeHead(303, { location: "/" }).end();
    } else if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page());
    } else {
      res.writeHead(404).end();
    }
  });
});

server.listen(PORT, HOST, () => console.log(`Máy kẻ xấu đang chờ ở ${ORIGIN} (nhận đồ ở ${ORIGIN}/hung). Ctrl+C để tắt.`));
