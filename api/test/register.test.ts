import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Đăng ký tài khoản (phase 5 bước 1): POST /api/auth/register
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { verifyPassword } from "../src/auth/password.ts";
import { adminPool, closeAll, resetData, setupTestDatabase } from "./helpers/db.ts";

const PW = "toi thich di da lat mua dong";
const CHECK_VIOLATION = "23514";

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

function register(body: unknown) {
  return app.inject({ method: "POST", url: "/api/auth/register", payload: body as object });
}
async function usersInDb() {
  const { rows } = await adminPool.query<{ id: number; email: string; password_hash: string }>(
    "SELECT id, email, password_hash FROM users ORDER BY id",
  );
  return rows;
}

// ---------------------------------------------------------------------------
describe("Đăng ký thành công", () => {
  it("201: email được chuẩn hóa, response đúng 3 trường, DB chỉ lưu bản băm", async () => {
    const res = await register({ email: "  An.Nguyen@Gmail.COM ", password: PW });
    assert.equal(res.statusCode, 201, res.body);
    const { user } = res.json();
    assert.deepEqual(Object.keys(user).sort(), ["created_at", "email", "id"]);
    assert.equal(user.email, "an.nguyen@gmail.com");
    assert.ok(!res.body.includes(PW) && !res.body.includes("scrypt"));

    const [row] = await usersInDb();
    assert.equal(row?.email, "an.nguyen@gmail.com");
    assert.match(row?.password_hash ?? "", /^\$scrypt\$ln=10,r=8,p=1\$/);
    assert.ok(!row?.password_hash.includes(PW));
    assert.equal((await verifyPassword(PW, row?.password_hash ?? "")).ok, true);
  });

  it("mật khẩu là câu tiếng Việt có dấu, có dấu cách: được nhận", async () => {
    const res = await register({ email: "binh@example.com", password: "Hà Nội mùa thu lá vàng" });
    assert.equal(res.statusCode, 201, res.body);
  });

  it("trường lạ (vd role: organizer) bị bỏ, không tự cấp quyền được", async () => {
    const res = await register({ email: "hacker@example.com", password: PW, role: "organizer", id: 1 });
    assert.equal(res.statusCode, 201, res.body);
    assert.deepEqual(Object.keys(res.json().user).sort(), ["created_at", "email", "id"]);
  });
});

describe("Email trùng", () => {
  it("409 EMAIL_TAKEN, kể cả khi khác hoa/thường và khoảng trắng", async () => {
    assert.equal((await register({ email: "chi@example.com", password: PW })).statusCode, 201);
    const res = await register({ email: " CHI@Example.com", password: "mot mat khau khac han" });
    assert.equal(res.statusCode, 409, res.body);
    assert.equal(res.json().error.code, "EMAIL_TAKEN");
    assert.equal((await usersInDb()).length, 1);
  });

  it("10 request đăng ký CÙNG LÚC cùng một email (viết hoa khác nhau): đúng 1 tài khoản", async () => {
    const variants = ["dung@example.com", "DUNG@example.com", "Dung@Example.com", " dung@EXAMPLE.COM "];
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => register({ email: variants[i % variants.length], password: PW })),
    );
    const codes = results.map((r) => r.statusCode);
    assert.equal(codes.filter((c) => c === 201).length, 1, JSON.stringify(codes));
    assert.equal(codes.filter((c) => c === 409).length, 9, JSON.stringify(codes));
    assert.equal((await usersInDb()).length, 1);
  });
});

describe("Đầu vào không hợp lệ", () => {
  const badEmails = ["khong-co-a-cong", "a@b", "@example.com", "an@@example.com", "có.dấu@example.com", "a b@example.com"];
  for (const email of badEmails) {
    it(`400 INVALID_EMAIL: "${email}"`, async () => {
      const res = await register({ email, password: PW });
      assert.equal(res.statusCode, 400, res.body);
      assert.equal(res.json().error.code, "INVALID_EMAIL");
    });
  }

  it("mật khẩu 11 ký tự -> 400 PASSWORD_TOO_SHORT; 12 ký tự -> 201", async () => {
    const short = await register({ email: "e1@example.com", password: "12345678901" });
    assert.equal(short.statusCode, 400);
    assert.equal(short.json().error.code, "PASSWORD_TOO_SHORT");
    assert.equal((await register({ email: "e2@example.com", password: "123456789012" })).statusCode, 201);
  });

  it("độ dài tính SAU chuẩn hóa: 11 chữ có dấu gõ dạng tổ hợp (nhiều hơn 12 mã) vẫn là quá ngắn", async () => {
    const pw = "ệệệệệệệệệệệ".normalize("NFD"); // 11 chữ, nhưng 33 code point
    assert.ok(pw.length >= 12);
    const res = await register({ email: "e3@example.com", password: pw });
    assert.equal(res.statusCode, 400, res.body);
    assert.equal(res.json().error.code, "PASSWORD_TOO_SHORT");
  });

  it("mật khẩu quá 128 ký tự -> 400 PASSWORD_TOO_LONG; quá cận của schema -> 400 VALIDATION_ERROR", async () => {
    const long = await register({ email: "e4@example.com", password: "a".repeat(129) });
    assert.equal(long.json().error.code, "PASSWORD_TOO_LONG");
    const huge = await register({ email: "e5@example.com", password: "a".repeat(5000) });
    assert.equal(huge.statusCode, 400);
    assert.equal(huge.json().error.code, "VALIDATION_ERROR");
  });

  it("thiếu trường -> 400 VALIDATION_ERROR; lỗi không lặp lại mật khẩu đã gửi", async () => {
    const res = await register({ email: "e6@example.com" });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, "VALIDATION_ERROR");
    const bad = await register({ email: "e7@example.com", password: "ngan" });
    assert.ok(!bad.body.includes("ngan"));
  });
});

describe("Lớp chặn cuối ở DB (nếu code lỡ quên chuẩn hóa)", () => {
  const hash = "$scrypt$ln=10,r=8,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g";
  const cases: [string, string, string][] = [
    ["email viết hoa", "An@example.com", hash],
    ["email có dấu", "có@example.com", hash],
    ["email có khoảng trắng đầu", " an@example.com", hash],
    ["mật khẩu thật thay vì bản băm", "an@example.com", PW],
  ];
  for (const [label, email, passwordHash] of cases) {
    it(`CHECK chặn: ${label}`, async () => {
      await assert.rejects(
        adminPool.query("INSERT INTO users (email, password_hash) VALUES ($1, $2)", [email, passwordHash]),
        { code: CHECK_VIOLATION },
      );
    });
  }
});
