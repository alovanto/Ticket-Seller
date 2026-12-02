import "./helpers/env.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { findLeaks, findLeaksInFile, pickSecrets } from "../scripts/lib/secrets.ts";

// Giá trị giả, chỉ dùng trong test
const FAKE = "fake-secret-value-0123456789";
const secrets = [{ label: "APP_DB_PASSWORD", value: FAKE }];

const diffOf = (file: string, body: string) =>
  `diff --git a/${file} b/${file}\nindex 1111111..2222222 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,2 @@\n${body}\n`;

test("pickSecrets: chỉ lấy biến có tên giống bí mật và đủ dài", () => {
  const picked = pickSecrets({
    POSTGRES_PASSWORD: "abcdefghijklmnopqrst",
    APP_DB_PASSWORD: FAKE,
    POSTGRES_USER: "ticket-admin-user", // không phải bí mật
    SHORT_PASSWORD: "1234", // quá ngắn -> bỏ, tránh báo nhầm
  });
  assert.deepEqual(picked.map((s) => s.label).sort(), ["APP_DB_PASSWORD", "POSTGRES_PASSWORD"]);
});

test("findLeaks: thấy bí mật ở dòng được THÊM, báo đúng file", () => {
  const leaks = findLeaks(diffOf("api/src/db.ts", `+const pw = "${FAKE}";`), secrets);
  assert.deepEqual(leaks, [{ label: "APP_DB_PASSWORD", file: "api/src/db.ts" }]);
});

test("findLeaks: thấy cả ở dòng bị XÓA (bí mật từng nằm trong repo)", () => {
  assert.equal(findLeaks(diffOf("a.ts", `-old = "${FAKE}"`), secrets).length, 1);
});

test("findLeaks: dòng ngữ cảnh (không +/-) không tính, diff sạch -> rỗng", () => {
  assert.deepEqual(findLeaks(diffOf("a.ts", ` context ${FAKE}\n+const x = 1;`), secrets), []);
});

test("findLeaks: nhiều file -> báo từng file, không trùng lặp", () => {
  const diff = diffOf("a.ts", `+${FAKE}\n+${FAKE}`) + diffOf("b.ts", `+x ${FAKE}`);
  assert.deepEqual(
    findLeaks(diff, secrets).map((l) => l.file),
    ["a.ts", "b.ts"],
  );
});

test("kết quả KHÔNG chứa giá trị bí mật (an toàn để in ra)", () => {
  const leaks = [
    ...findLeaks(diffOf("a.ts", `+${FAKE}`), secrets),
    ...findLeaksInFile(`x=${FAKE}`, "new-file.txt", secrets),
  ];
  assert.equal(leaks.length, 2);
  assert.ok(!JSON.stringify(leaks).includes(FAKE));
});
