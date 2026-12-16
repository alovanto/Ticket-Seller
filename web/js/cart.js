// Giỏ vé trên màn hình: id loại vé -> số lượng. Hàm thuần: không chạm DOM, không gọi mạng.
// Chỉ để người dùng chọn cho tiện: giới hạn, số còn lại và tổng tiền đều do server kiểm tra và tính lại.

/** @typedef {{ id: number, name: string, price: number | null, available_qty: number }} TicketType */
/** @typedef {Map<number, number>} Cart */

export const MAX_PER_ORDER = 10; // bằng MAX_TICKETS_PER_ORDER của API

/** Chọn được nhiều nhất bao nhiêu vé loại này. @param {TicketType} type */
function limitOf(type) {
  return type.price === null ? 0 : Math.max(0, type.available_qty);
}

/** @param {Cart} cart */
export function countOf(cart) {
  return [...cart.values()].reduce((sum, qty) => sum + qty, 0);
}

/** Tạm tính. @param {TicketType[]} types @param {Cart} cart */
export function totalOf(types, cart) {
  return types.reduce((sum, type) => sum + (type.price ?? 0) * (cart.get(type.id) ?? 0), 0);
}

/** @param {TicketType} type @param {Cart} cart */
export function canAdd(type, cart) {
  return (cart.get(type.id) ?? 0) < limitOf(type) && countOf(cart) < MAX_PER_ORDER;
}

/**
 * Số vé vừa được cập nhật: hạ những lựa chọn vượt quá số còn lại, giữ nguyên các loại khác.
 * @param {TicketType[]} types
 * @param {Cart} cart bị sửa tại chỗ
 * @returns {{ name: string, left: number }[]} các loại vừa bị hạ
 */
export function fitToStock(types, cart) {
  const reduced = [];
  for (const type of types) {
    const left = limitOf(type);
    if ((cart.get(type.id) ?? 0) <= left) continue;
    if (left === 0) cart.delete(type.id);
    else cart.set(type.id, left);
    reduced.push({ name: type.name, left });
  }
  // Loại vé đã bị gỡ khỏi sự kiện: không còn hàng nào trên màn hình để bớt, nên phải bỏ ở đây
  const ids = new Set(types.map((type) => type.id));
  for (const id of cart.keys()) if (!ids.has(id)) cart.delete(id);
  return reduced;
}
