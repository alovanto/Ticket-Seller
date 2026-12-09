// ĐỐI SOÁT payment kẹt 'processing' (phase 4). Worker nền gọi hàm này định kỳ.
//
// Payment kẹt 'processing' = server KHÔNG BIẾT tiền đã bị trừ hay chưa (mất câu trả lời của cổng,
// server sập giữa chừng...). Khách có thể đã bỏ đi, nên không thể chỉ trông vào việc khách bấm lại.
// Worker hỏi lại BÊN GIỮ TIỀN (cổng thanh toán) bằng đúng khóa đã dùng, rồi ghi kết quả.
//
// Mỗi payment, theo thứ tự:
//   ① NHẬN VIỆC (một câu UPDATE, tự COMMIT): tăng check_attempts, dời next_check_at ra sau (backoff).
//      Không giữ khóa nào sau câu này -> gọi cổng thoải mái mà không chặn ai.
//   ② HỎI LẠI cổng (retrieve, chỉ đọc). Cổng nói "chưa từng nhận" -> ĐÓNG CỬA (cancel) chứ không tin luôn.
//   ③ GHI KẾT QUẢ bằng recordGatewayResult — CHUNG một hàm với API, nên luật "succeeded thì đơn paid +
//      xuất vé" chỉ nằm ở một chỗ.
// Không biết kết quả (cổng lỗi, đang xử lý dở) -> để nguyên 'processing', lượt sau (theo lịch ①) hỏi tiếp.
import { pool } from "../db.ts";
import {
  GatewayRequestError,
  GatewayUnavailableError,
  type LookupResult,
  type PaymentGateway,
} from "../payments/gateway.ts";
import { gatewayKey, recordGatewayResult, RefundRequiredError } from "./payments.ts";

// Lịch hỏi lại: lần 1 sau 30 giây, rồi gấp đôi mỗi lần (1, 2, 4, 8... phút), tối đa 1 giờ một lần
const BACKOFF_BASE_SECONDS = 30;
const BACKOFF_MAX_SECONDS = 3600;
// Hỏi tới lần này mà vẫn chưa ra kết quả (khoảng 4–5 giờ theo lịch trên) -> báo động cho người
export const ALERT_AFTER_ATTEMPTS = 10;

export type ReconcileOptions = {
  gateway: PaymentGateway;
  batchSize: number;
  // Chỉ đụng tới payment đã cũ hơn khoảng này (ms), để không chen vào lần thanh toán đang diễn ra
  graceMs: number;
};

export type ReconcileResult = {
  claimed: number; // số payment nhận việc lượt này
  succeeded: number[]; // payment id: cổng đã trừ tiền -> đơn paid, đã xuất vé
  failed: number[]; // cổng từ chối / đã hủy (tiền chưa bị trừ) -> khách trả lại được, hoặc đơn hết hạn sẽ được nhả
  pending: number[]; // chưa biết, sẽ hỏi lại
  stuck: number[]; // chưa biết, và đã hỏi >= ALERT_AFTER_ATTEMPTS lần -> cần người xem
  refundRequired: number[]; // đã trừ tiền nhưng không giao vé được -> cần hoàn tiền
  errors: { paymentId: number; message: string }[]; // lỗi bất ngờ (lỗi lập trình, DB...) -> cần người xem
};

type Claimed = { id: number; order_id: number; user_id: number; idempotency_key: string; check_attempts: number };

