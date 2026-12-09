// ADAPTER gọi cổng thanh toán qua HTTP (hiện: cổng giả chạy riêng, xem fake-gateway-server.ts).
// Cổng thật (phase 10) cũng sẽ là một adapter HTTP kiểu này, chỉ khác đường dẫn, chữ ký và khóa API.
//
// Việc quan trọng nhất của adapter: PHÂN LOẠI lỗi đúng.
//   - Không gửi được / không nhận được trả lời / trả lời không hiểu được -> GatewayUnavailableError
//     ("không biết kết quả": tiền CÓ THỂ đã bị trừ, tuyệt đối không coi là thất bại)
//   - Cổng nói rõ yêu cầu của mình sai (4xx) -> GatewayRequestError (lỗi lập trình phía mình)
// Nghi ngờ thì luôn chọn "không biết": coi nhầm "không biết" là "thất bại" có thể làm khách bị trừ tiền 2 lần,
// còn coi nhầm ngược lại chỉ làm payment chờ đối soát lâu hơn.
import {
  type ChargeRequest,
  type ChargeResult,
  type ClosedResult,
  GatewayRequestError,
  GatewayUnavailableError,
  type LookupResult,
  type PaymentGateway,
} from "./gateway.ts";

export class HttpGateway implements PaymentGateway {
  readonly provider: string;
  readonly #baseUrl: string;
  readonly #timeoutMs: number;

  constructor(options: { provider: string; baseUrl: string; timeoutMs: number }) {
    this.provider = options.provider;
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#timeoutMs = options.timeoutMs;
  }

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    const body = await this.#send("POST", "/v1/charges", request);
    return parseResult(body, ["succeeded", "failed"]) as ChargeResult;
  }

  async retrieve(idempotencyKey: string): Promise<LookupResult> {
    const body = await this.#send("GET", `/v1/charges/${encodeURIComponent(idempotencyKey)}`);
    return parseResult(body, ["succeeded", "failed", "processing", "not_found"]);
  }

  async cancel(idempotencyKey: string): Promise<ClosedResult> {
    const body = await this.#send("POST", `/v1/charges/${encodeURIComponent(idempotencyKey)}/cancel`);
    return parseResult(body, ["succeeded", "failed", "processing"]) as ClosedResult;
  }

  async #send(method: "GET" | "POST", path: string, payload?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(this.#baseUrl + path, {
        method,
        headers: payload === undefined ? {} : { "content-type": "application/json" },
        body: payload === undefined ? undefined : JSON.stringify(payload),
        // Không chờ mãi: quá thời gian thì báo "không biết". Worker đối soát dựa vào giới hạn này
        // (chỉ đụng tới payment đã cũ hơn nhiều lần khoảng chờ, xem config.reconciliation.graceMs).
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (err) {
      // Mất kết nối, cổng tắt, hết thời gian chờ: yêu cầu CÓ THỂ đã tới cổng
      throw new GatewayUnavailableError(`Không nhận được trả lời từ cổng thanh toán: ${(err as Error).message}`);
    }

    if (res.status >= 500) {
      throw new GatewayUnavailableError(`Cổng thanh toán lỗi tạm thời (HTTP ${res.status})`);
    }
    if (res.status !== 200) {
      // 404 ở đây là gọi SAI ĐƯỜNG DẪN (cấu hình), KHÔNG phải "giao dịch không tồn tại"
      throw new GatewayRequestError(`Cổng thanh toán từ chối yêu cầu (HTTP ${res.status}): ${await safeText(res)}`);
    }
    try {
      return await res.json();
    } catch {
      throw new GatewayUnavailableError("Câu trả lời của cổng thanh toán không đọc được");
    }
  }
}

// Kiểm tra hình dạng câu trả lời. Trả lời lạ -> "không biết kết quả", không đoán.
function parseResult(body: unknown, allowed: LookupResult["status"][]): LookupResult {
  const b = body as { status?: unknown; providerRef?: unknown; failureCode?: unknown } | null;
  const status = b?.status;
  if (typeof status !== "string" || !(allowed as string[]).includes(status)) {
    throw new GatewayUnavailableError(`Cổng thanh toán trả về trạng thái không hợp lệ: ${String(status)}`);
  }
  if (status === "processing" || status === "not_found") return { status };

  if (typeof b?.providerRef !== "string" || b.providerRef.length === 0) {
    throw new GatewayUnavailableError("Câu trả lời của cổng thanh toán thiếu mã giao dịch");
  }
  if (status === "succeeded") return { status, providerRef: b.providerRef };
  if (typeof b.failureCode !== "string" || !/^[a-z][a-z0-9_]{1,50}$/.test(b.failureCode)) {
    throw new GatewayUnavailableError("Câu trả lời của cổng thanh toán thiếu hoặc sai mã lý do thất bại");
  }
  return { status: "failed", providerRef: b.providerRef, failureCode: b.failureCode };
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 200);
  } catch {
    return "";
  }
}
