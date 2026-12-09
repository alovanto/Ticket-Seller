// Test cổng thanh toán giả: KHÔNG cần database, chỉ kiểm tra hành vi của adapter.
// Mọi adapter thật sau này (VNPay, Stripe...) cũng phải thỏa các tính chất này.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { CANCELED_FAILURE_CODE, FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
import { type ChargeRequest, GatewayRequestError, GatewayUnavailableError } from "../src/payments/gateway.ts";

let gateway: FakeGateway;
beforeEach(() => {
  gateway = new FakeGateway({ latencyMs: 5 });
});

function request(overrides: Partial<ChargeRequest> = {}): ChargeRequest {
  return {
    idempotencyKey: randomUUID(),
    amount: 2_000_000,
    currency: "VND",
    paymentMethod: PM.success,
    reference: "order_1",
    ...overrides,
  };
}

describe("FakeGateway: trừ tiền", () => {
  it("thành công: trả mã giao dịch, tiền bị trừ đúng 1 lần", async () => {
    const result = await gateway.charge(request());
    assert.equal(result.status, "succeeded");
    assert.match(result.providerRef, /^fake_[A-Za-z0-9_-]{16}$/);
    assert.equal(gateway.capturedCharges().length, 1);
    assert.equal(gateway.capturedCharges()[0]?.amount, 2_000_000);
  });

  it("thẻ bị từ chối / không đủ tiền: thất bại, KHÔNG trừ tiền", async () => {
    const declined = await gateway.charge(request({ paymentMethod: PM.declined }));
    const poor = await gateway.charge(request({ paymentMethod: PM.insufficientFunds }));
    assert.deepEqual([declined.status, poor.status], ["failed", "failed"]);
    assert.equal(declined.status === "failed" && declined.failureCode, "card_declined");
    assert.equal(poor.status === "failed" && poor.failureCode, "insufficient_funds");
    assert.equal(gateway.capturedCharges().length, 0);
  });

  it("token lạ: thất bại payment_method_invalid", async () => {
    const result = await gateway.charge(request({ paymentMethod: "pm_khong_ton_tai" }));
    assert.equal(result.status === "failed" && result.failureCode, "payment_method_invalid");
  });

  it("hai khóa khác nhau = hai lần trừ tiền (chống trùng theo ĐƠN là việc của hệ thống mình)", async () => {
    await gateway.charge(request());
    await gateway.charge(request());
    assert.equal(gateway.capturedCharges().length, 2);
  });
});

describe("FakeGateway: idempotency (chống trừ tiền 2 lần)", () => {
  it("gửi lại cùng khóa: trả ĐÚNG kết quả cũ, không trừ thêm", async () => {
    const req = request();
    const first = await gateway.charge(req);
    const again = await gateway.charge(req);
    assert.deepEqual(again, first);
    assert.equal(gateway.capturedCharges().length, 1);
  });

  it("20 request song song cùng khóa: trừ tiền đúng 1 lần, cùng một mã giao dịch", async () => {
    const req = request();
    const results = await Promise.all(Array.from({ length: 20 }, () => gateway.charge(req)));
    assert.equal(new Set(results.map((r) => r.providerRef)).size, 1);
    assert.equal(gateway.capturedCharges().length, 1);
  });

  it("thất bại cũng được ghi nhớ: gửi lại cùng khóa vẫn nhận đúng lỗi cũ", async () => {
    const req = request({ paymentMethod: PM.declined });
    const first = await gateway.charge(req);
    assert.deepEqual(await gateway.charge(req), first);
  });

  it("dùng lại khóa cho yêu cầu KHÁC (đổi số tiền) -> lỗi lập trình, không trừ tiền", async () => {
    const req = request();
    await gateway.charge(req);
    await assert.rejects(gateway.charge({ ...req, amount: 1 }), GatewayRequestError);
    assert.equal(gateway.capturedCharges().length, 1);
  });
});

describe("FakeGateway: sự cố mạng", () => {
  it("mất kết nối TRƯỚC khi tới ngân hàng: báo không biết kết quả, chưa trừ tiền, thử lại được", async () => {
    const req = request({ paymentMethod: PM.networkError });
    await assert.rejects(gateway.charge(req), GatewayUnavailableError);
    assert.equal(gateway.capturedCharges().length, 0);
    // Ngân hàng chưa từng thấy yêu cầu -> cùng khóa vẫn là một yêu cầu mới
    const retry = await gateway.charge({ ...req, paymentMethod: PM.success });
    assert.equal(retry.status, "succeeded");
  });

  it("★ đã trừ tiền nhưng MẤT câu trả lời: thử lại cùng khóa -> nhận kết quả thật, KHÔNG trừ lần 2", async () => {
    const req = request({ paymentMethod: PM.timeoutAfterCharge });
    await assert.rejects(gateway.charge(req), GatewayUnavailableError);
    assert.equal(gateway.capturedCharges().length, 1, "tiền ĐÃ bị trừ dù người gọi nhận lỗi");

    const retry = await gateway.charge(req);
    assert.equal(retry.status, "succeeded");
    assert.equal(retry.providerRef, gateway.capturedCharges()[0]?.providerRef);
    assert.equal(gateway.capturedCharges().length, 1);
  });
});