export async function reconcileStuckPayments({ gateway, batchSize, graceMs }: ReconcileOptions): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    claimed: 0,
    succeeded: [],
    failed: [],
    pending: [],
    stuck: [],
    refundRequired: [],
    errors: [],
  };

  // ① Nhận việc. Một câu duy nhất, chạy ngoài transaction (tự COMMIT ngay):
  //  - Chỉ payment 'processing' đã tới lịch: lần đầu = created_at + graceMs; các lần sau = next_check_at.
  //  - FOR UPDATE SKIP LOCKED: payment đang bị khóa (worker khác đang nhận, hoặc API đang ghi kết quả)
  //    thì bỏ qua -> nhiều worker chạy song song không nhận trùng.
  //  - Dời next_check_at NGAY lúc nhận: đó vừa là "giấy nhận việc" (worker khác không lấy lại),
  //    vừa là lịch hỏi lần sau nếu lần này không ra kết quả, vừa là chỗ tiếp quản nếu worker chết giữa chừng.
  //  - Nếu một lượt chạy quá lâu, worker khác có thể nhận lại đúng payment đó: vẫn ĐÚNG, vì hỏi lại chỉ đọc,
  //    cancel gọi bao nhiêu lần cũng cùng kết quả, và mọi câu ghi đều có điều kiện 'processing'.
  //  - LEAST(check_attempts, 20): chặn số mũ để phép nhân không tràn kiểu interval.
  const { rows: claimed } = await pool.query<Claimed>(
    `UPDATE payments p
        SET check_attempts = p.check_attempts + 1,
            next_check_at = now() + make_interval(
              secs => LEAST($4::float8, $3::float8 * power(2, LEAST(p.check_attempts, 20))))
      WHERE p.status = 'processing'
        AND p.id IN (
          SELECT id FROM payments
           WHERE status = 'processing'
             AND COALESCE(next_check_at, created_at + make_interval(secs => $2::float8 / 1000)) <= now()
           ORDER BY COALESCE(next_check_at, created_at), id
           LIMIT $1
             FOR UPDATE SKIP LOCKED)
     RETURNING p.id, p.order_id, p.user_id, p.idempotency_key, p.check_attempts`,
    [batchSize, graceMs, BACKOFF_BASE_SECONDS, BACKOFF_MAX_SECONDS],
  );
  result.claimed = claimed.length;

  // Xử lý lần lượt: mỗi payment chỉ là 1–2 lần gọi cổng; làm tuần tự để không dội hàng loạt
  // request vào một cổng có thể đang gặp sự cố.
  for (const payment of claimed) {
    try {
      await reconcileOne(gateway, payment, result);
    } catch (err) {
      // Một payment lỗi không được làm hỏng cả lượt. Lịch hỏi lại đã được dời ở ①.
      result.errors.push({ paymentId: payment.id, message: (err as Error).message });
    }
  }
  return result;
}

async function reconcileOne(gateway: PaymentGateway, payment: Claimed, result: ReconcileResult): Promise<void> {
  const key = gatewayKey(payment.user_id, payment.idempotency_key);

  let found: LookupResult;
  try {
    // ② Hỏi lại (chỉ đọc)
    found = await gateway.retrieve(key);
    // "Chưa từng nhận" chỉ đúng TẠI LÚC HỎI: khách có thể đang bấm lại cùng mã, lệnh charge đang trên
    // đường tới cổng. Ghi 'failed' ngay lúc này có thể sai (tiền bị trừ ngay sau đó).
    // -> Đóng cửa khóa ở phía cổng: từ giờ không ai trừ tiền bằng khóa này được nữa, và nhận kết quả CUỐI.
    if (found.status === "not_found") found = await gateway.cancel(key);
  } catch (err) {
    if (err instanceof GatewayUnavailableError) {
      markUnknown(payment, result);
      return;
    }
    if (err instanceof GatewayRequestError) {
      // Cổng nói yêu cầu của mình sai (lỗi lập trình / cấu hình): không đoán, để người xem
      result.errors.push({ paymentId: payment.id, message: err.message });
      return;
    }
    throw err;
  }

  if (found.status === "processing") {
    // Ngân hàng còn đang xử lý dở: chưa biết, hỏi lại sau
    markUnknown(payment, result);
    return;
  }

  // ③ Có kết quả cuối cùng -> ghi bằng đúng hàm của API
  try {
    const final = await recordGatewayResult(payment, found);
    (final.status === "succeeded" ? result.succeeded : result.failed).push(payment.id);
  } catch (err) {
    if (err instanceof RefundRequiredError) {
      result.refundRequired.push(payment.id);
      return;
    }
    throw err;
  }
}

function markUnknown(payment: Claimed, result: ReconcileResult): void {
  (payment.check_attempts >= ALERT_AFTER_ATTEMPTS ? result.stuck : result.pending).push(payment.id);
}
