import "./helpers/env.ts"; // PHẢI đứng đầu: trỏ sang database test

// Phase 4 bước 2: vòng lặp của worker nền (src/worker-loop.ts).
// Phần lớn test dùng lượt việc GIẢ (không cần DB) để điều khiển chính xác: lúc nào còn việc,
// lúc nào lỗi, lúc nào một lượt đang chạy dở. Test cuối chạy với releaseExpiredHolds thật.
//
// Chưa test được: tín hiệu SIGTERM thật gửi vào tiến trình (trên Windows, kill() giết luôn,
// không gửi tín hiệu để bắt). Phần đó chỉ gọi worker.stop() — thứ đã được test ở đây.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { FakeGateway } from "../src/payments/fake-gateway.ts";
import { releaseExpiredHolds } from "../src/services/expiry.ts";
import { startWorker as realStartWorker, type Worker, type WorkerLog } from "../src/worker-loop.ts";
import { adminPool, closeAll, findInconsistentTicketTypes, resetData, setupTestDatabase, TT } from "./helpers/db.ts";
import { asUser } from "./helpers/auth.ts";

// Ghi log vào mảng thay vì in ra màn hình, để test kiểm tra được
function memoryLog() {
  const errors: string[] = [];
  const log: WorkerLog = { info: () => {}, error: (msg) => void errors.push(msg) };
  return { log, errors };
}

// Chờ tới khi điều kiện đúng (tối đa timeoutMs), thay vì "sleep 200ms rồi hy vọng"
async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 3000) {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error("Hết thời gian chờ điều kiện");
    await new Promise((r) => setTimeout(r, 5));
  }
}

// Một Promise mà test tự quyết định lúc nào xong (giả lập lượt việc đang chạy dở)
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

// Mọi worker test tạo ra đều được dừng sau mỗi test, kể cả khi test đỏ giữa chừng.
// Thiếu bước này, một worker sai còn đang "ngủ" sẽ giữ tiến trình test sống mãi:
// test TREO thay vì báo ĐỎ (đã gặp khi cố tình làm hỏng code để thử test).
const running: Worker[] = [];
function startWorker(...args: Parameters<typeof realStartWorker>): Worker {
  const w = realStartWorker(...args);
  running.push(w);
  return w;
}
afterEach(async () => {
  await Promise.all(running.splice(0).map((w) => w.stop()));
});

const LONG = 60_000; // khoảng nghỉ rất dài: nếu worker lỡ "ngủ", test sẽ lộ ra ngay

