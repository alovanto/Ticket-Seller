// CỔNG THANH TOÁN GIẢ LẬP: cài đặt PaymentGateway, hành xử giống cổng thật ở những điểm
// quan trọng (chống trừ 2 lần theo idempotencyKey, lỗi mạng, mất câu trả lời sau khi đã trừ tiền).
//
// Giống chế độ test của Stripe: kết quả do TOKEN phương thức thanh toán quyết định.
// Khi thay bằng cổng thật, route/service không đổi, chỉ có giá trị token khác đi.
//
// Giới hạn: "sổ cái" nằm trong bộ nhớ tiến trình -> khởi động lại server là mất.
// Cổng thật lưu ở phía họ, vĩnh viễn. Với mục đích học và test thì đủ.
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  type ChargeRequest,
  type ChargeResult,
  GatewayRequestError,
  GatewayUnavailableError,
  type PaymentGateway,
} from "./gateway.ts";

// Token test và kết quả tương ứng
export const FAKE_PAYMENT_METHODS = {
  success: "pm_card_visa",
  declined: "pm_card_declined",
  insufficientFunds: "pm_card_insufficient_funds",
  // Mất kết nối TRƯỚC khi yêu cầu tới ngân hàng: chưa trừ tiền
  networkError: "pm_network_error",
  // Ngân hàng ĐÃ trừ tiền, nhưng câu trả lời bị mất trên đường về (ca nguy hiểm nhất)
  timeoutAfterCharge: "pm_timeout_after_charge",
} as const;

// Một khoản tiền đã THỰC SỰ bị trừ (để test và đối soát kiểm tra "có bị trừ 2 lần không")
export type CapturedCharge = {
  providerRef: string;
  idempotencyKey: string;
  amount: number;
  currency: string;
  reference: string;
};

type LedgerEntry = {
  fingerprint: string; // nội dung yêu cầu, để phát hiện dùng lại khóa cho yêu cầu KHÁC
  result: Promise<ChargeResult>;
};

export class FakeGateway implements PaymentGateway {
  readonly provider = "fake";

  readonly #latencyMs: number;
  // Sổ cái theo idempotencyKey: gặp lại khóa cũ -> trả kết quả cũ
  readonly #ledger = new Map<string, LedgerEntry>();
  readonly #captured: CapturedCharge[] = [];

  constructor(options: { latencyMs?: number } = {}) {
    this.#latencyMs = options.latencyMs ?? 0;
  }

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    validate(request);
    const fingerprint = JSON.stringify([request.amount, request.currency, request.paymentMethod, request.reference]);

    // ① Đã gặp khóa này: trả ĐÚNG kết quả cũ (kể cả khi lần trước còn đang xử lý dở)
    const existing = this.#ledger.get(request.idempotencyKey);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new GatewayRequestError("idempotencyKey đã được dùng cho một yêu cầu thanh toán khác");
      }
      return existing.result;
    }

    // ② Mất kết nối trước khi tới ngân hàng: KHÔNG ghi sổ -> thử lại cùng khóa là một yêu cầu mới
    if (request.paymentMethod === FAKE_PAYMENT_METHODS.networkError) {
      await sleep(this.#latencyMs);
      throw new GatewayUnavailableError("Không kết nối được tới cổng thanh toán");
    }

    // ③ Ghi sổ NGAY (đồng bộ, trước mọi await): 20 request cùng khóa tới cùng lúc thì
    //    request đầu ghi sổ, 19 request sau rơi vào ① và chờ CHUNG một kết quả.
    //    Đặt dòng này sau một await -> cả 20 cùng thấy sổ trống -> trừ tiền 20 lần.
    const result = this.#process(request);
    this.#ledger.set(request.idempotencyKey, { fingerprint, result });
    const outcome = await result;

    // ④ Đã trừ tiền xong nhưng câu trả lời "bị mất": người gọi nhận lỗi, tiền vẫn mất.
    //    Thử lại cùng khóa -> rơi vào ① -> nhận kết quả thật (succeeded), không trừ thêm.
    if (request.paymentMethod === FAKE_PAYMENT_METHODS.timeoutAfterCharge) {
      throw new GatewayUnavailableError("Hết thời gian chờ phản hồi từ cổng thanh toán");
    }
    return outcome;
  }

  async #process(request: ChargeRequest): Promise<ChargeResult> {
    await sleep(this.#latencyMs); // giả lập thời gian ngân hàng xử lý
    const providerRef = `fake_${randomBytes(12).toString("base64url")}`;

    switch (request.paymentMethod) {
      case FAKE_PAYMENT_METHODS.success:
      case FAKE_PAYMENT_METHODS.timeoutAfterCharge:
        this.#captured.push({
          providerRef,
          idempotencyKey: request.idempotencyKey,
          amount: request.amount,
          currency: request.currency,
          reference: request.reference,
        });
        return { status: "succeeded", providerRef };
      case FAKE_PAYMENT_METHODS.declined:
        return { status: "failed", providerRef, failureCode: "card_declined" };
      case FAKE_PAYMENT_METHODS.insufficientFunds:
        return { status: "failed", providerRef, failureCode: "insufficient_funds" };
      default:
        return { status: "failed", providerRef, failureCode: "payment_method_invalid" };
    }
  }

  // Các khoản tiền đã thực sự bị trừ. Chỉ cổng GIẢ có (không thuộc interface PaymentGateway):
  // cổng thật thì tra trên trang quản trị / API đối soát của họ.
  capturedCharges(): readonly CapturedCharge[] {
    return [...this.#captured];
  }
}

// Dữ liệu sai = lỗi lập trình phía mình (service phải gửi đúng), không phải lỗi của khách
function validate(r: ChargeRequest): void {
  if (!Number.isSafeInteger(r.amount) || r.amount <= 0) {
    throw new GatewayRequestError("amount phải là số nguyên dương");
  }
  if (!/^[A-Z]{3}$/.test(r.currency)) {
    throw new GatewayRequestError("currency phải là mã ISO 4217 (3 chữ in hoa)");
  }
  if (r.idempotencyKey.length < 8 || r.idempotencyKey.length > 200) {
    throw new GatewayRequestError("idempotencyKey phải dài 8–200 ký tự");
  }
  if (r.paymentMethod.length === 0 || r.reference.length === 0) {
    throw new GatewayRequestError("Thiếu paymentMethod hoặc reference");
  }
}
