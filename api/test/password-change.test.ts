import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Đổi mật khẩu + đăng xuất mọi thiết bị (phase 5 bước 5a).
// Ý chính: phiên gắn với "mã ổ khóa" session_version của tài khoản; đổi mật khẩu = đổi mã -> mọi phiên cũ chết,
// kể cả phiên được tạo chen ngang đúng lúc đổi.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { createSession, hashToken } from "../src/auth/session.ts";
import { authenticate } from "../src/services/users.ts";
import { adminPool, closeAll, resetData, setupTestDatabase } from "./helpers/db.ts";

const PW = "toi thich di da lat mua dong";
const NEW_PW = "mua he nam nay di bien quy nhon";
const COOKIE = "__Host-sid";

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
const cookieHeader = (token: string) => ({ cookie: `${COOKIE}=${token}` });

async function register(email = "an@example.com", password = PW): Promise<number> {
  const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password } });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().user.id;
}
function login(password = PW, email = "an@example.com") {
  return app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } });
}
async function loginToken(password = PW): Promise<string> {
  const res = await login(password);
  assert.equal(res.statusCode, 200, res.body);
  const c = res.cookies.find((x) => x.name === COOKIE);
  assert.ok(c);
  return c.value;
}
function me(token: string) {
  return app.inject({ method: "GET", url: "/api/auth/me", headers: cookieHeader(token) });
}
function changePw(token: string | null, current = PW, next = NEW_PW) {
  return app.inject({
    method: "POST",
    url: "/api/auth/password",
    headers: token ? cookieHeader(token) : {},
    payload: { current_password: current, new_password: next },
  });
}
function newCookie(res: { cookies: { name: string; value: string }[] }): string {
  const c = res.cookies.find((x) => x.name === COOKIE);
  assert.ok(c, "phải có cookie phiên mới");
  return c.value;
}
async function outbox() {
  const { rows } = await adminPool.query<{ user_id: number; to_email: string; kind: string; sent_at: Date | null }>(
    "SELECT user_id, to_email, kind, sent_at FROM email_outbox ORDER BY id",
  );
  return rows;
}