// ---------------------------------------------------------------------------
// timeout: worker sai (vd stop() không đánh thức được) sẽ làm test ĐỎ sau 5 giây, không treo
describe("Vòng lặp worker", { timeout: 5000 }, () => {
  it("còn việc thì chạy liên tục không nghỉ; hết việc thì nghỉ", async () => {
    // 3 lượt đầu báo "còn việc", lượt 4 báo "hết"
    let calls = 0;
    const worker = startWorker({
      intervalMs: LONG,
      runOnce: async () => ++calls < 4,
      log: memoryLog().log,
    });

    await waitFor(() => calls === 4); // không phải chờ 60 giây nào giữa các lượt
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(calls, 4, "đã báo hết việc mà vẫn chạy tiếp, không nghỉ");
    await worker.stop();
  });

  it("stop() đánh thức worker đang nghỉ, không bắt chờ hết khoảng nghỉ", async () => {
    const worker = startWorker({ intervalMs: LONG, runOnce: async () => false, log: memoryLog().log });
    await new Promise((r) => setTimeout(r, 20)); // để worker chạy xong lượt 1 và đi ngủ

    const t0 = Date.now();
    await worker.stop();
    assert.ok(Date.now() - t0 < 1000, "stop() phải xong ngay chứ không chờ 60 giây");
  });

  it("stop() chờ lượt đang chạy làm xong, và không bắt đầu lượt mới", async () => {
    const inFlight = deferred();
    let calls = 0;
    let finished = false;
    const worker = startWorker({
      intervalMs: LONG,
      runOnce: async () => {
        calls++;
        await inFlight.promise; // lượt việc "đang chạy dở"
        finished = true;
        return true; // báo còn việc — nhưng đã có lệnh dừng thì không được chạy tiếp
      },
      log: memoryLog().log,
    });
    await waitFor(() => calls === 1);

    let stopResolved = false;
    const stopping = worker.stop().then(() => (stopResolved = true));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(stopResolved, false, "stop() xong trước khi lượt đang chạy làm xong");

    inFlight.resolve();
    await stopping;
    assert.equal(finished, true);
    assert.equal(calls, 1, "đã có lệnh dừng mà vẫn bắt đầu lượt mới");
  });

  it("một lượt bị lỗi không làm chết worker: ghi log, nghỉ, rồi thử lại", async () => {
    const { log, errors } = memoryLog();
    let calls = 0;
    const worker = startWorker({
      intervalMs: 20,
      runOnce: async () => {
        calls++;
        if (calls === 1) throw new Error("DB đang khởi động lại");
        return false;
      },
      log,
    });

    await waitFor(() => calls >= 2);
    await worker.stop();
    assert.equal(errors.length, 1);
  });

  it("lượt lỗi thì NGHỈ trước khi thử lại, không quay vòng liên tục", async () => {
    let calls = 0;
    const worker = startWorker({
      intervalMs: LONG,
      runOnce: async () => {
        calls++;
        throw new Error("DB sập");
      },
      log: memoryLog().log,
    });
    await new Promise((r) => setTimeout(r, 50));
    await worker.stop();
    assert.equal(calls, 1, "lỗi xong là thử lại ngay -> sẽ dội hàng nghìn câu lệnh vào DB đang có vấn đề");
  });

  it("gọi stop() nhiều lần vẫn an toàn", async () => {
    const worker = startWorker({ intervalMs: LONG, runOnce: async () => false, log: memoryLog().log });
    await Promise.all([worker.stop(), worker.stop(), worker.stop()]);
    await worker.done;
  });
});

// ---------------------------------------------------------------------------
describe("Worker với DB thật", () => {
  before(async () => {
    await setupTestDatabase();
  });
  beforeEach(async () => {
    await resetData();
  });
  after(() => closeAll());

  it("dọn hết đơn quá hạn qua nhiều lô liên tiếp, không chờ khoảng nghỉ giữa các lô", async () => {
    const app = await buildApp({ logger: false, paymentGateway: new FakeGateway({ latencyMs: 0 }) });
    const ids: number[] = [];
    for (let user = 1; user <= 5; user++) {
      const res = await app.inject({
        method: "POST",
        url: "/api/orders",
        headers: { ...(await asUser(user)), "idempotency-key": randomUUID() },
        payload: { items: [{ ticket_type_id: TT.rockGold, qty: 1 }] },
      });
      assert.equal(res.statusCode, 201, res.body);
      ids.push(res.json().order.id);
    }
    await app.close();
    await adminPool.query(
      `UPDATE orders SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes'
        WHERE id = ANY($1::bigint[])`,
      [ids],
    );

    // Giống releaseOnce trong src/worker.ts, nhưng lô nhỏ (2) để buộc phải chạy nhiều lô: 2, 2, 1
    const batches: number[] = [];
    const worker = startWorker({
      intervalMs: LONG,
      runOnce: async () => {
        const { expiredOrderIds } = await releaseExpiredHolds(2);
        batches.push(expiredOrderIds.length);
        return expiredOrderIds.length === 2;
      },
      log: memoryLog().log,
    });

    await waitFor(() => batches.length === 3);
    await worker.stop();

    assert.deepEqual(batches, [2, 2, 1]);
    const { rows } = await adminPool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM orders WHERE id = ANY($1::bigint[]) AND status = 'expired'",
      [ids],
    );
    assert.equal(rows[0]?.n, 5);
    assert.deepEqual(await findInconsistentTicketTypes(), []);
  });
});
