// Adapter HTTP (src/payments/http-gateway.ts) gọi cổng giả chạy như một dịch vụ riêng
// (src/payments/fake-gateway-server.ts). KHÔNG cần database.
//
// Điều quan trọng nhất cần chứng minh: adapter PHÂN LOẠI lỗi đúng. Mọi trường hợp "không chắc"
// (mất kết nối, hết giờ, trả lời lạ) phải thành GatewayUnavailableError, không bao giờ thành "thất bại"
// hay "chưa từng nhận".
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { FAKE_PAYMENT_METHODS as PM, FakeGateway } from "../src/payments/fake-gateway.ts";
import { buildFakeGatewayServer } from "../src/payments/fake-gateway-server.ts";
import { type ChargeRequest, GatewayRequestError, GatewayUnavailableError } from "../src/payments/gateway.ts";
import { HttpGateway } from "../src/payments/http-gateway.ts";

function request(overrides: Partial<ChargeRequest> = {}): ChargeRequest {
  return {
    idempotencyKey: `u7:${randomUUID()}`,
    amount: 2_000_000,
    currency: "VND",
    paymentMethod: PM.success,
    reference: "order_1",
    ...overrides,
  };
}

async function startFakeServer(latencyMs: number) {
  const ledger = new FakeGateway({ latencyMs });
  const server = buildFakeGatewayServer(ledger);
  await server.listen({ host: "127.0.0.1", port: 0 }); // cổng 0 = hệ điều hành tự chọn cổng trống
  const { port } = server.server.address() as AddressInfo;
  return { ledger, server, url: `http://127.0.0.1:${port}` };
}

let fast: { ledger: FakeGateway; server: FastifyInstance; url: string };
let client: HttpGateway;

before(async () => {
  fast = await startFakeServer(5);
  client = new HttpGateway({ provider: "fake", baseUrl: fast.url, timeoutMs: 2000 });
});
after(async () => {
  await fast.server.close();
});

describe("HttpGateway ↔ cổng giả qua HTTP", () => {
  it("trừ tiền thành công; hỏi lại và đóng cửa đều trả đúng kết quả đó", async () => {
    const req = request();
    const paid = await client.charge(req);
    assert.equal(paid.status, "succeeded");
    assert.deepEqual(await client.retrieve(req.idempotencyKey), paid);
    assert.deepEqual(await client.cancel(req.idempotencyKey), paid);
  });

  it("thẻ bị từ chối -> failed kèm mã lý do", async () => {
    const result = await client.charge(request({ paymentMethod: PM.declined }));
    assert.equal(result.status === "failed" && result.failureCode, "card_declined");
  });

  it("★ cổng đã trừ tiền rồi CẮT kết nối -> không biết kết quả; hỏi lại qua HTTP thấy succeeded", async () => {
    const req = request({ paymentMethod: PM.timeoutAfterCharge });
    const before = fast.ledger.capturedCharges().length;
    await assert.rejects(client.charge(req), GatewayUnavailableError);
    assert.equal((await client.retrieve(req.idempotencyKey)).status, "succeeded");
    assert.equal(fast.ledger.capturedCharges().length, before + 1);
  });

  it("mất kết nối trước khi tới ngân hàng -> không biết kết quả; hỏi lại: not_found; đóng cửa: failed", async () => {
    const req = request({ paymentMethod: PM.networkError });
    await assert.rejects(client.charge(req), GatewayUnavailableError);
    assert.deepEqual(await client.retrieve(req.idempotencyKey), { status: "not_found" });
    assert.equal((await client.cancel(req.idempotencyKey)).status, "failed");
  });

  it("yêu cầu sai (số tiền 0) -> GatewayRequestError (lỗi lập trình), không trừ tiền", async () => {
    const before = fast.ledger.capturedCharges().length;
    await assert.rejects(client.charge(request({ amount: 0 })), GatewayRequestError);
    assert.equal(fast.ledger.capturedCharges().length, before);
  });

  it("★ gọi SAI đường dẫn (cấu hình sai) -> lỗi, KHÔNG BAO GIỜ bị hiểu thành 'chưa từng nhận'", async () => {
    const misconfigured = new HttpGateway({ provider: "fake", baseUrl: `${fast.url}/sai-duong-dan`, timeoutMs: 2000 });
    await assert.rejects(misconfigured.retrieve(`u7:${randomUUID()}`), GatewayRequestError);
  });
});

describe("HttpGateway: sự cố khi gọi cổng", () => {
  it("cổng không chạy -> không biết kết quả (cả charge, retrieve, cancel)", async () => {
    // Mở rồi đóng ngay một cổng để có địa chỉ chắc chắn không ai nghe
    const probe = await startFakeServer(0);
    await probe.server.close();
    const down = new HttpGateway({ provider: "fake", baseUrl: probe.url, timeoutMs: 2000 });
    const req = request();
    await assert.rejects(down.charge(req), GatewayUnavailableError);
    await assert.rejects(down.retrieve(req.idempotencyKey), GatewayUnavailableError);
    await assert.rejects(down.cancel(req.idempotencyKey), GatewayUnavailableError);
  });

  it("★ cổng chậm hơn thời gian chờ -> không biết kết quả; nhưng tiền VẪN bị trừ, hỏi lại sau thấy succeeded", async () => {
    const slow = await startFakeServer(300);
    try {
      const impatient = new HttpGateway({ provider: "fake", baseUrl: slow.url, timeoutMs: 50 });
      const req = request();
      await assert.rejects(impatient.charge(req), GatewayUnavailableError);

      const patient = new HttpGateway({ provider: "fake", baseUrl: slow.url, timeoutMs: 2000 });
      await new Promise((r) => setTimeout(r, 400)); // chờ "ngân hàng" xử lý xong
      assert.equal((await patient.retrieve(req.idempotencyKey)).status, "succeeded");
      assert.equal(slow.ledger.capturedCharges().length, 1);
    } finally {
      await slow.server.close();
    }
  });

  it("trả lời 200 nhưng nội dung lạ hoặc lỗi 5xx -> không biết kết quả (không đoán là thất bại)", async () => {
    let reply: { status: number; body: string } = { status: 200, body: "{}" };
    const weird: Server = createServer((_req, res) => {
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(reply.body);
    });
    await new Promise<void>((r) => weird.listen(0, "127.0.0.1", r));
    const { port } = weird.address() as AddressInfo;
    const strange = new HttpGateway({ provider: "fake", baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 2000 });
    try {
      const cases = [
        { status: 200, body: '{"status":"ok"}' }, // trạng thái không có trong hợp đồng
        { status: 200, body: '{"status":"succeeded"}' }, // thiếu mã giao dịch
        { status: 200, body: '{"status":"failed","providerRef":"x"}' }, // thiếu mã lý do
        { status: 200, body: "không phải JSON" },
        { status: 503, body: "{}" },
      ];
      for (const c of cases) {
        reply = c;
        await assert.rejects(strange.charge(request()), GatewayUnavailableError, c.body);
      }
    } finally {
      await new Promise((r) => weird.close(r));
    }
  });
});
