// Nghiệp vụ THANH TOÁN đơn hàng: luồng 3 bước giống hệ thống thật.
//
//   Bước 1 (transaction ngắn): khóa đơn, kiểm tra trả được không, INSERT payment 'processing' -> COMMIT
//   Bước 2 (NGOÀI transaction): gọi cổng thanh toán (có thể mất vài giây)
//   Bước 3 (transaction):        succeeded -> payment 'succeeded' + đơn 'paid' + xuất vé
//                                failed    -> payment 'failed' (đơn vẫn 'held', thử lại bằng mã MỚI)
//                                không rõ  -> giữ 'processing', trả 202; khách hỏi lại bằng CÙNG mã
//
// Vì sao gọi cổng NGOÀI transaction: giữ transaction mở trong lúc chờ mạng thì khóa và kết nối DB
// bị chiếm suốt thời gian đó -> lúc cao điểm cả hệ thống nghẽn.
//
// Service chỉ biết interface PaymentGateway (Ports & Adapters), không biết đang dùng cổng nào.
// Không biết gì về HTTP: nhận dữ liệu đã kiểm tra, trả kết quả, ném AppError.
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { config } from "../config.ts";
import { pool, withTransaction } from "../db.ts";
import { AppError } from "../errors.ts";
import { type ChargeResult, GatewayUnavailableError, type PaymentGateway } from "../payments/gateway.ts";
import { getOrderForUser, type OrderView } from "./orders.ts";
import { issueTicketsForOrder, listTicketsForOrder, type TicketView } from "./tickets.ts";

export type PaymentView = {
  id: number;
  status: "processing" | "succeeded" | "failed";
  amount: number;
  currency: string;
  provider: string;
  failure_code: string | null;
  created_at: Date;
  completed_at: Date | null;
};

export type PaymentRow = PaymentView & {
  order_id: number;
  idempotency_key: string;
  request_hash: string;
};

// Cổng ĐÃ trừ tiền nhưng đơn không còn 'held' -> không giao vé được, phải hoàn tiền.
// Chưa có luồng hoàn tiền tự động (để phase 10, khi có cổng thật — xem Design.md §12): payment được
// giữ 'processing' và lỗi này phải tới tay NGƯỜI vận hành, tuyệt đối không im lặng.
export class RefundRequiredError extends Error {
  readonly paymentId: number;
  readonly orderId: number;
  constructor(paymentId: number, orderId: number) {
    super(
      `CẦN HOÀN TIỀN: payment ${paymentId} đã được cổng xác nhận nhưng đơn ${orderId} không còn ở trạng thái held`,
    );
    this.name = "RefundRequiredError";
    this.paymentId = paymentId;
    this.orderId = orderId;
  }
}

// Khóa gửi sang cổng: phải duy nhất TOÀN HỆ THỐNG (cổng không biết user của mình là ai)
// và GIỮ NGUYÊN khi thử lại -> ghép user + mã của client (mã client là UUID ngẫu nhiên).
// API (khi trừ tiền) và worker (khi hỏi lại) PHẢI dùng chung hàm này: lệch một ký tự là hỏi nhầm khóa.
export function gatewayKey(userId: number, idempotencyKey: string): string {
  return `u${userId}:${idempotencyKey}`;
}

export type PayOutcome = {
  // succeeded: đã trả xong, có vé | processing: chưa biết kết quả, hỏi lại sau bằng cùng mã
  result: "succeeded" | "processing";
  // true = request này không tạo payment mới (gửi lại cùng mã) -> route trả 200 thay vì 201
  replayed: boolean;
  payment: PaymentView;
  order: OrderView;
  tickets: TicketView[];
};

type PayInput = {
  gateway: PaymentGateway;
  userId: number;
  orderId: number;
  idempotencyKey: string;
  paymentMethod: string; // token của cổng (vd "pm_card_visa"), KHÔNG BAO GIỜ là số thẻ
};

const PAYMENT_COLUMNS = `id, order_id, status, amount, currency, provider, failure_code,
                         idempotency_key, request_hash, created_at, completed_at`;

// Lý do thất bại (mã của cổng) -> thông báo cho khách. Mã lạ vẫn có thông báo chung.
const FAILURE_MESSAGES: Record<string, string> = {
  card_declined: "Thẻ bị ngân hàng từ chối. Hãy thử thẻ khác.",
  insufficient_funds: "Tài khoản không đủ tiền.",
  payment_method_invalid: "Phương thức thanh toán không hợp lệ.",
  // Worker đối soát đã "đóng cửa" lần thanh toán quá lâu không có kết quả (tiền chưa bị trừ)
  payment_canceled: "Lần thanh toán này đã bị hủy vì quá lâu không có kết quả, tiền chưa bị trừ. Hãy thanh toán lại.",
};

