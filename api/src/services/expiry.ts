// Nhả vé của các đơn giữ chỗ đã quá hạn (phase 4). Worker nền gọi hàm này định kỳ.
//
// Đơn 'held' quá expires_at -> 'expired', và trả số vé của nó về ticket_types.sold_qty
// để người khác mua được. Mỗi lần gọi xử lý TỐI ĐA batchSize đơn trong MỘT transaction:
// transaction ngắn, khóa ít dòng; còn nhiều thì worker gọi tiếp.
//
// Chạy được nhiều worker cùng lúc (scale ngang, hoặc lúc deploy bản mới chồng lên bản cũ):
// FOR UPDATE SKIP LOCKED -> mỗi worker lấy một nhóm đơn KHÁC nhau, không ai chờ ai.
import type { PoolClient } from "pg";
import { withTransaction } from "../db.ts";

export type ReleaseResult = {
  expiredOrderIds: number[];
  // Số vé trả về theo từng loại, để ghi log cho người vận hành
  released: { ticket_type_id: number; qty: number }[];
};

export async function releaseExpiredHolds(batchSize: number): Promise<ReleaseResult> {
  return withTransaction((client) => releaseBatch(client, batchSize));
}

async function releaseBatch(client: PoolClient, batchSize: number): Promise<ReleaseResult> {
  // ① Chọn và KHÓA một nhóm đơn quá hạn.
  //  - Giờ lấy từ DB (now()), không lấy từ máy chạy worker: mọi tiến trình dùng CHUNG một đồng hồ,
  //    khớp với luồng thanh toán (cũng so expires_at <= now() trong DB).
  //  - Bỏ qua đơn đang có payment 'processing': khách đã bắt đầu trả TRƯỚC hạn thì phải được hoàn tất
  //    (tiền có thể đã bị trừ). Lọc ngay ở đây để những đơn kẹt đó không chiếm hết LIMIT mỗi lượt,
  //    làm worker "đói" và không bao giờ tới được các đơn khác.
  //  - SKIP LOCKED: dòng đang bị khóa (worker khác, hoặc luồng thanh toán đang xét) -> bỏ qua,
  //    lượt sau tính tiếp. ORDER BY id: lấy đơn cũ trước, và khóa theo thứ tự cố định.
  //  - Khóa ở bước này là để ĐÚNG, không chỉ để nhanh. Thiếu nó, câu UPDATE ở ② có thể chụp snapshot,
  //    rồi đứng chờ đúng lúc luồng thanh toán khóa đơn + tạo payment + COMMIT. Thanh toán chỉ KHÓA dòng
  //    đơn chứ không SỬA nó, nên Postgres không đánh giá lại điều kiện, và ② vẫn dùng snapshot cũ
  //    (chưa thấy payment) -> nhả vé của đơn đang được trả tiền. Có khóa từ ① thì khe hở này không có.
  //    Test không dựng được khe thời gian này (bỏ khóa, test vẫn xanh) -> giữ bằng comment và kỷ luật.
  //  - Dùng được index một phần idx_orders_held_expires (WHERE status = 'held').
  const { rows: candidates } = await client.query<{ id: number }>(
    `SELECT o.id
       FROM orders o
      WHERE o.status = 'held'
        AND o.expires_at <= now()
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'processing')
      ORDER BY o.id
      LIMIT $1
        FOR UPDATE OF o SKIP LOCKED`,
    [batchSize],
  );
  if (candidates.length === 0) return { expiredOrderIds: [], released: [] };

  // ② Đổi trạng thái, KIỂM TRA LẠI điều kiện bằng một câu lệnh MỚI (snapshot mới).
  //  Câu ① đọc payments theo snapshot lúc nó BẮT ĐẦU. Luồng thanh toán có thể đã khóa đơn,
  //  tạo payment 'processing' và COMMIT trong lúc câu ① đang quét tới dòng đó. Khi đó dòng đơn
  //  không còn bị khóa nên câu ① vẫn lấy được, mà không thấy payment mới. Câu này thấy.
  //  Sau khi mình đã giữ khóa đơn, luồng thanh toán không tạo thêm payment được nữa (nó cần khóa đơn).
  const { rows: expired } = await client.query<{ id: number }>(
    `UPDATE orders o
        SET status = 'expired'
      WHERE o.id = ANY($1::bigint[])
        AND o.status = 'held'
        AND o.expires_at <= now()
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'processing')
      RETURNING o.id`,
    [candidates.map((c) => c.id)],
  );
  if (expired.length === 0) return { expiredOrderIds: [], released: [] };
  // Chỉ trả vé cho những đơn THẬT SỰ vừa đổi trạng thái (RETURNING), không phải mọi ứng viên.
  const expiredIds = expired.map((r) => r.id).sort((a, b) => a - b);

  // ③ Trả vé về kho: gom theo loại vé, cập nhật theo id TĂNG DẦN.
  //  Thứ tự khóa toàn hệ thống: user -> orders -> ticket_types (id tăng dần). Luồng giữ chỗ cũng khóa
  //  ticket_types tăng dần -> hai luồng không thể khóa chéo nhau thành vòng chờ (deadlock).
  //  CHECK sold_qty >= 0 ở DB là lưới an toàn: lỡ trả 2 lần thì transaction lỗi, không âm số vé.
  const { rows: totals } = await client.query<{ ticket_type_id: number; qty: number }>(
    `SELECT ticket_type_id, SUM(qty)::int AS qty
       FROM order_items
      WHERE order_id = ANY($1::bigint[])
      GROUP BY ticket_type_id
      ORDER BY ticket_type_id`,
    [expiredIds],
  );
  for (const t of totals) {
    await client.query("UPDATE ticket_types SET sold_qty = sold_qty - $2 WHERE id = $1", [
      t.ticket_type_id,
      t.qty,
    ]);
  }

  return { expiredOrderIds: expiredIds, released: totals };
}