// ---------------------------------------------------------------------------
describe("Đổi mật khẩu", () => {
  it("đúng: 204 + cookie mới; mật khẩu mới đăng nhập được, mật khẩu cũ thì không", async () => {
    await register();
    const token = await loginToken();

    const res = await changePw(token);
    assert.equal(res.statusCode, 204, res.body);
    const fresh = newCookie(res);
    assert.notEqual(fresh, token);

    assert.equal((await me(fresh)).statusCode, 200, "máy đang dùng vẫn đăng nhập bằng cookie mới");
    assert.equal((await login(NEW_PW)).statusCode, 200);
    assert.equal((await login(PW)).statusCode, 401);
  });

  it("đá MỌI thiết bị khác ra, kể cả cookie cũ của chính máy đang đổi", async () => {
    const id = await register();
    const phone = await loginToken();
    const laptop = await loginToken();

    const res = await changePw(laptop);
    assert.equal(res.statusCode, 204, res.body);

    assert.equal((await me(phone)).statusCode, 401, "điện thoại (có thể là kẻ xấu) phải bị đá ra");
    assert.equal((await me(laptop)).statusCode, 401, "cookie cũ của laptop cũng phải chết");
    assert.equal((await me(newCookie(res))).statusCode, 200);

    // Dấu vết điều tra: 2 phiên cũ có revoked_at, mã ổ khóa đã tăng
    const { rows } = await adminPool.query<{ revoked: number; version: number }>(
      `SELECT (SELECT count(*)::int FROM sessions WHERE user_id = $1 AND revoked_at IS NOT NULL) AS revoked,
              (SELECT session_version FROM users WHERE id = $1) AS version`,
      [id],
    );
    assert.deepEqual(rows[0], { revoked: 2, version: 2 });
  });

  it("ghi đúng MỘT thư 'password_changed' vào hộp thư đi, gửi tới email của tài khoản, chưa gửi", async () => {
    const id = await register();
    const res = await changePw(await loginToken());
    assert.equal(res.statusCode, 204, res.body);
    assert.deepEqual(await outbox(), [{ user_id: id, to_email: "an@example.com", kind: "password_changed", sent_at: null }]);
  });

  it("chưa đăng nhập -> 401", async () => {
    await register();
    const res = await changePw(null);
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, "UNAUTHENTICATED");
  });

  it("sai mật khẩu hiện tại -> 403; KHÔNG đổi gì: mật khẩu cũ, các phiên, hộp thư giữ nguyên", async () => {
    await register();
    const other = await loginToken();
    const token = await loginToken();

    const res = await changePw(token, "khong phai mat khau cua toi");
    assert.equal(res.statusCode, 403, res.body);
    assert.equal(res.json().error.code, "INVALID_CURRENT_PASSWORD");
    assert.equal(res.cookies.length, 0);

    assert.equal((await me(token)).statusCode, 200);
    assert.equal((await me(other)).statusCode, 200);
    assert.equal((await login(PW)).statusCode, 200);
    assert.deepEqual(await outbox(), []);
  });

  it("mật khẩu mới quá ngắn -> 400 PASSWORD_TOO_SHORT", async () => {
    await register();
    const res = await changePw(await loginToken(), PW, "ngan qua");
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, "PASSWORD_TOO_SHORT");
  });

  it("mật khẩu mới trùng cũ (kể cả khác cách gõ Unicode) -> 400 PASSWORD_UNCHANGED", async () => {
    const composed = "mật khẩu tiếng việt có dấu"; // dạng dựng sẵn (NFC)
    await register("an@example.com", composed);
    const token = await loginToken(composed);
    const res = await changePw(token, composed, composed.normalize("NFD")); // cùng chữ, bộ gõ khác
    assert.equal(res.statusCode, 400, res.body);
    assert.equal(res.json().error.code, "PASSWORD_UNCHANGED");
  });

  it("2 lần đổi CÙNG LÚC (2 tab): đúng 1 lần thành công, lần kia bị từ chối, không đè mật khẩu vừa đặt", async () => {
    await register();
    const tabA = await loginToken();
    const tabB = await loginToken();
    const pwA = "mat khau moi cua tab a nhe";
    const pwB = "mat khau moi cua tab b nhe";

    const [a, b] = await Promise.all([changePw(tabA, PW, pwA), changePw(tabB, PW, pwB)]);
    const codes = [a.statusCode, b.statusCode].sort();
    assert.equal(codes[0], 204, `phải có đúng 1 lần thành công: ${codes}`);
    // Lần thua bị từ chối ở bước nào là tùy lần thắng COMMIT lúc nào:
    // - trước khi nó kiểm tra phiên      -> 401: phiên của nó vừa bị thu hồi cùng mọi phiên cũ
    // - sau đó, trước khi nó đọc mật khẩu -> 403: mật khẩu hiện tại không còn đúng
    // - sau khi nó đã kiểm tra mật khẩu   -> 409: UPDATE có điều kiện cập nhật 0 dòng
    const loser = a.statusCode === 204 ? b : a;
    const expected: Record<number, string> = {
      401: "SESSION_REVOKED",
      403: "INVALID_CURRENT_PASSWORD",
      409: "PASSWORD_CHANGED_CONCURRENTLY",
    };
    assert.equal(loser.json().error?.code, expected[loser.statusCode], `lần thua phải bị từ chối: ${codes}`);
    assert.ok(loser.statusCode in expected, `lần thua phải bị từ chối: ${codes}`);

    const [winnerPw, loserPw] = a.statusCode === 204 ? [pwA, pwB] : [pwB, pwA];
    assert.equal((await login(winnerPw)).statusCode, 200);
    assert.equal((await login(loserPw)).statusCode, 401);
    assert.equal((await outbox()).length, 1, "chỉ 1 lần đổi thật -> chỉ 1 thư");
  });
});

// ---------------------------------------------------------------------------
describe("Đăng nhập chen ngang lúc đổi mật khẩu (khe hở 'kiểm tra rồi mới tạo phiên')", () => {
  it("kiểm tra mật khẩu cũ xong, mật khẩu bị đổi, RỒI mới tạo phiên -> không tạo được", async () => {
    await register();
    // Kẻ xấu biết mật khẩu cũ: bước kiểm tra mật khẩu đã qua...
    const attacker = await authenticate({ email: "an@example.com", password: PW });
    // ...đúng lúc đó chủ thật đổi mật khẩu...
    assert.equal((await changePw(await loginToken())).statusCode, 204);
    // ...rồi đăng nhập của kẻ xấu mới tới bước tạo phiên
    const token = await createSession(attacker.user.id, attacker.passwordHash);
    assert.equal(token, null, "phiên cấp bằng mật khẩu cũ SAU khi đã đổi mật khẩu");
  });

  it("phiên tạo chen ngang mà bước thu hồi không thấy (revoked_at vẫn NULL) vẫn chết nhờ session_version", async () => {
    const id = await register();
    // Giả lập: một phiên được INSERT với mã cũ, nhưng COMMIT sau khi câu thu hồi đã chạy -> không bị đặt revoked_at
    assert.equal((await changePw(await loginToken())).statusCode, 204);
    const lateToken = "x".repeat(43);
    await adminPool.query(
      `INSERT INTO sessions (user_id, token_hash, session_version, expires_at)
       VALUES ($1, $2, 1, now() + interval '1 day')`,
      [id, hashToken(lateToken)],
    );
    assert.equal((await me(lateToken)).statusCode, 401);
  });
});

