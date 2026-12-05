// Tiện ích cho test liên quan tới hình dạng response.

// UUID v4 do crypto.randomUUID() sinh ra
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Body lỗi bỏ request_id: dùng khi so sánh 2 body lỗi của 2 request khác nhau
// (request_id luôn khác nhau, còn code + message phải giống hệt).
export function withoutRequestId(body: { error: { code: string; message: string; request_id?: string } }) {
  const { code, message } = body.error;
  return { error: { code, message } };
}
