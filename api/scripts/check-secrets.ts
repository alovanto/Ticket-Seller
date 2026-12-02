// npm run check:secrets — quét mật khẩu thật (từ .env) trong những gì sắp commit.
// Chỉ in OK / FOUND + tên biến, tên file. Không bao giờ in giá trị.
import { reportScan, scanRepo } from "./lib/secrets.ts";

try {
  console.log("Quét bí mật:");
  if (!reportScan(scanRepo())) process.exitCode = 1;
} catch (err) {
  console.error("❌", (err as Error).message);
  process.exitCode = 1;
}
