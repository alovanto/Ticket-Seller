// Mã lỗi -> câu hiển thị. FE tự viết câu theo error.code, không in câu của server
// (câu của server viết cho lập trình viên, có thể chứa id nội bộ: "Loại vé 3 chỉ còn 2 vé").
// Lỗi riêng của từng màn hình nằm ở màn hình đó; đây chỉ là lỗi chung.

/** @type {Record<string, string>} */
const COMMON = {
  NETWORK_ERROR: "Không kết nối được máy chủ",
  UNAUTHENTICATED: "Bạn cần đăng nhập để xem trang này",
  SESSION_REVOKED: "Bạn đã bị đăng xuất do thay đổi bảo mật trên tài khoản.",
};

/**
 * @param {unknown} error
 * @param {Record<string, string>} [specific] bảng câu riêng của màn hình, ưu tiên hơn bảng chung
 */
export function messageFor(error, specific = {}) {
  const e = /** @type {{ code?: unknown, retryAfter?: unknown }} */ (error ?? {});
  const code = typeof e.code === "string" ? e.code : "";
  const wait = typeof e.retryAfter === "number" ? `sau ${e.retryAfter} giây` : "sau giây lát";
  if (Object.hasOwn(specific, code)) return specific[code] ?? "";
  if (code === "TOO_MANY_ATTEMPTS") return `Bạn đã thử quá nhiều lần. Thử lại ${wait}.`;
  if (code === "SERVER_BUSY") return `Hệ thống đang bận. Thử lại ${wait}.`;
  return Object.hasOwn(COMMON, code) ? (COMMON[code] ?? "") : "Có lỗi xảy ra";
}