export async function payOrder(input: PayInput): Promise<PayOutcome> {
  // "Vân tay" của yêu cầu: cùng mã mà khác đơn hoặc khác phương thức -> 422, không trả nhầm kết quả cũ
  const requestHash = createHash("sha256")
    .update(JSON.stringify([input.orderId, input.paymentMethod]))
    .digest("hex");

  // ① Mã này đã có payment (khách bấm lại, mạng gửi lại, hỏi lại sau 202)
  const existing = await findPaymentByKey(input.userId, input.idempotencyKey);
  if (existing) return resume(input, existing, requestHash);

  // ② Bước 1: tạo payment 'processing'
  let started: { created: boolean; payment: PaymentRow };
  try {
    started = await withTransaction((client) => startPayment(client, input, requestHash));
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Một request khác vừa chen vào (DB chặn bằng UNIQUE, xem migration 004):
    // - cùng mã -> request đó tạo payment trước -> làm tiếp payment đó như gửi lại
    const sameKey = await findPaymentByKey(input.userId, input.idempotencyKey);
    if (sameKey) return resume(input, sameKey, requestHash);
    // - khác mã -> đơn đang có payment khác chạy hoặc đã trả xong
    throw await explainActivePayment(input.orderId);
  }

  // Trong lúc chờ khóa đơn, một request CÙNG MÃ đã tạo payment trước -> xử lý như gửi lại
  if (!started.created) return resume(input, started.payment, requestHash);

  // ③ Bước 2 + 3
  return chargeAndFinalize(input, started.payment, false);
}

// ---------------------------------------------------------------------------
// Bước 1 — trong transaction: khóa dòng đơn rồi mới kiểm tra (không có khe hở giữa đọc và ghi)
// ---------------------------------------------------------------------------
async function startPayment(
  client: PoolClient,
  input: PayInput,
  requestHash: string,
): Promise<{ created: boolean; payment: PaymentRow }> {
  // FOR UPDATE: khóa dòng đơn tới hết transaction. Thứ tự khóa của hệ thống:
  // user (advisory) -> orders -> ticket_types. Luồng này chỉ khóa orders -> không thể vòng chờ.
  // Lọc theo user_id: đơn người khác = không tồn tại (404), chống IDOR.
  const { rows } = await client.query<{ status: string; total: number; expired: boolean }>(
    `SELECT status, total, expires_at <= now() AS expired
       FROM orders WHERE id = $1 AND user_id = $2
        FOR UPDATE`,
    [input.orderId, input.userId],
  );
  const order = rows[0];
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng");

  // ĐANG GIỮ KHÓA: kiểm tra lại mã (giống luồng giữ chỗ). Bước ① kiểm tra lúc chưa có khóa;
  // request cùng mã đến trước có thể đã tạo payment (thậm chí trả xong, đơn đã 'paid') trong lúc
  // mình chờ khóa -> phải trả kết quả của nó (200), KHÔNG được báo 409 ORDER_ALREADY_PAID.
  const { rows: sameKey } = await client.query<PaymentRow>(
    `SELECT ${PAYMENT_COLUMNS} FROM payments WHERE user_id = $1 AND idempotency_key = $2`,
    [input.userId, input.idempotencyKey],
  );
  if (sameKey[0]) return { created: false, payment: sameKey[0] };

  if (order.status === "paid") {
    throw new AppError(409, "ORDER_ALREADY_PAID", "Đơn này đã được thanh toán");
  }
  if (order.status === "expired" || (order.status === "held" && order.expired)) {
    throw new AppError(409, "ORDER_EXPIRED", "Đơn đã hết thời gian giữ chỗ, hãy đặt lại");
  }
  if (order.status !== "held") {
    throw new AppError(409, "ORDER_NOT_PAYABLE", "Đơn ở trạng thái không thể thanh toán");
  }
  if (order.total <= 0) {
    // Cổng thanh toán không nhận khoản 0đ. Vé miễn phí cần luồng riêng (chưa có trong đặc tả).
    throw new AppError(409, "ORDER_NOT_PAYABLE", "Đơn 0đ chưa được hỗ trợ thanh toán");
  }

  // Số tiền lấy từ DB (orders.total), KHÔNG từ client. Chụp lại vào payments.
  // UNIQUE uq_payments_order_active: đơn đã có payment processing/succeeded -> lỗi 23505 ở đây.
  const { rows: inserted } = await client.query<PaymentRow>(
    `INSERT INTO payments (order_id, user_id, amount, currency, provider, idempotency_key, request_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${PAYMENT_COLUMNS}`,
    [
      input.orderId,
      input.userId,
      order.total,
      config.payments.currency,
      input.gateway.provider,
      input.idempotencyKey,
      requestHash,
    ],
  );
  const payment = inserted[0];
  if (!payment) throw new Error("INSERT payments không trả về dòng nào");
  return { created: true, payment };
}

