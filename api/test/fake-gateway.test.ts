// Test cổng thanh toán giả: KHÔNG cần database, chỉ kiểm tra hành vi của adapter.
// Mọi adapter thật sau này (VNPay, Stripe...) cũng phải thỏa các tính chất này.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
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
