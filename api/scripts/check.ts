// npm run check — MỘT lệnh cho mọi bước kiểm tra trước khi báo "xong" hoặc commit:
//   1) Postgres có chạy không   2) typecheck   3) toàn bộ test
//   4) quét bí mật              5) git status (file lạ, .env, node_modules)
//
// Vì sao kiểm tra Postgres TRƯỚC: DB tắt thì mọi test đều đỏ, trông y như code hỏng
// (đã xảy ra: 74 test đỏ chỉ vì Docker Desktop chưa bật). Lệnh này bỏ qua bước test
// và nói rõ nguyên nhân, để không ai đi "sửa" code đang đúng.
import { spawnSync } from "node:child_process";
import { reportScan, REPO_ROOT, scanRepo } from "./lib/secrets.ts";

type Outcome = "ĐẠT" | "LỖI" | "BỎ QUA";
const results: { step: string; outcome: Outcome; note?: string }[] = [];

function title(text: string) {
  console.log(`\n━━━ ${text} ━━━`);
}

// Chạy một lệnh npm, hiện output trực tiếp. Truyền cả chuỗi lệnh (không tách mảng
// tham số) để chạy giống nhau trên cmd.exe, PowerShell và bash.
function npmRun(script: string): boolean {
  const r = spawnSync(`npm run --silent ${script}`, { shell: true, stdio: "inherit" });
  return r.status === 0;
}

async function checkPostgres(): Promise<{ ok: boolean; note?: string }> {
  try {
    // import động: thiếu biến môi trường thì config.ts ném lỗi -> bắt được ở đây
    const { pool } = await import("../src/db.ts");
    try {
      await pool.query("SELECT 1");
      return { ok: true };
    } finally {
      await pool.end();
    }
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes("ECONNREFUSED") || msg.includes("timeout")) {
      return {
        ok: false,
        note: "Postgres không trả lời. Mở Docker Desktop, rồi chạy: docker start ticket-postgres",
      };
    }
    return { ok: false, note: msg };
  }
}

// ── 1. Postgres ─────────────────────────────────────────────────────────────
title("1/5 Postgres");
const db = await checkPostgres();
console.log(db.ok ? "  OK — kết nối được bằng user app" : `  ${db.note}`);
results.push({ step: "Postgres", outcome: db.ok ? "ĐẠT" : "LỖI", note: db.note });

// ── 2. Typecheck ────────────────────────────────────────────────────────────
title("2/5 Typecheck");
results.push({ step: "Typecheck", outcome: npmRun("typecheck") ? "ĐẠT" : "LỖI" });

// ── 3. Test ─────────────────────────────────────────────────────────────────
title("3/5 Test");
if (db.ok) {
  results.push({ step: "Test", outcome: npmRun("test") ? "ĐẠT" : "LỖI" });
} else {
  console.log("  Bỏ qua: Postgres không chạy, chạy test lúc này chỉ ra lỗi kết nối, không nói gì về code.");
  results.push({ step: "Test", outcome: "BỎ QUA", note: "Postgres không chạy" });
}

// ── 4. Quét bí mật ──────────────────────────────────────────────────────────
title("4/5 Quét bí mật");
try {
  results.push({ step: "Quét bí mật", outcome: reportScan(scanRepo()) ? "ĐẠT" : "LỖI" });
} catch (err) {
  console.log(`  ${(err as Error).message}`);
  results.push({ step: "Quét bí mật", outcome: "LỖI" });
}

// ── 5. git status ───────────────────────────────────────────────────────────
title("5/5 git status");
const status = spawnSync("git", ["status", "--short"], { cwd: REPO_ROOT, encoding: "utf8" }).stdout;
console.log(status.trim() === "" ? "  (sạch, không có thay đổi)" : status.replace(/^/gm, "  ").trimEnd());
const forbidden = status
  .split("\n")
  .filter((line) => /(^|\s|\/)(\.env|node_modules\/)/.test(line) && !line.includes(".env.example"));
if (forbidden.length > 0) {
  console.log("  ⚠ Có file KHÔNG được commit đang xuất hiện:", forbidden.map((l) => l.trim()).join(", "));
  results.push({ step: "git status", outcome: "LỖI", note: ".env hoặc node_modules xuất hiện" });
} else {
  results.push({ step: "git status", outcome: "ĐẠT", note: "chỉ để xem, hãy tự rà file lạ" });
}

// ── Tổng kết ────────────────────────────────────────────────────────────────
title("Tổng kết");
for (const r of results) {
  const icon = r.outcome === "ĐẠT" ? "✔" : r.outcome === "LỖI" ? "✖" : "–";
  console.log(`  ${icon} ${r.step.padEnd(12)} ${r.outcome}${r.note ? `  (${r.note})` : ""}`);
}
const allPassed = results.every((r) => r.outcome === "ĐẠT");
console.log(allPassed ? "\n✔ Tất cả đạt." : "\n✖ CHƯA ĐẠT — chưa được báo \"xong\" hay commit.");
if (!allPassed) process.exitCode = 1;
