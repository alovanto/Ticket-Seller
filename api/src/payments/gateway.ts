// HỢP ĐỒNG chung cho MỌI cổng thanh toán (giả lập, VNPay, Stripe...).
//
// Kiến trúc Ports & Adapters: phần nghiệp vụ (services/) chỉ biết interface PaymentGateway
// dưới đây ("ổ cắm"). Mỗi cổng thanh toán là một "phích cắm" cài đặt interface này.
// Đổi cổng = viết adapter mới, KHÔNG sửa service hay route.
//
// Module này cố tình KHÔNG biết gì về vé, đơn hàng, HTTP hay database
// -> dùng lại được cho hệ thống bán hàng khác.

export type ChargeRequest = {
  // Khóa chống trừ tiền 2 lần PHÍA CỔNG: gửi lại cùng khóa -> cổng trả kết quả cũ, không trừ thêm.
  // Phải duy nhất trên toàn hệ thống (cổng không biết "user" của mình là ai).
  idempotencyKey: string;
  // Số tiền theo đơn vị nhỏ nhất của loại tiền (VND: đồng; USD: cent). Số nguyên dương.
  amount: number;
  // Mã tiền tệ ISO 4217: "VND", "USD"...
  currency: string;
  // Phương thức thanh toán dạng TOKEN do cổng cấp cho trình duyệt (vd "pm_card_visa").
  // Server KHÔNG BAO GIỜ nhận số thẻ -> không phải gánh chuẩn bảo mật thẻ PCI DSS.
  paymentMethod: string;
  // Mã tham chiếu phía mình (vd "order_123"): in trên sao kê của cổng, dùng để đối soát.
  reference: string;
};

export type ChargeResult =
  | {
      status: "succeeded";
      providerRef: string; // mã giao dịch phía cổng
    }
  | {
      status: "failed";
      providerRef: string;
      // Mã lý do cho máy đọc: card_declined, insufficient_funds, payment_method_invalid...
      failureCode: string;
    };

export interface PaymentGateway {
  // Tên cổng, lưu vào payments.provider (vd "fake", "vnpay")
  readonly provider: string;
  charge(request: ChargeRequest): Promise<ChargeResult>;
}

// ---------------------------------------------------------------------------
// Hai loại lỗi mà MỌI adapter phải phân biệt được, vì cách xử lý khác hẳn nhau.
// ---------------------------------------------------------------------------

// KHÔNG BIẾT KẾT QUẢ: mất mạng, hết thời gian chờ, cổng bảo trì...
// Tiền CÓ THỂ đã bị trừ (ngân hàng làm xong nhưng câu trả lời bị mất trên đường về).
// -> TUYỆT ĐỐI không coi là thất bại. Payment giữ trạng thái 'processing';
//    thử lại với CÙNG idempotencyKey (cổng trả kết quả thật) hoặc để worker đối soát.
export class GatewayUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayUnavailableError";
  }
}

// YÊU CẦU SAI: thiếu/sai dữ liệu, dùng lại idempotencyKey cho nội dung khác...
// Đây là lỗi lập trình phía mình, thử lại cũng không đỡ.
export class GatewayRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayRequestError";
  }
}
