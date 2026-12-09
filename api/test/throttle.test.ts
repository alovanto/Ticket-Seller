import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test
import "./helpers/env-throttle.ts"; // ngưỡng nhỏ: chậm từ 3 lần sai, khóa từ 6, IP tối đa 4 email, đăng ký 3, báo động 8

// Chống dò mật khẩu (phase 5 bước 4): auth/throttle.ts
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { ipKey } from "../src/auth/throttle.ts";
import { adminPool, closeAll, resetData, setupTestDatabase } from "./helpers/db.ts";

const PW = "toi thich di da lat mua dong";
const WRONG = "khong phai mat khau dau";
const COOKIE = "__Host-sid";
const IP_A = "203.0.113.10";
const IP_B = "198.51.100.20";
const WINDOW_SECONDS = 15 * 60;

let app: FastifyInstance;
before(async () => {
  await setupTestDatabase();
});
beforeEach(async () => {
  await resetData();
  app = await buildApp({ logger: false });
});
afterEach(async () => {
  await app.close();
});
after(() => closeAll());

// ---------------------------------------------------------------------------
function register(email: string, ip = "192.0.2.99") {
  return app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password: PW }, remoteAddress: ip });
}
function login(password: string, ip: string, email = "an@example.com") {
  return app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password }, remoteAddress: ip });
}
// Lùi giờ mọi lần thử đã ghi (giả lập thời gian trôi qua) thay vì ngủ thật trong test
async function age(seconds: number) {
  await adminPool.query("UPDATE auth_attempts SET created_at = created_at - make_interval(secs => $1)", [seconds]);
}
// Ghi sẵn n lần sai cho cặp (email, IP) để khỏi gọi API n lần
async function seedFailures(email: string, ip: string, n: number) {
  await adminPool.query(
    `INSERT INTO auth_attempts (kind, email, ip_key, outcome)
     SELECT 'login', $1, $2, 'failure' FROM generate_series(1, $3)`,
    [email, ipKey(ip), n],
  );
}
function expect429(res: { statusCode: number; body: string; headers: Record<string, unknown>; json: () => any }) {
  assert.equal(res.statusCode, 429, res.body);
  assert.equal(res.json().error.code, "TOO_MANY_ATTEMPTS");
  const retry = Number(res.headers["retry-after"]);
  assert.ok(Number.isInteger(retry) && retry >= 1, `Retry-After phải là số giây nguyên dương: ${res.headers["retry-after"]}`);
  return retry;
}