// ---------------------------------------------------------------------------
// Gặp lại mã cũ: trả đúng kết quả đã lưu, hoặc làm tiếp nếu còn dở
// ---------------------------------------------------------------------------
async function resume(input: PayInput, payment: PaymentRow, requestHash: string): Promise<PayOutcome> {
  if (payment.request_hash !== requestHash) {
    throw new AppError(
      422,
      "IDEMPOTENCY_KEY_REUSED",
      "Idempotency-Key này đã được dùng cho một yêu cầu thanh toán KHÁC. Mỗi lần thanh toán mới cần một mã mới.",
    );
  }
  if (payment.status === "succeeded") return buildOutcome(input, payment, "succeeded", true);
  if (payment.status === "failed") throw paymentFailedError(payment.failure_code);
  // 'processing': lần trước chưa có kết quả (cổng lỗi mạng, server sập giữa chừng...)
  // -> gọi lại cổng với CÙNG khóa: cổng đã trừ tiền thì trả kết quả cũ, không trừ lần 2.
  return chargeAndFinalize(input, payment, true);
}

// ---------------------------------------------------------------------------
// Bước 2 (gọi cổng, ngoài transaction) + Bước 3 (ghi kết quả)
// ---------------------------------------------------------------------------
async function chargeAndFinalize(input: PayInput, payment: PaymentRow, replayed: boolean): Promise<PayOutcome> {
  let result: ChargeResult;
  try {
    result = await input.gateway.charge({
      idempotencyKey: gatewayKey(input.userId, payment.idempotency_key),
      amount: payment.amount,
      currency: payment.currency,
      paymentMethod: input.paymentMethod,
      reference: `order_${payment.order_id}`,
    });
  } catch (err) {
    if (err instanceof GatewayUnavailableError) {
      // KHÔNG BIẾT tiền đã bị trừ hay chưa -> TUYỆT ĐỐI không báo thất bại.
      // Giữ 'processing'; khách hỏi lại bằng cùng mã (phase 4: worker đối soát tự động).
      return buildOutcome(input, payment, "processing", replayed);
    }
    throw err; // lỗi lập trình (GatewayRequestError...) -> 500, payment vẫn 'processing' để điều tra
  }

  const final = await recordGatewayResult(payment, result);
  // 'replayed' giữ theo request NÀY (người tạo payment vẫn nhận 201), không phụ thuộc
  // request nào chạy nhanh hơn và ghi kết quả vào DB trước.
  if (final.status === "succeeded") return buildOutcome(input, final, "succeeded", replayed);
  throw paymentFailedError(final.failure_code);
}

// ---------------------------------------------------------------------------
// Bước 3 — GHI KẾT QUẢ CUỐI CÙNG của cổng vào DB. Dùng chung cho API (vừa gọi cổng xong)
// và worker đối soát (vừa hỏi lại cổng xong): một chỗ duy nhất quyết định "succeeded thì ghi những gì".
//
// An toàn khi nhiều bên cùng ghi một payment (khách bấm lại + worker cùng lúc): mọi câu ghi đều có điều kiện
// 'processing' / 'held' -> bên tới sau cập nhật 0 dòng và chỉ đọc lại kết quả bên kia đã ghi.
// Trả về payment SAU KHI ghi (succeeded hoặc failed). Ném RefundRequiredError nếu tiền đã trừ mà không giao vé được.
// ---------------------------------------------------------------------------
export async function recordGatewayResult(
  payment: { id: number; order_id: number },
  result: ChargeResult,
): Promise<PaymentRow> {
  if (result.status === "failed") {
    const { rows } = await pool.query<PaymentRow>(
      `UPDATE payments
          SET status = 'failed', failure_code = $2, provider_ref = $3, completed_at = now()
        WHERE id = $1 AND status = 'processing'
       RETURNING ${PAYMENT_COLUMNS}`,
      [payment.id, result.failureCode, result.providerRef],
    );
    // 0 dòng = bên khác (cùng mã, hoặc worker) đã ghi kết quả trước -> dùng kết quả đã lưu
    return rows[0] ?? (await reloadPayment(payment.id));
  }

  const finalized = await withTransaction(async (client) => {
    // Khóa đơn TRƯỚC (cùng thứ tự với bước 1). Đơn đã bắt đầu thanh toán trước hạn thì vẫn hoàn tất,
    // kể cả khi kết quả về sau expires_at: tiền đã trừ thì phải giao vé (worker phase 4 không được
    // nhả vé của đơn đang có payment 'processing').
    const { rowCount: orderUpdated } = await client.query(
      "UPDATE orders SET status = 'paid', paid_at = now() WHERE id = $1 AND status = 'held'",
      [payment.order_id],
    );
    // Đơn không còn 'held' (thường là: request khác cùng mã đã hoàn tất trong lúc mình chờ khóa).
    // Dừng NGAY khi CHƯA ghi gì: trả null thì withTransaction sẽ COMMIT, nên mọi lệnh ghi
    // phải nằm SAU dòng này (nếu không sẽ commit nửa vời: payment succeeded mà đơn chưa paid).
    if (!orderUpdated) return null;

    const { rows } = await client.query<PaymentRow>(
      `UPDATE payments
          SET status = 'succeeded', provider_ref = $2, completed_at = now()
        WHERE id = $1 AND status = 'processing'
       RETURNING ${PAYMENT_COLUMNS}`,
      [payment.id, result.providerRef],
    );
    const updated = rows[0];
    if (!updated) {
      // Không thể xảy ra nếu code đúng (đơn còn held thì payment phải còn processing).
      // Ném lỗi -> ROLLBACK cả việc đổi đơn sang paid ở trên.
      throw new Error(`Payment ${payment.id} không còn 'processing' trong khi đơn ${payment.order_id} vẫn 'held'`);
    }
    await issueTicketsForOrder(client, payment.order_id);
    return updated;
  });

  if (finalized) return finalized;

  const current = await reloadPayment(payment.id);
  if (current.status === "succeeded") return current;
  // Cổng ĐÃ trừ tiền nhưng đơn không còn 'held' (vd bị hủy) -> phải hoàn tiền. Để payment 'processing'
  // (vẫn được tính là "có thể đã trừ tiền") và báo lỗi để đội vận hành xử lý, tuyệt đối không im lặng.
  throw new RefundRequiredError(payment.id, payment.order_id);
}

