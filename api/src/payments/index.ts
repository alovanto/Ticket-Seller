// Chọn adapter cổng thanh toán theo cấu hình. Đây là chỗ DUY NHẤT biết có những cổng nào.
// Thêm cổng thật (phase 10): viết adapter mới cài đặt PaymentGateway rồi thêm một nhánh ở đây.
import { FakeGateway } from "./fake-gateway.ts";
import type { PaymentGateway } from "./gateway.ts";

export function createPaymentGateway(options: { provider: "fake"; fakeLatencyMs: number }): PaymentGateway {
  switch (options.provider) {
    case "fake":
      return new FakeGateway({ latencyMs: options.fakeLatencyMs });
  }
}
