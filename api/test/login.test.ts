import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Đăng nhập / phiên / đăng xuất (phase 5 bước 2)
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { hashPassword } from "../src/auth/password.ts";
import { hashToken } from "../src/auth/session.ts";
import { adminPool, closeAll, resetData, setupTestDatabase } from "./helpers/db.ts";
import { withoutRequestId } from "./helpers/http.ts";

const PW = "toi thich di da lat mua dong";
const COOKIE = "__Host-sid"; // SESSION_COOKIE_SECURE=true trong helpers/env.ts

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
async function register(email = "an@example.com", password = PW): Promise<number> {
  const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password } });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().user.id;
}
function login(email = "an@example.com", password = PW, cookie?: string) {
  return app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email, password },
    headers: cookie ? { cookie: `${COOKIE}=${cookie}` } : {},
  });
}
async function loginToken(email = "an@example.com", password = PW): Promise<string> {
  const res = await login(email, password);
  assert.equal(res.statusCode, 200, res.body);
  const c = res.cookies.find((x) => x.name === COOKIE);
  assert.ok(c, "phải có cookie phiên");
  return c.value;
}
function me(token?: string) {
  return app.inject({ method: "GET", url: "/api/auth/me", headers: token ? { cookie: `${COOKIE}=${token}` } : {} });
}
function logout(token?: string) {
  return app.inject({ method: "POST", url: "/api/auth/logout", headers: token ? { cookie: `${COOKIE}=${token}` } : {} });
}
async function sessionRow(token: string) {
  const { rows } = await adminPool.query<{ id: number; revoked_at: Date | null; last_seen_at: Date }>(
    "SELECT id, revoked_at, last_seen_at FROM sessions WHERE token_hash = $1",
    [hashToken(token)],
  );
  return rows[0];
}

// ---------------------------------------------------------------------------
describe("Đăng nhập đúng", () => {
  it("200 + cookie HttpOnly, Secure, SameSite=Lax, Path=/, sống 30 ngày; body đúng 3 trường", async () => {
    const id = await register();
    const res = await login(" AN@Example.com ", PW); // email được chuẩn hóa như lúc đăng ký
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(Object.keys(res.json().user).sort(), ["created_at", "email", "id"]);
    assert.equal(res.json().user.id, id);

    const c = res.cookies.find((x) => x.name === COOKIE);
    assert.ok(c);
    assert.match(c.value, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(c.httpOnly, true);
    assert.equal(c.secure, true);
    assert.equal(c.sameSite, "Lax");
    assert.equal(c.path, "/");
    assert.equal(c.maxAge, 30 * 24 * 60 * 60);
    assert.equal(c.domain, undefined); // tiền tố __Host- cấm Domain
  });

  it("DB chỉ lưu SHA-256 của token, không lưu token thật", async () => {
    await register();
    const token = await loginToken();
    const { rows } = await adminPool.query<{ token_hash: string }>("SELECT token_hash FROM sessions");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.token_hash, hashToken(token));
    assert.notEqual(rows[0]?.token_hash, token);
  });

  it("GET /api/auth/me: có cookie -> đúng người; 2 người không lẫn phiên của nhau", async () => {
    const an = await register("an@example.com");
    const binh = await register("binh@example.com");
    const tAn = await loginToken("an@example.com");
    const tBinh = await loginToken("binh@example.com");
    assert.equal((await me(tAn)).json().user.id, an);
    assert.equal((await me(tBinh)).json().user.id, binh);
  });

  it("đăng nhập nhiều thiết bị: 2 phiên song song cùng dùng được", async () => {
    await register();
    const phone = await loginToken();
    const laptop = await loginToken();
    assert.notEqual(phone, laptop);
    assert.equal((await me(phone)).statusCode, 200);
    assert.equal((await me(laptop)).statusCode, 200);
  });
});

