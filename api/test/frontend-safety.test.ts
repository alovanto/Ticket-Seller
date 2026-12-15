// "Người gác cổng" của web/: chặn các cách viết mở đường cho XSS và mã từ bên ngoài. Không cần DB.
// Quét chữ đơn giản nên bắt cả trong comment: cứ viết comment bằng lời khác.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const WEB = fileURLToPath(new URL("../../web", import.meta.url));

const RULES: { name: string; files: RegExp; pattern: RegExp }[] = [
  {
    name: "chèn HTML từ chuỗi (dùng el() trong dom.js)",
    files: /\.(js|html)$/,
    pattern: /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|setHTMLUnsafe|parseFromString|srcdoc=/,
  },
  { name: "chạy mã từ chuỗi", files: /\.(js|html)$/, pattern: /\beval\s*\(|new\s+Function\b|set(Timeout|Interval)\s*\(\s*["'`]/ },
  { name: "tạo thẻ ngoài dom.js", files: /^(?!js[\\/]dom\.js$).*\.js$/, pattern: /createElement(NS)?\s*\(|setAttributeNS?\s*\(\s*["'`](on|href|src)/ },
  { name: "gọi mạng ngoài api.js", files: /^(?!js[\\/]api\.js$).*\.js$/, pattern: /\bfetch\s*\(|XMLHttpRequest|sendBeacon|new\s+WebSocket/ },
  { name: "mã viết thẳng trong HTML (CSP sẽ chặn, việc 7.11)", files: /\.html$/, pattern: /<script(?![^>]*\ssrc=)|\son\w+\s*=|\sstyle\s*=|<style/i },
  { name: "tải từ trang khác (CDN)", files: /\.(js|html|css)$/, pattern: /(src|href)\s*=\s*["']?(https?:)?\/\/|url\(\s*["']?(https?:)?\/\/|@import|from\s+["']https?:/i },
];

function violations(file: string, text: string): string[] {
  return RULES.filter((r) => r.files.test(file)).flatMap((r) =>
    text.split("\n").flatMap((line, i) => (r.pattern.test(line) ? [`${file}:${i + 1} ${r.name}: ${line.trim().slice(0, 100)}`] : [])),
  );
}

describe("web/: không có đường cho XSS và mã lạ", () => {
  const files = readdirSync(WEB, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(WEB, join(d.parentPath, d.name)));

  it("mọi file trong web/ đều sạch", () => {
    assert.ok(files.some((f) => f.endsWith("dom.js")), "không tìm thấy web/js/dom.js: quét nhầm thư mục?");
    const text = files.filter((f) => /\.(js|html|css)$/.test(f));
    assert.deepEqual(text.flatMap((f) => violations(f, readFileSync(join(WEB, f), "utf8"))), []);
  });

  it("chỉ có loại file dành cho trình duyệt (web/ được gửi ra ngoài nguyên vẹn)", () => {
    assert.deepEqual(files.filter((f) => !/\.(html|css|js|woff2)$|LICENSE\.(md|txt)$/.test(f)), []);
  });

  // Bản thân người gác cổng phải tỉnh: đưa hàng cấm vào thì phải kêu
  for (const [file, bad] of [
    ["js/pages/x.js", "box.innerHTML = event.name;"],
    ["js/pages/x.js", "setTimeout('alert(1)', 10)"],
    ["js/pages/x.js", "const a = document.createElement('a')"],
    ["js/pages/x.js", "await fetch('/api/events')"],
    ["js/pages/x.js", "import x from 'https://cdn.example/x.js'"],
    ["index.html", "<script>alert(1)</script>"],
    ["index.html", '<img src="/x.png" onerror="alert(1)">'],
    ["index.html", '<script src="https://cdn.example/x.js"></script>'],
    ["css/x.css", "@import url(https://fonts.googleapis.com/css2);"],
  ] as const) {
    it(`bắt được: ${bad}`, () => assert.notDeepEqual(violations(file, bad), []));
  }
});
