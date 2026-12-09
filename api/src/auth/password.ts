// Băm và kiểm tra mật khẩu (phase 5). CHỈ file này biết thuật toán là gì.
// Đổi thuật toán (vd sang argon2id) hay tham số sau này: sửa ở đây + config, phần còn lại không đổi.
//
// Định dạng lưu trong DB (theo kiểu PHC string, giống Django/passlib):
//   $scrypt$ln=15,r=8,p=3$<muối base64>$<kết quả băm base64>
// Chuỗi TỰ GHI tham số đã dùng -> kiểm tra hash cũ luôn dùng đúng tham số cũ, dù config đã đổi.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { config } from "../config.ts";

export type ScryptParams = { logN: number; r: number; p: number };

const SALT_BYTES = 16; // muối ngẫu nhiên: 2 người cùng mật khẩu vẫn ra 2 hash khác nhau
const KEY_BYTES = 32;
const HASH_PATTERN = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

// Chuẩn hóa Unicode TRƯỚC khi băm. Chữ "ệ" có thể là 1 ký tự hoặc "e" + 2 dấu ghép, tùy bộ gõ
// (Unikey trên Windows, bàn phím Mac/iPhone...). Không chuẩn hóa -> đặt mật khẩu trên laptop,
// gõ đúng từng chữ trên điện thoại vẫn bị báo sai. NFKC: dạng gộp, và gộp cả ký tự "trông giống nhau".
export function normalizePassword(password: string): string {
  return password.normalize("NFKC");
}

// Số ký tự người dùng THẤY (code point), không phải số đơn vị UTF-16 của JavaScript
export function passwordLength(password: string): number {
  return [...normalizePassword(password)].length;
}

function derive(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const N = 2 ** params.logN;
  return new Promise((resolve, reject) => {
    // maxmem: Node mặc định chỉ cho 32 MiB, vừa sát tham số mặc định -> cho dư gấp đôi nhu cầu thật
    scrypt(normalizePassword(password), salt, KEY_BYTES, { N, r: params.r, p: params.p, maxmem: 256 * N * params.r },
      (err, key) => (err ? reject(err) : resolve(key)));
  });
}

const b64 = (buf: Buffer) => buf.toString("base64").replace(/=+$/, ""); // PHC bỏ dấu "=" ở cuối

export async function hashPassword(password: string, params: ScryptParams = config.auth.scrypt): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, params);
  return `$scrypt$ln=${params.logN},r=${params.r},p=${params.p}$${b64(salt)}$${b64(key)}`;
}

export type VerifyResult = {
  ok: boolean;
  // Mật khẩu đúng nhưng hash được tạo bằng tham số CŨ -> nên băm lại theo tham số hiện tại
  // (bước đăng nhập sẽ làm: nâng cấp dần cả hệ thống mà không ai phải đổi mật khẩu)
  needsRehash: boolean;
};

export async function verifyPassword(
  password: string,
  stored: string,
  current: ScryptParams = config.auth.scrypt,
): Promise<VerifyResult> {
  const m = HASH_PATTERN.exec(stored);
  // Hash hỏng / thuật toán lạ = dữ liệu sai hoặc bug -> lỗi 500 để người vận hành biết,
  // KHÔNG lặng lẽ trả "sai mật khẩu" (sẽ che mất sự cố).
  if (!m) throw new Error("password_hash không đúng định dạng $scrypt$...");
  const params = { logN: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  const salt = Buffer.from(m[4] as string, "base64");
  const expected = Buffer.from(m[5] as string, "base64");
  if (expected.length !== KEY_BYTES) throw new Error("password_hash có độ dài khóa sai");

  const actual = await derive(password, salt, params);
  // So sánh mất ĐÚNG cùng thời gian dù sai ở byte đầu hay byte cuối (chống đo thời gian để dò).
  const ok = timingSafeEqual(actual, expected);
  const needsRehash = ok && (params.logN !== current.logN || params.r !== current.r || params.p !== current.p);
  return { ok, needsRehash };
}