describe("FakeGateway: kiểm tra đầu vào (lỗi lập trình phía mình)", () => {
  const bad: [string, Partial<ChargeRequest>][] = [
    ["số tiền 0", { amount: 0 }],
    ["số tiền âm", { amount: -1 }],
    ["số tiền lẻ", { amount: 1.5 }],
    ["mã tiền tệ sai", { currency: "vnd" }],
    ["khóa quá ngắn", { idempotencyKey: "abc" }],
    ["thiếu mã tham chiếu", { reference: "" }],
  ];
  for (const [label, overrides] of bad) {
    it(`từ chối: ${label}`, async () => {
      await assert.rejects(gateway.charge(request(overrides)), GatewayRequestError);
      assert.equal(gateway.capturedCharges().length, 0);
    });
  }
});

// ---------------------------------------------------------------------------
// Phase 4: hỏi lại (retrieve) và đóng cửa (cancel) — dùng cho worker đối soát
// ---------------------------------------------------------------------------
describe("FakeGateway: hỏi lại (retrieve), chỉ đọc", () => {
  it("khóa chưa từng gặp -> not_found, và hỏi KHÔNG ghi gì vào sổ (charge sau đó vẫn chạy bình thường)", async () => {
    const req = request();
    assert.deepEqual(await gateway.retrieve(req.idempotencyKey), { status: "not_found" });
    assert.equal((await gateway.charge(req)).status, "succeeded");
  });

  it("trả đúng kết quả đã lưu: thành công / bị từ chối", async () => {
    const ok = request();
    const okResult = await gateway.charge(ok);
    assert.deepEqual(await gateway.retrieve(ok.idempotencyKey), okResult);

    const bad = request({ paymentMethod: PM.declined });
    const badResult = await gateway.charge(bad);
    assert.deepEqual(await gateway.retrieve(bad.idempotencyKey), badResult);
  });

  it("★ đã trừ tiền nhưng mất câu trả lời -> hỏi lại thấy succeeded, không trừ thêm", async () => {
    const req = request({ paymentMethod: PM.timeoutAfterCharge });
    await assert.rejects(gateway.charge(req), GatewayUnavailableError);
    const found = await gateway.retrieve(req.idempotencyKey);
    assert.equal(found.status, "succeeded");
    assert.equal(gateway.capturedCharges().length, 1);
  });

  it("mất kết nối TRƯỚC khi tới ngân hàng -> not_found (cổng chưa từng nhận)", async () => {
    const req = request({ paymentMethod: PM.networkError });
    await assert.rejects(gateway.charge(req), GatewayUnavailableError);
    assert.deepEqual(await gateway.retrieve(req.idempotencyKey), { status: "not_found" });
  });

  it("ngân hàng đang xử lý dở -> processing", async () => {
    const slow = new FakeGateway({ latencyMs: 50 });
    const req = request();
    const pending = slow.charge(req);
    assert.deepEqual(await slow.retrieve(req.idempotencyKey), { status: "processing" });
    await pending;
    assert.equal((await slow.retrieve(req.idempotencyKey)).status, "succeeded");
  });
});

describe("FakeGateway: đóng cửa (cancel)", () => {
  it("khóa chưa từng gặp -> hủy: failed payment_canceled; charge SAU ĐÓ bằng khóa này bị từ chối, không trừ tiền", async () => {
    const req = request();
    const closed = await gateway.cancel(req.idempotencyKey);
    assert.equal(closed.status, "failed");
    assert.equal(closed.status === "failed" && closed.failureCode, CANCELED_FAILURE_CODE);

    const late = await gateway.charge(req);
    assert.deepEqual(late, closed, "charge tới muộn nhận đúng kết quả hủy");
    assert.equal(gateway.capturedCharges().length, 0);
    assert.deepEqual(await gateway.retrieve(req.idempotencyKey), closed);
  });

  it("đã trừ tiền rồi -> không hủy được, trả succeeded", async () => {
    const req = request();
    const paid = await gateway.charge(req);
    assert.deepEqual(await gateway.cancel(req.idempotencyKey), paid);
    assert.equal(gateway.capturedCharges().length, 1);
  });

  it("đang xử lý dở -> processing (không hủy giữa chừng)", async () => {
    const slow = new FakeGateway({ latencyMs: 50 });
    const req = request();
    const pending = slow.charge(req);
    assert.deepEqual(await slow.cancel(req.idempotencyKey), { status: "processing" });
    assert.equal((await pending).status, "succeeded");
  });

  it("gọi cancel nhiều lần: cùng một kết quả (idempotent)", async () => {
    const key = randomUUID();
    const first = await gateway.cancel(key);
    assert.deepEqual(await gateway.cancel(key), first);
  });

  it("★ 20 charge và 20 cancel cùng khóa chạy xen kẽ: hoặc trừ đúng 1 lần, hoặc không trừ; mọi bên thấy CÙNG kết quả", async () => {
    for (let round = 0; round < 20; round++) {
      const g = new FakeGateway({ latencyMs: 1 });
      const req = request();
      const ops = Array.from({ length: 40 }, (_, i) => (i % 2 === round % 2 ? g.charge(req) : g.cancel(req.idempotencyKey)));
      const results = await Promise.all(ops);
      const final = await g.retrieve(req.idempotencyKey);
      assert.ok(final.status === "succeeded" || final.status === "failed");
      assert.equal(g.capturedCharges().length, final.status === "succeeded" ? 1 : 0);
      // Không ai nhận một kết quả CUỐI khác với sổ (processing là "chưa xong", được phép)
      for (const r of results) {
        if (r.status !== "processing") assert.deepEqual(r, final);
      }
    }
  });
});
