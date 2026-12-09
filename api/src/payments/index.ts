// Chọn adapter cổng thanh toán theo cấu hình. Đây là chỗ DUY NHẤT biết có những cổng nào.
// Thêm cổng thật (phase 10): viết adapter mới cài đặt PaymentGateway rồi thêm một nhánh ở đây.
//
// "fake": gọi cổng giả đang chạy ở TIẾN TRÌNH RIÊNG (npm run fake-gateway) qua HTTP, KHÔNG tạo
// FakeGateway ngay trong tiến trình này. Lý do: API và worker phải cùng nhìn thấy MỘT sổ của cổng
// (xem giải thích đầu file fake-gateway.ts). Test vẫn truyền thẳng FakeGateway vào buildApp().
import { HttpGateway } from "./http-gateway.ts";
import type { PaymentGateway } from "./gateway.ts";

export function createPaymentGateway(options: {
  provider: "fake";
  fakeGatewayUrl: string;
  gatewayTimeoutMs: number;
}): PaymentGateway {
  switch (options.provider) {
    case "fake":
      return new HttpGateway({ provider: "fake", baseUrl: options.fakeGatewayUrl, timeoutMs: options.gatewayTimeoutMs });
  }
}
