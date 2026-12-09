import "./helpers/env.ts"; // PHẢI đứng đầu: cố định tham số scrypt nhẹ cho test

// Băm mật khẩu (phase 5): định dạng tự mô tả, muối ngẫu nhiên, Unicode, đổi tham số không làm hỏng hash cũ.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { hashPassword, passwordLength, verifyPassword } from "../src/auth/password.ts";

const PW = "toi thich di da lat mua dong";
const LIGHT = { logN: 10, r: 8, p: 1 }; // = tham số test trong helpers/env.ts

describe("hashPassword / verifyPassword", () => {
  it("chuỗi hash tự ghi thuật toán + tham số, không chứa mật khẩu thật", async () => {
    const hash = await hashPassword(PW);
    assert.match(hash, /^\$scrypt\$ln=10,r=8,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    assert.ok(!hash.includes(PW));
  });

  it("mật khẩu đúng -> ok; sai một ký tự -> không ok", async () => {
    const hash = await hashPassword(PW);
    assert.deepEqual(await verifyPassword(PW, hash), { ok: true, needsRehash: false });
    assert.deepEqual(await verifyPassword(PW + "!", hash), { ok: false, needsRehash: false });
    assert.deepEqual(await verifyPassword("Toi thich di da lat mua dong", hash), { ok: false, needsRehash: false });
  });

  it("cùng mật khẩu, 2 lần băm ra 2 chuỗi khác nhau (muối ngẫu nhiên)", async () => {
    assert.notEqual(await hashPassword(PW), await hashPassword(PW));
  });

  it("tiếng Việt: gõ dạng dựng sẵn (NFC) hay tổ hợp (NFD) đều là CÙNG một mật khẩu", async () => {
    const composed = "Hà Nội mùa thu lá vàng".normalize("NFC");
    const decomposed = composed.normalize("NFD");
    assert.notEqual(composed, decomposed); // thật sự khác nhau từng byte
    const hash = await hashPassword(decomposed);
    assert.equal((await verifyPassword(composed, hash)).ok, true);
    // Độ dài tính theo chữ người dùng thấy, không theo số dấu ghép
    assert.equal(passwordLength(decomposed), passwordLength(composed));
    assert.equal(passwordLength(composed), 22);
  });

  it("đổi tham số trong config: hash CŨ vẫn kiểm tra được, và được đánh dấu cần băm lại", async () => {
    const oldHash = await hashPassword(PW, { logN: 11, r: 8, p: 1 });
    assert.deepEqual(await verifyPassword(PW, oldHash, LIGHT), { ok: true, needsRehash: true });
    // Sai mật khẩu thì không báo cần băm lại (không ai được "nâng cấp" hash của người khác)
    assert.deepEqual(await verifyPassword("sai roi sai roi", oldHash, LIGHT), { ok: false, needsRehash: false });
  });

  it("tham số THẬT của production (2^15, 8, 3) chạy được (maxmem đủ)", async () => {
    const real = { logN: 15, r: 8, p: 3 };
    const hash = await hashPassword(PW, real);
    assert.match(hash, /^\$scrypt\$ln=15,r=8,p=3\$/);
    assert.deepEqual(await verifyPassword(PW, hash, real), { ok: true, needsRehash: false });
  });

  it("hash hỏng hoặc thuật toán lạ -> ném lỗi (500), không lặng lẽ coi là sai mật khẩu", async () => {
    await assert.rejects(verifyPassword(PW, "matkhauthat"), /định dạng/);
    await assert.rejects(verifyPassword(PW, "$argon2id$v=19$m=65536,t=3,p=4$abc$def"), /định dạng/);
    await assert.rejects(verifyPassword(PW, "$scrypt$ln=10,r=8,p=1$c2FsdA$c2hvcnQ"), /độ dài/);
  });
});

describe("Cấu hình scrypt (fail fast)", () => {
  const run = promisify(execFile);
  async function startWith(env: Record<string, string>): Promise<string> {
    const err = await run(process.execPath, ["--input-type=module", "-e", "await import('./src/config.ts')"], {
      env: { ...process.env, ...env },
    }).then(() => null, (e: { stderr?: string }) => e);
    return err?.stderr ?? "";
  }

  it("production với tham số yếu -> từ chối khởi động", async () => {
    assert.match(await startWith({ NODE_ENV: "production", SCRYPT_LOG_N: "10", SCRYPT_P: "1" }), /quá yếu cho production/);
  });
  it("tham số đòi quá nhiều RAM (gõ nhầm) -> từ chối khởi động", async () => {
    assert.match(await startWith({ SCRYPT_LOG_N: "20", SCRYPT_R: "32" }), /RAM/);
  });
  it("PASSWORD_MIN_LENGTH dưới 8 -> từ chối khởi động", async () => {
    assert.match(await startWith({ PASSWORD_MIN_LENGTH: "6" }), /PASSWORD_MIN_LENGTH/);
  });
});
