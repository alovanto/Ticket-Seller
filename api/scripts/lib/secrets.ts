// Quét bí mật: tìm GIÁ TRỊ THẬT của mật khẩu (lấy từ .env) trong những gì sắp commit.
//
// Vì sao cần script: AGENTS.md cấm AI agent đọc .env, nhưng muốn biết diff có chứa
// mật khẩu thật hay không thì phải biết mật khẩu thật. Script làm thay việc đó và
// CHỈ in tên biến + tên file, KHÔNG BAO GIỜ in giá trị.
//
// Phần dò tìm (pickSecrets, findLeaks) là hàm thuần — không đọc file, không gọi git —
// nên test được bằng dữ liệu giả (test/secrets.test.ts).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

// api/scripts/lib -> ../../.. = thư mục gốc repo
export const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

// Biến nào trong .env bị coi là bí mật
const SECRET_NAME = /PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY/i;
// Giá trị quá ngắn dễ trùng chữ bình thường (vd "1234") -> bỏ qua, tránh báo nhầm.
// Mật khẩu thật của dự án đã bị config.ts bắt dài >= 16 ký tự.
const MIN_SECRET_LENGTH = 8;

export type Secret = { label: string; value: string };
export type Leak = { label: string; file: string };

// Từ nội dung .env đã parse: lấy các biến có tên giống bí mật và đủ dài
export function pickSecrets(env: Record<string, string | undefined>): Secret[] {
  return Object.entries(env)
    .filter(([name, value]) => SECRET_NAME.test(name) && (value?.length ?? 0) >= MIN_SECRET_LENGTH)
    .map(([name, value]) => ({ label: name, value: value as string }));
}

// Tìm bí mật trong một bản diff (định dạng `git diff`). Chỉ xét dòng thêm (+) / bớt (-),
// bỏ qua dòng tiêu đề "+++ b/..." và "--- a/...". Trả về (tên biến, file) — không có giá trị.
export function findLeaks(diff: string, secrets: Secret[]): Leak[] {
  const leaks = new Map<string, Leak>();
  let file = "(không rõ file)";
  for (const line of diff.split("\n")) {
    const header = /^diff --git a\/.+ b\/(.+)$/.exec(line);
    if (header?.[1]) {
      file = header[1];
      continue;
    }
    if (line.startsWith("+++ ") || line.startsWith("--- ")) continue;
    if (!line.startsWith("+") && !line.startsWith("-")) continue;
    for (const s of secrets) {
      if (line.includes(s.value)) leaks.set(`${s.label}|${file}`, { label: s.label, file });
    }
  }
  return [...leaks.values()];
}

// Tìm bí mật trong nội dung một file nguyên vẹn (dùng cho file mới chưa được git theo dõi)
export function findLeaksInFile(content: string, file: string, secrets: Secret[]): Leak[] {
  return secrets.filter((s) => content.includes(s.value)).map((s) => ({ label: s.label, file }));
}

function git(args: string[]): string {
  const r = spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} lỗi: ${r.stderr.trim()}`);
  return r.stdout;
}

export type ScanResult =
  | { status: "skipped"; reason: string }
  | { status: "ok"; secretCount: number }
  | { status: "found"; leaks: Leak[] };

// Quét toàn bộ những gì CÓ THỂ được commit: đã stage, chưa stage, và file mới chưa theo dõi.
export function scanRepo(): ScanResult {
  const leaks: Leak[] = [];

  // .env tuyệt đối không được git theo dõi (kể cả khi .gitignore bị sửa nhầm)
  if (git(["ls-files", "--cached", "--", ".env"]).trim() !== "") {
    leaks.push({ label: "file .env", file: ".env (đang được git theo dõi!)" });
  }

  const envFile = path.join(REPO_ROOT, ".env");
  if (!existsSync(envFile)) {
    return leaks.length > 0 ? { status: "found", leaks } : { status: "skipped", reason: "không có file .env" };
  }
  const secrets = pickSecrets(parseEnv(readFileSync(envFile, "utf8")));

  for (const diff of [git(["diff", "--cached", "--no-color"]), git(["diff", "--no-color"])]) {
    leaks.push(...findLeaks(diff, secrets));
  }

  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean);
  for (const rel of untracked) {
    const abs = path.join(REPO_ROOT, rel);
    if (statSync(abs).size > 1024 * 1024) continue; // bỏ qua file > 1 MB (không phải code)
    leaks.push(...findLeaksInFile(readFileSync(abs, "utf8"), rel, secrets));
  }

  const unique = [...new Map(leaks.map((l) => [`${l.label}|${l.file}`, l])).values()];
  return unique.length > 0 ? { status: "found", leaks: unique } : { status: "ok", secretCount: secrets.length };
}

// In kết quả. KHÔNG in giá trị bí mật. Trả về true nếu an toàn.
export function reportScan(result: ScanResult): boolean {
  if (result.status === "skipped") {
    console.log(`  OK (bỏ qua: ${result.reason})`);
    return true;
  }
  if (result.status === "ok") {
    console.log(`  OK — không thấy ${result.secretCount} bí mật trong .env xuất hiện ở thay đổi nào`);
    return true;
  }
  console.log("  FOUND — có bí mật trong thay đổi sắp commit:");
  for (const l of result.leaks) console.log(`    - ${l.label} trong ${l.file}`);
  console.log("  Gỡ giá trị đó ra khỏi file (và khỏi stage) trước khi commit.");
  return false;
}