// ---------------------------------------------------------------------------
async function buildOutcome(
  input: PayInput,
  payment: PaymentRow,
  result: PayOutcome["result"],
  replayed: boolean,
): Promise<PayOutcome> {
  const order = await getOrderForUser(input.userId, payment.order_id);
  if (!order) throw new Error(`Không đọc được đơn ${payment.order_id} của payment ${payment.id}`);
  const tickets = result === "succeeded" ? await listTicketsForOrder(input.userId, payment.order_id) : [];
  return { result, replayed, payment: toView(payment), order, tickets };
}

function toView(row: PaymentRow): PaymentView {
  return {
    id: row.id,
    status: row.status,
    amount: row.amount,
    currency: row.currency,
    provider: row.provider,
    failure_code: row.failure_code,
    created_at: row.created_at,
    completed_at: row.completed_at,
  };
}

// 402 Payment Required: mã HTTP dành cho thanh toán bị từ chối. Mã lỗi = lý do của cổng, viết hoa.
function paymentFailedError(failureCode: string | null): AppError {
  const code = (failureCode ?? "payment_failed").toUpperCase();
  const message = (failureCode && FAILURE_MESSAGES[failureCode]) || "Thanh toán không thành công.";
  return new AppError(402, code, message);
}

// INSERT bị UNIQUE chặn vì đơn đã có payment khác đang chạy / đã xong -> chọn mã lỗi đúng
async function explainActivePayment(orderId: number): Promise<AppError> {
  const { rows } = await pool.query<{ status: string }>(
    "SELECT status FROM payments WHERE order_id = $1 AND status IN ('processing', 'succeeded')",
    [orderId],
  );
  if (rows[0]?.status === "succeeded") {
    return new AppError(409, "ORDER_ALREADY_PAID", "Đơn này đã được thanh toán");
  }
  return new AppError(
    409,
    "PAYMENT_IN_PROGRESS",
    "Đơn đang có một lần thanh toán khác chưa xong. Hãy chờ kết quả của lần đó.",
  );
}

async function findPaymentByKey(userId: number, idempotencyKey: string): Promise<PaymentRow | null> {
  const { rows } = await pool.query<PaymentRow>(
    `SELECT ${PAYMENT_COLUMNS} FROM payments WHERE user_id = $1 AND idempotency_key = $2`,
    [userId, idempotencyKey],
  );
  return rows[0] ?? null;
}

async function reloadPayment(id: number): Promise<PaymentRow> {
  const { rows } = await pool.query<PaymentRow>(`SELECT ${PAYMENT_COLUMNS} FROM payments WHERE id = $1`, [id]);
  if (!rows[0]) throw new Error(`Không tìm thấy payment ${id}`);
  return rows[0];
}

function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; constraint?: unknown };
  return (
    e.code === "23505" &&
    (e.constraint === "uq_payments_order_active" || e.constraint === "uq_payments_user_idempotency")
  );
}
