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

// Kết quả khi HỎI LẠI cổng về một khóa (phase 4, worker đối soát)
export type LookupResult =
  | ChargeResult
  // Cổng đã nhận yêu cầu nhưng ngân hàng chưa trả lời xong -> chưa biết, hỏi lại sau
  | { status: "processing" }
  // Cổng CHƯA TỪNG nhận yêu cầu nào mang khóa này (tới thời điểm hỏi)
  | { status: "not_found" };

// Kết quả CUỐI CÙNG của một khóa sau khi đã "đóng cửa" (cancel): không còn not_found
export type ClosedResult = Exclude<LookupResult, { status: "not_found" }>;

export interface PaymentGateway {
  // Tên cổng, lưu vào payments.provider (vd "fake", "vnpay")
  readonly provider: string;
  charge(request: ChargeRequest): Promise<ChargeResult>;

  // HỎI LẠI: "giao dịch mang khóa này kết thúc thế nào?". CHỈ ĐỌC, không làm thay đổi gì ở cổng
  // -> gọi lại bao nhiêu lần cũng an toàn. Không hỏi được -> ném GatewayUnavailableError.
  // (Stripe: lấy lại PaymentIntent; VNPay: API truy vấn giao dịch querydr.)
  retrieve(idempotencyKey: string): Promise<LookupResult>;

  // ĐÓNG CỬA: nếu cổng CHƯA trừ tiền với khóa này thì hủy luôn, mọi lần charge SAU ĐÓ bằng khóa này
  // đều bị từ chối (failed: payment_canceled). Trả về kết quả CUỐI CÙNG của khóa:
  //   đã trừ tiền trước đó -> succeeded (không hủy được) | đang xử lý dở -> processing | còn lại -> failed.
  // Vì sao cần, thay vì tin "not_found" của retrieve(): "chưa từng nhận" chỉ đúng TẠI LÚC HỎI. Một lệnh
  // charge cùng khóa có thể đang trên đường tới cổng (khách bấm lại đúng lúc đó) và tới SAU câu hỏi
  // -> tiền bị trừ mà mình đã ghi 'failed'. Hủy ở phía cổng làm hai việc "kiểm tra" và "chốt" thành
  // MỘT thao tác nguyên tử ở nơi giữ tiền -> hoặc charge tới trước (succeeded), hoặc cancel tới trước.
  // (Stripe: hủy PaymentIntent; VNPay: link thanh toán có hạn vnp_ExpireDate, hỏi lại sau khi hết hạn.)
  cancel(idempotencyKey: string): Promise<ClosedResult>;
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
