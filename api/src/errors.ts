// Lỗi nghiệp vụ CÓ CHỦ ĐÍCH: biết trước mã HTTP + mã lỗi để trả cho client
// (vd 409 hết vé, 422 dùng lại Idempotency-Key). Bộ xử lý lỗi ở index.ts trả
// nguyên message của lỗi này cho client.
//
// Lỗi bất ngờ (DB sập, bug) KHÔNG dùng lớp này -> vẫn thành 500, chi tiết chỉ vào log.
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  // Header gửi kèm (vd Retry-After của 429). Chỉ header do server tự đặt, không bao giờ lấy từ client.
  readonly headers: Readonly<Record<string, string>>;

  constructor(statusCode: number, code: string, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.headers = headers;
  }
}