describe("Đăng nhập sai: MỘT lỗi chung, không lộ email nào có tài khoản", () => {
  it("sai mật khẩu, email không tồn tại, email sai định dạng: cùng 401 INVALID_CREDENTIALS, không cookie", async () => {
    await register();
    const results = await Promise.all([
      login("an@example.com", "sai mat khau roi nhe"),
      login("khongai@example.com", PW),
      login("khong-phai-email", PW),
    ]);
    for (const r of results) {
      assert.equal(r.statusCode, 401, r.body);
      assert.equal(r.cookies.length, 0);
    }
    const bodies = results.map((r) => JSON.stringify(withoutRequestId(r.json())));
    assert.equal(new Set(bodies).size, 1, "3 trường hợp phải trả body giống hệt");
    assert.equal(results[0]?.json().error.code, "INVALID_CREDENTIALS");
  });

  it("thời gian trả lời: email không tồn tại VẪN băm (không nhanh hơn hẳn email có thật)", async () => {
    await register();
    const median = async (email: string) => {
      const times: number[] = [];
      for (let i = 0; i < 15; i++) {
        const t = performance.now();
        await login(email, "sai mat khau roi nhe");
        times.push(performance.now() - t);
      }
      return times.sort((a, b) => a - b)[7] as number;
    };
    await median("an@example.com"); // làm nóng
    const known = await median("an@example.com");
    const unknown = await median("khongai@example.com");
    // Không băm mồi thì email lạ chỉ tốn 1 câu SELECT (~1/4 thời gian). Có băm mồi: xấp xỉ nhau.
    assert.ok(unknown > known * 0.6, `email lạ ${unknown.toFixed(1)}ms, email thật ${known.toFixed(1)}ms`);
  });

  it("không có cookie / cookie rác / token đúng định dạng nhưng không tồn tại -> 401 UNAUTHENTICATED", async () => {
    for (const token of [undefined, "rac", "A".repeat(43)]) {
      const res = await me(token);
      assert.equal(res.statusCode, 401);
      assert.equal(res.json().error.code, "UNAUTHENTICATED");
    }
  });
});

describe("Đăng xuất", () => {
  it("204 + xóa cookie; phiên bị thu hồi trong DB; cookie cũ vô dụng ngay lập tức", async () => {
    await register();
    const token = await loginToken();
    const res = await logout(token);
    assert.equal(res.statusCode, 204);
    const cleared = res.cookies.find((x) => x.name === COOKIE);
    assert.ok(cleared && (cleared.maxAge === 0 || (cleared.expires?.getTime() ?? 1) <= Date.now()));
    assert.ok((await sessionRow(token))?.revoked_at);
    assert.equal((await me(token)).statusCode, 401);
  });

  it("đăng xuất 2 lần, hay không có cookie: vẫn 204", async () => {
    await register();
    const token = await loginToken();
    assert.equal((await logout(token)).statusCode, 204);
    assert.equal((await logout(token)).statusCode, 204);
    assert.equal((await logout()).statusCode, 204);
  });

  it("đăng xuất thiết bị này không ảnh hưởng thiết bị kia", async () => {
    await register();
    const phone = await loginToken();
    const laptop = await loginToken();
    await logout(phone);
    assert.equal((await me(phone)).statusCode, 401);
    assert.equal((await me(laptop)).statusCode, 200);
  });

  it("đăng nhập lại khi đang mang phiên cũ: phiên cũ bị thu hồi, cấp token MỚI (chống session fixation)", async () => {
    await register();
    const old = await loginToken();
    const res = await login("an@example.com", PW, old);
    const fresh = res.cookies.find((x) => x.name === COOKIE)?.value;
    assert.ok(fresh && fresh !== old);
    assert.equal((await me(old)).statusCode, 401);
    assert.equal((await me(fresh)).statusCode, 200);
  });

  it("logout từ trang lạ (Origin khác) bị chặn bởi lớp CSRF", async () => {
    await register();
    const token = await loginToken();
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: `${COOKIE}=${token}`, origin: "https://evil.example" },
    });
    assert.equal(res.statusCode, 403);
    assert.equal((await me(token)).statusCode, 200);
  });
});

