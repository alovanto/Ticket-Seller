import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test
import "./helpers/env-throttle.ts"; // chậm từ 3 lần sai, khóa từ 6

// API đứng sau Nginx (phase 7, việc 7.4.5): ai được phép nói "IP thật của khách là ...".
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { adminPool, closeAll, resetData, setupTestDatabase } from "./helpers/db.ts";

const NGINX = "127.0.0.1"; // có trong TRUSTED_PROXIES
const STRANGER = "203.0.113.66"; // nối thẳng vào API, không qua Nginx
const CUSTOMER_A = "203.0.113.10";
const CUSTOMER_B = "198.51.100.20";

let app: FastifyInstance;
before(setupTestDatabase);
beforeEach(async () => {
  await resetData();
  app = await buildApp({ logger: false });
});
afterEach(() => app.close());
after(() => closeAll());

async function wrongLogin(from: string, forwardedFor?: string): Promise<number> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: from,
    headers: forwardedFor === undefined ? {} : { "x-forwarded-for": forwardedFor },
    payload: { email: "an@example.com", password: "khong phai mat khau dau" },
  });
  return res.statusCode;
}
async function recordedIps(): Promise<string[]> {
  const { rows } = await adminPool.query<{ ip_key: string }>("SELECT DISTINCT ip_key FROM auth_attempts ORDER BY 1");
  return rows.map((r) => r.ip_key);
}

describe("IP thật của khách sau Nginx", () => {
  it("qua Nginx: đếm theo từng khách, khách A bị chặn không kéo theo khách B", async () => {
    for (let i = 0; i < 3; i++) assert.equal(await wrongLogin(NGINX, CUSTOMER_A), 401);
    assert.equal(await wrongLogin(NGINX, CUSTOMER_A), 429);
    assert.equal(await wrongLogin(NGINX, CUSTOMER_B), 401);
    assert.deepEqual(await recordedIps(), [CUSTOMER_B, CUSTOMER_A]);
  });

  it("TẤN CÔNG: nối thẳng vào API và đổi IP giả mỗi lần -> header bị bỏ qua, vẫn bị chặn", async () => {
    const codes: number[] = [];
    for (let i = 1; i <= 4; i++) codes.push(await wrongLogin(STRANGER, `6.6.6.${i}`));
    assert.deepEqual(codes, [401, 401, 401, 429]);
    assert.deepEqual(await recordedIps(), [STRANGER]);
  });

  it("chuỗi nhiều địa chỉ: chỉ tin địa chỉ do Nginx ghi (ngoài cùng bên phải)", async () => {
    await wrongLogin(NGINX, `6.6.6.6, ${CUSTOMER_A}`);
    assert.deepEqual(await recordedIps(), [CUSTOMER_A]);
  });
});

describe("Cấu hình sai thì không chạy", () => {
  for (const bad of ["true", "*", "0.0.0.0/0", "127.0.0.1,nginx"]) {
    it(`TRUSTED_PROXIES=${bad} -> từ chối khởi động`, () => {
      const run = spawnSync(process.execPath, ["-e", 'await import("./src/config.ts")', "--input-type=module"], {
        cwd: new URL("..", import.meta.url),
        env: { ...process.env, TRUSTED_PROXIES: bad },
        encoding: "utf8",
      });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /TRUSTED_PROXIES chỉ nhận địa chỉ IP cụ thể/);
    });
  }

  it("nginx/default.conf GHI ĐÈ X-Forwarded-For, không nối thêm lời khai của client", () => {
    const conf = readFileSync(new URL("../../nginx/default.conf", import.meta.url), "utf8").replace(/#.*$/gm, "");
    assert.match(conf, /proxy_set_header\s+X-Forwarded-For\s+\$remote_addr;/);
    assert.doesNotMatch(conf, /proxy_add_x_forwarded_for|http_x_forwarded_for/);
  });
});