// ---------------------------------------------------------------------------
describe("Báo lý do khi phiên bị đá ra (bước 5b)", () => {
  async function codeOf(token: string) {
    const res = await me(token);
    assert.equal(res.statusCode, 401);
    return res.json().error.code;
  }

  it("thiết bị bị đá do ĐỔI MẬT KHẨU -> 401 SESSION_REVOKED, câu báo chung chung", async () => {
    await register();
    const phone = await loginToken();
    assert.equal((await changePw(await loginToken())).statusCode, 204);
    const res = await me(phone);
    assert.equal(res.json().error.code, "SESSION_REVOKED");
    assert.match(res.json().error.message, /thay đổi bảo mật/);
    assert.doesNotMatch(res.json().error.message, /mật khẩu/i, "không nói cụ thể đã đổi gì");
  });

  it("thiết bị bị đá do ĐĂNG XUẤT MỌI THIẾT BỊ -> cũng SESSION_REVOKED", async () => {
    await register();
    const phone = await loginToken();
    const laptop = await loginToken();
    await app.inject({ method: "POST", url: "/api/auth/logout-all", headers: cookieHeader(laptop) });
    assert.equal(await codeOf(phone), "SESSION_REVOKED");
  });

  it("tự đăng xuất, phiên hết hạn, token lạ -> vẫn UNAUTHENTICATED như cũ", async () => {
    await register();
    const loggedOut = await loginToken();
    await app.inject({ method: "POST", url: "/api/auth/logout", headers: cookieHeader(loggedOut) });
    assert.equal(await codeOf(loggedOut), "UNAUTHENTICATED");

    const expired = await loginToken();
    await adminPool.query(
      "UPDATE sessions SET created_at = now() - interval '40 days', expires_at = now() - interval '1 day' WHERE token_hash = $1",
      [hashToken(expired)],
    );
    assert.equal(await codeOf(expired), "UNAUTHENTICATED");
    assert.equal(await codeOf("y".repeat(43)), "UNAUTHENTICATED");
  });

  it("route đơn hàng cũng trả SESSION_REVOKED (mọi route dùng chung requireUser)", async () => {
    await register();
    const phone = await loginToken();
    assert.equal((await changePw(await loginToken())).statusCode, 204);
    const res = await app.inject({ method: "GET", url: "/api/orders/1", headers: cookieHeader(phone) });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, "SESSION_REVOKED");
  });
});

// ---------------------------------------------------------------------------
describe("Đăng xuất mọi thiết bị", () => {
  it("204 + xóa cookie; mọi phiên chết; mật khẩu không đổi, đăng nhập lại được; không ghi thư", async () => {
    await register();
    const phone = await loginToken();
    const laptop = await loginToken();

    const res = await app.inject({ method: "POST", url: "/api/auth/logout-all", headers: cookieHeader(laptop) });
    assert.equal(res.statusCode, 204, res.body);
    const cleared = res.cookies.find((x) => x.name === COOKIE);
    assert.ok(cleared && cleared.value === "", "cookie phải bị xóa");

    assert.equal((await me(phone)).statusCode, 401);
    assert.equal((await me(laptop)).statusCode, 401);
    assert.equal((await me(await loginToken())).statusCode, 200);
    assert.deepEqual(await outbox(), []);
  });

  it("chưa đăng nhập (hoặc gọi lần 2 bằng cookie đã chết) -> 401", async () => {
    await register();
    const token = await loginToken();
    const first = await app.inject({ method: "POST", url: "/api/auth/logout-all", headers: cookieHeader(token) });
    assert.equal(first.statusCode, 204);
    const second = await app.inject({ method: "POST", url: "/api/auth/logout-all", headers: cookieHeader(token) });
    assert.equal(second.statusCode, 401);
  });

  it("không ảnh hưởng tài khoản khác", async () => {
    await register("an@example.com");
    await register("binh@example.com");
    const an = await loginToken();
    const binh = newCookie(await login(PW, "binh@example.com"));
    await app.inject({ method: "POST", url: "/api/auth/logout-all", headers: cookieHeader(an) });
    assert.equal((await me(binh)).statusCode, 200);
  });
});