describe("Hạn của phiên", () => {
  it("quá hạn tuyệt đối (30 ngày) -> 401", async () => {
    await register();
    const token = await loginToken();
    await adminPool.query(
      "UPDATE sessions SET created_at = now() - interval '31 days', expires_at = now() - interval '1 day' WHERE token_hash = $1",
      [hashToken(token)],
    );
    assert.equal((await me(token)).statusCode, 401);
  });

  it("không dùng quá 7 ngày -> 401; mới 6 ngày -> vẫn dùng được", async () => {
    await register();
    const idle = await loginToken();
    const active = await loginToken();
    await adminPool.query("UPDATE sessions SET last_seen_at = now() - interval '8 days' WHERE token_hash = $1", [hashToken(idle)]);
    await adminPool.query("UPDATE sessions SET last_seen_at = now() - interval '6 days' WHERE token_hash = $1", [hashToken(active)]);
    assert.equal((await me(idle)).statusCode, 401);
    assert.equal((await me(active)).statusCode, 200);
  });

  it("last_seen_at: chỉ ghi lại khi lần cuối đã cách hơn 1 giờ (không ghi DB ở MỌI request)", async () => {
    await register();
    const token = await loginToken();
    await adminPool.query("UPDATE sessions SET last_seen_at = now() - interval '10 minutes' WHERE token_hash = $1", [hashToken(token)]);
    const before10m = (await sessionRow(token))?.last_seen_at.getTime();
    await me(token);
    assert.equal((await sessionRow(token))?.last_seen_at.getTime(), before10m, "mới 10 phút: không ghi");

    await adminPool.query("UPDATE sessions SET last_seen_at = now() - interval '2 hours' WHERE token_hash = $1", [hashToken(token)]);
    await me(token);
    const seen = (await sessionRow(token))?.last_seen_at.getTime() ?? 0;
    assert.ok(Date.now() - seen < 60_000, "đã 2 giờ: phải cập nhật về hiện tại");
  });
});

describe("Nâng cấp tham số băm khi đăng nhập", () => {
  it("hash tạo bằng tham số CŨ -> đăng nhập đúng thì được băm lại theo tham số hiện tại, vẫn đăng nhập được", async () => {
    const oldHash = await hashPassword(PW, { logN: 11, r: 8, p: 1 });
    await adminPool.query("INSERT INTO users (email, password_hash) VALUES ('cu@example.com', $1)", [oldHash]);

    assert.equal((await login("cu@example.com", "sai mat khau roi nhe")).statusCode, 401);
    const stillOld = await adminPool.query<{ password_hash: string }>("SELECT password_hash FROM users");
    assert.equal(stillOld.rows[0]?.password_hash, oldHash, "sai mật khẩu thì không được đụng vào hash");

    assert.equal((await login("cu@example.com", PW)).statusCode, 200);
    const { rows } = await adminPool.query<{ password_hash: string }>("SELECT password_hash FROM users");
    assert.match(rows[0]?.password_hash ?? "", /^\$scrypt\$ln=10,r=8,p=1\$/);
    assert.equal((await login("cu@example.com", PW)).statusCode, 200);
  });
});

describe("Cấu hình phiên (fail fast)", () => {
  it("SESSION_IDLE_DAYS > SESSION_TTL_DAYS hoặc production tắt Secure -> từ chối khởi động", async () => {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const run = promisify(execFile);
    const start = (env: Record<string, string>) =>
      run(process.execPath, ["--input-type=module", "-e", "await import('./src/config.ts')"], {
        env: { ...process.env, ...env },
      }).then(() => "", (e: { stderr?: string }) => e.stderr ?? "");
    assert.match(await start({ SESSION_IDLE_DAYS: "40" }), /SESSION_IDLE_DAYS/);
    assert.match(
      await start({ NODE_ENV: "production", SESSION_COOKIE_SECURE: "false", SCRYPT_LOG_N: "15", SCRYPT_P: "3" }),
      /SESSION_COOKIE_SECURE=false/,
    );
  });
});