// ---------------------------------------------------------------------------
describe("Rút gọn IP", () => {
  it("IPv4 giữ nguyên; IPv6 bọc IPv4 -> IPv4; IPv6 -> dải /64", () => {
    assert.equal(ipKey("203.0.113.10"), "203.0.113.10");
    assert.equal(ipKey("::ffff:203.0.113.10"), "203.0.113.10");
    assert.equal(ipKey("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
    assert.equal(ipKey("2001:db8:1:2:ffff:ffff:ffff:ffff"), "2001:db8:1:2::/64", "cùng dải /64 -> cùng một người");
    assert.equal(ipKey("2001:0db8::1"), "2001:db8:0:0::/64");
    assert.equal(ipKey("fe80::1%eth0"), "fe80:0:0:0::/64");
  });
});

describe("Luật A: cặp (email + IP)", () => {
  it("sai 3 lần -> phải chờ 1s, rồi 2s, 4s...; hết giờ chờ thì được thử tiếp", async () => {
    await register("an@example.com");
    for (let i = 0; i < 3; i++) assert.equal((await login(WRONG, IP_A)).statusCode, 401);

    assert.equal(expect429(await login(WRONG, IP_A)), 1);
    await age(2);
    assert.equal((await login(WRONG, IP_A)).statusCode, 401, "đã chờ đủ -> được thử (và sai lần 4)");
    assert.equal(expect429(await login(WRONG, IP_A)), 2, "sai lần 4 -> phải chờ 2s");
  });

  it("đang phải chờ thì gõ ĐÚNG mật khẩu cũng bị 429 (chặn trước khi kiểm tra); chờ xong đúng -> 200 và bộ đếm về 0", async () => {
    await register("an@example.com");
    await seedFailures("an@example.com", IP_A, 3);
    expect429(await login(PW, IP_A));

    await age(5);
    assert.equal((await login(PW, IP_A)).statusCode, 200);
    // Bộ đếm tính từ lần đúng gần nhất: sai tiếp 1 lần là 401 bình thường, không phải 429
    assert.equal((await login(WRONG, IP_A)).statusCode, 401);
  });

  it("sai 6 lần -> khóa tạm ~15 phút CHỈ với IP đó; chủ thật ở IP khác vẫn đăng nhập được", async () => {
    await register("an@example.com");
    await seedFailures("an@example.com", IP_A, 6);

    const retry = expect429(await login(PW, IP_A));
    assert.ok(retry > WINDOW_SECONDS - 5 && retry <= WINDOW_SECONDS, `khóa ~15 phút: ${retry}`);
    assert.equal((await login(PW, IP_B)).statusCode, 200, "kẻ xấu không khóa được tài khoản của người khác");

    await age(WINDOW_SECONDS + 1);
    assert.equal((await login(PW, IP_A)).statusCode, 200, "hết khóa sau khi lần sai cuối ra khỏi khung 15 phút");
  });

  it("lần thử bị chặn KHÔNG tính là lần sai (người thật thử lại lúc bị chặn không bị kéo dài thời gian chặn)", async () => {
    await register("an@example.com");
    await seedFailures("an@example.com", IP_A, 3);
    for (let i = 0; i < 5; i++) expect429(await login(WRONG, IP_A));
    await age(2);
    assert.equal((await login(PW, IP_A)).statusCode, 200);
  });

  it("email KHÔNG tồn tại bị chặn y hệt email có thật: cùng mã, cùng Retry-After", async () => {
    await register("an@example.com");
    await seedFailures("an@example.com", IP_A, 3);
    await seedFailures("khongai@example.com", IP_A, 3);
    const real = await login(WRONG, IP_A, "an@example.com");
    const ghost = await login(WRONG, IP_A, "khongai@example.com");
    assert.equal(expect429(real), expect429(ghost));
    assert.equal(real.json().error.message, ghost.json().error.message);
  });

  it("bị chặn thì KHÔNG chạy tới bước kiểm tra mật khẩu (không tốn công băm)", async () => {
    await register("an@example.com");
    // Hash đúng định dạng (qua CHECK của DB) nhưng khóa quá ngắn: hễ kiểm tra mật khẩu là lỗi 500
    await adminPool.query("UPDATE users SET password_hash = '$scrypt$ln=10,r=8,p=1$AAAA$AAAA'");
    assert.equal((await login(PW, IP_B)).statusCode, 500, "tiền đề: kiểm tra mật khẩu với hash này -> 500");

    await seedFailures("an@example.com", IP_A, 3);
    expect429(await login(PW, IP_A)); // 429, không phải 500 -> chưa hề băm
  });

  it("bắn 20 request sai CÙNG LÚC: tối đa 3 request được kiểm tra mật khẩu, còn lại 429", async () => {
    await register("an@example.com");
    const results = await Promise.all(Array.from({ length: 20 }, () => login(WRONG, IP_A)));
    const checked = results.filter((r) => r.statusCode === 401).length;
    const blocked = results.filter((r) => r.statusCode === 429).length;
    assert.equal(checked + blocked, 20);
    assert.ok(checked <= 3, `${checked} request lọt qua bước chặn (tối đa 3)`);
  });
});

describe("Luật B: theo IP", () => {
  it("một IP sai trên 4 email khác nhau -> chặn IP đó, kể cả email mới thử lần đầu; IP khác không sao", async () => {
    await register("an@example.com");
    for (const e of ["a1@example.com", "a2@example.com", "a3@example.com", "a4@example.com"]) {
      assert.equal((await login(WRONG, IP_A, e)).statusCode, 401);
    }
    expect429(await login(PW, IP_A, "an@example.com"));
    assert.equal((await login(PW, IP_B, "an@example.com")).statusCode, 200);
  });

  it("đăng ký: một IP tối đa 3 lần trong khung giờ (chặn dò email qua 409 EMAIL_TAKEN)", async () => {
    for (const e of ["r1@example.com", "r2@example.com", "r1@example.com"]) await register(e, IP_A); // lần 3: 409
    expect429(await register("r3@example.com", IP_A));
    assert.equal((await register("r3@example.com", IP_B)).statusCode, 201);
  });
});

describe("Đổi mật khẩu dùng CHUNG bộ đếm với đăng nhập", () => {
  it("2 lần đăng nhập sai + 1 lần sai mật khẩu hiện tại (cùng IP) = 3 lần sai -> bị chặn", async () => {
    await register("an@example.com");
    const ok = await login(PW, IP_A);
    const token = ok.cookies.find((c) => c.name === COOKIE)?.value;
    assert.ok(token);

    for (let i = 0; i < 2; i++) assert.equal((await login(WRONG, IP_A)).statusCode, 401);
    const change = await app.inject({
      method: "POST",
      url: "/api/auth/password",
      headers: { cookie: `${COOKIE}=${token}` },
      payload: { current_password: WRONG, new_password: "mat khau moi that dai nhe" },
      remoteAddress: IP_A,
    });
    assert.equal(change.statusCode, 403);

    expect429(await login(PW, IP_A));
  });
});

describe("Luật C: theo tài khoản (từ mọi IP)", () => {
  it("sai 8 lần từ nhiều IP trong 1 giờ -> KHÔNG khóa, ghi ĐÚNG 1 thư cảnh báo; sai thêm không ghi thư nữa", async () => {
    await register("an@example.com");
    const ips = ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5"];
    for (const ip of ips) {
      for (let i = 0; i < 2; i++) assert.equal((await login(WRONG, ip)).statusCode, 401); // 10 lần sai
    }
    const { rows } = await adminPool.query<{ to_email: string; kind: string }>(
      "SELECT to_email, kind FROM email_outbox",
    );
    assert.deepEqual(rows, [{ to_email: "an@example.com", kind: "suspicious_login_attempts" }]);
    assert.equal((await login(PW, "10.0.0.9")).statusCode, 200, "chủ thật vẫn đăng nhập được");
  });

  it("email không có tài khoản: không ghi thư cho ai", async () => {
    for (const ip of ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5"]) {
      for (let i = 0; i < 2; i++) await login(WRONG, ip, "khongai@example.com");
    }
    const { rows } = await adminPool.query("SELECT 1 FROM email_outbox");
    assert.equal(rows.length, 0);
  });
});
