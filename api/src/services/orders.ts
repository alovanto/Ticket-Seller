// Nghiệp vụ đơn hàng: GIỮ CHỖ an toàn khi nhiều người tranh mua cùng lúc.
//
// Tầng này không biết gì về HTTP (không có request/reply). Nó nhận dữ liệu đã
// kiểm tra, áp quy tắc nghiệp vụ, chạy transaction, và ném AppError khi vi phạm.
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { config } from "../config.ts";
import { pool, withTransaction } from "../db.ts";
import { AppError } from "../errors.ts";

export const HOLD_MINUTES = 10; // giữ chỗ 10 phút, quá hạn worker (phase 4) nhả vé
export const MAX_TICKETS_PER_ORDER = 10; // tổng số vé tối đa mỗi đơn (chống gom vé)
export const ORDERS_PAGE_DEFAULT = 20; // "Đơn của tôi": số đơn mỗi lần tải
export const ORDERS_PAGE_MAX = 50; // client xin nhiều hơn -> 400, không cho kéo cả kho đơn một lần

// "Tên" của khóa advisory dùng cho việc giữ chỗ theo user (số tự đặt, chỉ cần không trùng
// với chỗ khác dùng advisory lock dạng 2 số). Migration runner dùng dạng 1 số nên không đụng nhau.
const HOLD_LOCK_NAMESPACE = 1001;

export type OrderItemInput = { ticket_type_id: number; qty: number };

export type OrderView = {
  id: number;
  status: string;
  total: number;
  expires_at: Date;
  created_at: Date;
  event_id: number;
  event_name: string; // tên HIỆN TẠI của sự kiện (không chụp lại như giá): đổi tên thì đơn cũ hiện tên mới
  // Lần thanh toán mới nhất, null = chưa thanh toán lần nào. Client hỏi lại sau 202 nhìn vào đây để phân biệt
  // "đang xác nhận" (processing) với "đã có kết luận thất bại, thử thẻ khác" (failed): cả hai đơn đều vẫn 'held'.
  latest_payment: { status: "processing" | "succeeded" | "failed"; failure_code: string | null } | null;
  items: { ticket_type_id: number; name: string; qty: number; unit_price: number }[];
};

type OrderRow = OrderView & { request_hash: string };

// ---------------------------------------------------------------------------
// Chuẩn hóa danh sách vé: chặn trùng loại, chặn quá 10 vé, SẮP XẾP theo id.
//
// Sắp xếp có 2 tác dụng:
//  1) Mọi đơn khóa các dòng ticket_types theo CÙNG một thứ tự (id tăng dần).
//     Nếu đơn A khóa vé 1 rồi chờ vé 2, còn đơn B khóa vé 2 rồi chờ vé 1
//     -> hai bên chờ nhau mãi (deadlock). Cùng thứ tự thì không thể xảy ra.
//  2) Cùng nội dung thì cùng "vân tay", dù client gửi các dòng theo thứ tự khác.
// ---------------------------------------------------------------------------
function normalizeItems(items: OrderItemInput[]): OrderItemInput[] {
  const seen = new Set<number>();
  let totalQty = 0;
  for (const item of items) {
    if (seen.has(item.ticket_type_id)) {
      throw new AppError(
        400,
        "DUPLICATE_TICKET_TYPE",
        `Loại vé ${item.ticket_type_id} xuất hiện 2 lần, hãy gộp thành một dòng với qty lớn hơn`,
      );
    }
    seen.add(item.ticket_type_id);
    totalQty += item.qty;
  }
  if (totalQty > MAX_TICKETS_PER_ORDER) {
    throw new AppError(
      400,
      "TOO_MANY_TICKETS",
      `Mỗi đơn tối đa ${MAX_TICKETS_PER_ORDER} vé (đơn này có ${totalQty})`,
    );
  }
  return [...items]
    .sort((a, b) => a.ticket_type_id - b.ticket_type_id)
    .map(({ ticket_type_id, qty }) => ({ ticket_type_id, qty }));
}

// "Vân tay" của yêu cầu: sha256 của danh sách vé đã chuẩn hóa
function requestHashOf(items: OrderItemInput[]): string {
  const canonical = JSON.stringify(items.map((i) => [i.ticket_type_id, i.qty]));
  return createHash("sha256").update(canonical).digest("hex");
}

// ---------------------------------------------------------------------------
// Đọc đơn kèm các dòng vé và sự kiện
//
// min(e.id), min(e.name): mọi dòng vé của một đơn cùng MỘT sự kiện (luật MIXED_EVENTS),
// nên min chỉ là cách lấy giá trị duy nhất đó ra khỏi nhóm GROUP BY.
//
// latest_payment đọc trong CÙNG câu lệnh với o.status, không tách thành câu SELECT thứ hai:
// một câu lệnh nhìn DB tại MỘT thời điểm. Tách ra thì kết quả thanh toán có thể được ghi đúng
// giữa hai lần đọc -> client thấy cặp vô lý "đơn held + thanh toán succeeded".
// Lần có id lớn nhất luôn là lần hiện tại: có lần processing/succeeded thì không tạo được lần mới
// (uq_payments_order_active).
// ---------------------------------------------------------------------------
const ORDER_SELECT = `
  SELECT o.id, o.status, o.total, o.expires_at, o.created_at, o.request_hash,
         min(e.id) AS event_id, min(e.name) AS event_name,
         (SELECT json_build_object('status', p.status, 'failure_code', p.failure_code)
            FROM payments p
           WHERE p.order_id = o.id
           ORDER BY p.id DESC
           LIMIT 1) AS latest_payment,
         COALESCE(
           json_agg(json_build_object(
             'ticket_type_id', oi.ticket_type_id,
             'name',           tt.name,
             'qty',            oi.qty,
             'unit_price',     oi.unit_price
           ) ORDER BY oi.ticket_type_id) FILTER (WHERE oi.id IS NOT NULL),
           '[]'::json
         ) AS items
    FROM orders o
    LEFT JOIN order_items  oi ON oi.order_id = o.id
    LEFT JOIN ticket_types tt ON tt.id = oi.ticket_type_id
    LEFT JOIN events       e  ON e.id = tt.event_id`;

function toView({ request_hash: _hidden, ...view }: OrderRow): OrderView {
  return view; // không trả vân tay ra ngoài
}

// Chỉ tìm trong đơn CỦA user này -> không thể xem đơn người khác bằng cách đổi id (IDOR)
export async function getOrderForUser(userId: number, orderId: number): Promise<OrderView | null> {
  const { rows } = await pool.query<OrderRow>(
    `${ORDER_SELECT} WHERE o.user_id = $1 AND o.id = $2 GROUP BY o.id`,
    [userId, orderId],
  );
  return rows[0] ? toView(rows[0]) : null;
}

// ---------------------------------------------------------------------------
// "Đơn của tôi": mới nhất trước, phân trang bằng CON TRỎ (keyset), không dùng OFFSET.
//
// Con trỏ = id đơn cuối client đã thấy -> "cho tôi các đơn CŨ HƠN đơn này". Đơn mới
// chen vào đầu danh sách giữa 2 lần tải không làm xê dịch phần còn lại: không lặp, không sót.
// (OFFSET đếm theo vị trí: có đơn mới là mọi đơn lùi một bậc, trang sau bị lặp.)
//
// Con trỏ do client gửi nên có thể là bất kỳ số nào, kể cả id đơn của người khác. Vô hại:
// nó chỉ là một mốc so sánh, điều kiện user_id = người gọi luôn nằm trong câu truy vấn.
//
// Lấy DƯ một đơn (limit + 1) để biết còn trang sau không mà khỏi phải count(*) cả bảng.
// Chọn id của trang trong câu con TRƯỚC rồi mới JOIN: chỉ gom dòng vé cho đúng số đơn cần trả.
// ---------------------------------------------------------------------------
export async function listOrdersForUser(
  userId: number,
  page: { limit: number; before?: number | undefined },
): Promise<{ orders: OrderView[]; next_cursor: number | null }> {
  const { rows } = await pool.query<OrderRow>(
    `${ORDER_SELECT}
      WHERE o.id IN (
        SELECT id FROM orders
         WHERE user_id = $1 AND ($2::bigint IS NULL OR id < $2)
         ORDER BY id DESC
         LIMIT $3
      )
      GROUP BY o.id
      ORDER BY o.id DESC`,
    [userId, page.before ?? null, page.limit + 1],
  );
  const orders = rows.slice(0, page.limit).map(toView);
  const last = orders.at(-1);
  return { orders, next_cursor: rows.length > page.limit && last ? last.id : null };
}

async function findOrderByKey(userId: number, idempotencyKey: string): Promise<OrderRow | null> {
  const { rows } = await pool.query<OrderRow>(
    `${ORDER_SELECT} WHERE o.user_id = $1 AND o.idempotency_key = $2 GROUP BY o.id`,
    [userId, idempotencyKey],
  );
  return rows[0] ?? null;
}

// Gặp lại mã đã dùng: cùng nội dung -> trả đơn cũ; khác nội dung -> 422
function replay(existing: OrderRow, requestHash: string) {
  if (existing.request_hash !== requestHash) {
    throw new AppError(
      422,
      "IDEMPOTENCY_KEY_REUSED",
      "Idempotency-Key này đã được dùng cho một yêu cầu KHÁC. Mỗi lần mua mới cần một mã mới.",
    );
  }
  return { order: toView(existing), replayed: true };
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; constraint?: unknown };
  return e.code === "23505" && e.constraint === constraint; // 23505 = unique_violation
}

// ---------------------------------------------------------------------------
// GIỮ CHỖ
// ---------------------------------------------------------------------------
export async function createHeldOrder(input: {
  userId: number;
  idempotencyKey: string;
  items: OrderItemInput[];
}): Promise<{ order: OrderView; replayed: boolean }> {
  const items = normalizeItems(input.items);
  const requestHash = requestHashOf(items);

  // ① Đường nhanh: mã này đã tạo đơn rồi (khách bấm lại, mạng gửi lại)
  const existing = await findOrderByKey(input.userId, input.idempotencyKey);
  if (existing) return replay(existing, requestHash);

  try {
    // ② Trừ vé + tạo đơn trong MỘT transaction
    const order = await withTransaction((client) =>
      reserveAndCreate(client, input.userId, input.idempotencyKey, requestHash, items),
    );
    if (order) return { order, replayed: false };
    // Trong lúc chờ khóa, một request CÙNG MÃ đã tạo đơn xong -> trả lại đơn đó
    const winner = await findOrderByKey(input.userId, input.idempotencyKey);
    if (!winner) throw new Error("Không tìm thấy đơn vừa được tạo với Idempotency-Key này");
    return replay(winner, requestHash);
  } catch (err) {
    // ③ LƯỚI AN TOÀN: hai request CÙNG MÃ vẫn lọt qua được tới INSERT (vd ai đó bỏ
    //    khóa theo user ở dưới) -> UNIQUE (user_id, idempotency_key) chặn request sau.
    //    Transaction của nó đã ROLLBACK -> số vé nó vừa trừ cũng được hoàn lại.
    if (isUniqueViolation(err, "uq_orders_user_idempotency")) {
      const winner = await findOrderByKey(input.userId, input.idempotencyKey);
      if (winner) return replay(winner, requestHash);
    }
    throw err;
  }
}

async function reserveAndCreate(
  client: PoolClient,
  userId: number,
  idempotencyKey: string,
  requestHash: string,
  items: OrderItemInput[],
): Promise<OrderView | null> {
  // -------------------------------------------------------------------------
  // GIỚI HẠN SỐ ĐƠN ĐANG GIỮ CHỖ MỖI NGƯỜI (chống bot giữ hết vé rồi bỏ đó)
  //
  // Bẫy "đếm rồi mới tạo": 10 request song song cùng đếm khi chưa ai COMMIT
  // -> tất cả thấy 0 -> tạo 10 đơn. Nên trước khi đếm phải lấy KHÓA THEO USER:
  // các request của CÙNG một user xếp hàng ở đây, request sau chỉ đếm khi
  // request trước đã COMMIT. User khác dùng khóa khác -> vẫn chạy song song.
  //
  // pg_advisory_xact_lock: khóa "ảo" do mình đặt tên, tự nhả khi COMMIT/ROLLBACK.
  // hashint8 biến user_id thành số 32-bit; 2 user hiếm hoi trùng số chỉ phải chờ
  // nhau một chút, không sai kết quả.
  //
  // Thứ tự khóa luôn là: khóa user TRƯỚC, rồi các dòng vé theo id tăng dần
  // -> mọi request cùng một thứ tự -> không có vòng chờ (deadlock).
  // -------------------------------------------------------------------------
  await client.query("SELECT pg_advisory_xact_lock($1, hashint8($2::bigint))", [HOLD_LOCK_NAMESPACE, userId]);

  // Đang giữ khóa: kiểm tra lại mã chống trùng. Request cùng mã đến trước có thể
  // vừa COMMIT trong lúc mình chờ -> báo về để trả đơn đó (200), KHÔNG tính là đơn mới.
  const { rowCount: keyTaken } = await client.query(
    "SELECT 1 FROM orders WHERE user_id = $1 AND idempotency_key = $2",
    [userId, idempotencyKey],
  );
  if (keyTaken) return null;

  const limit = config.orders.maxActiveHoldsPerUser;
  const { rows: holdRows } = await client.query<{ active: number }>(
    `SELECT count(*)::int AS active FROM orders
      WHERE user_id = $1 AND status = 'held' AND expires_at > now()`,
    [userId],
  );
  const active = holdRows[0]?.active ?? 0;
  if (active >= limit) {
    throw new AppError(
      409,
      "TOO_MANY_ACTIVE_HOLDS",
      `Bạn đang giữ chỗ ${active} đơn (tối đa ${limit}). Hãy thanh toán hoặc chờ đơn cũ hết hạn.`,
    );
  }

  const reserved: { ticket_type_id: number; name: string; qty: number; unit_price: number }[] = [];
  const events = new Map<number, string>(); // id -> tên các sự kiện có trong đơn

  for (const item of items) {
    // CHÌA KHÓA chống bán quá vé: trừ vé CHỈ KHI còn đủ, trong cùng một câu lệnh.
    // Hai người cùng trừ một dòng: Postgres khóa dòng, người sau CHỜ người trước
    // xong, rồi kiểm tra lại điều kiện trên số liệu MỚI -> không thể cùng thấy "còn 1".
    // Đồng thời lấy GIÁ từ DB (không bao giờ tin giá client gửi lên).
    // Kiểm tra "sự kiện chưa diễn ra" cũng nằm TRONG câu này (không SELECT riêng trước):
    // kiểm tra và trừ vé là một thao tác duy nhất, không có khe hở thời gian ở giữa.
    const { rows } = await client.query<{ id: number; name: string; price: number; event_id: number; event_name: string }>(
      `UPDATE ticket_types tt
          SET sold_qty = tt.sold_qty + $2
         FROM events e
        WHERE tt.id = $1
          AND e.id = tt.event_id
          AND e.status = 'on_sale'
          AND e.starts_at > now()
          AND tt.price IS NOT NULL
          AND tt.sold_qty + $2 <= tt.total_qty
        RETURNING tt.id, tt.name, tt.price, tt.event_id, e.name AS event_name`,
      [item.ticket_type_id, item.qty],
    );
    const row = rows[0];
    if (!row) throw await explainReserveFailure(client, item); // -> ROLLBACK cả đơn
    reserved.push({ ticket_type_id: row.id, name: row.name, qty: item.qty, unit_price: row.price });
    events.set(row.event_id, row.event_name);
  }

  const [event, ...otherEvents] = events;
  if (!event) throw new Error("Đơn không có dòng vé nào"); // schema minItems đã chặn từ trước
  if (otherEvents.length > 0) {
    throw new AppError(400, "MIXED_EVENTS", "Mỗi đơn chỉ được chứa vé của MỘT sự kiện");
  }

  const total = reserved.reduce((sum, r) => sum + r.unit_price * r.qty, 0);

  const { rows: orderRows } = await client.query<Omit<OrderView, "items" | "event_id" | "event_name" | "latest_payment">>(
    `INSERT INTO orders (user_id, total, idempotency_key, request_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))
     RETURNING id, status, total, expires_at, created_at`,
    [userId, total, idempotencyKey, requestHash, HOLD_MINUTES],
  );
  const order = orderRows[0];
  if (!order) throw new Error("INSERT orders không trả về dòng nào");

  // Ghi tất cả dòng vé trong 1 câu (unnest = biến 3 mảng thành nhiều dòng)
  await client.query(
    `INSERT INTO order_items (order_id, ticket_type_id, qty, unit_price)
     SELECT $1, * FROM unnest($2::bigint[], $3::int[], $4::numeric[])`,
    [order.id, reserved.map((r) => r.ticket_type_id), reserved.map((r) => r.qty), reserved.map((r) => r.unit_price)],
  );

  return {
    ...order,
    event_id: event[0],
    event_name: event[1],
    latest_payment: null, // đơn vừa tạo, chưa thể có lần thanh toán nào
    items: reserved,
  };
}

// UPDATE không trừ được dòng nào -> tìm lý do để báo đúng mã lỗi
async function explainReserveFailure(client: PoolClient, item: OrderItemInput): Promise<AppError> {
  const { rows } = await client.query<{ available: number; status: string; price: number | null; started: boolean }>(
    `SELECT tt.total_qty - tt.sold_qty AS available, e.status, tt.price,
            e.starts_at <= now() AS started
       FROM ticket_types tt
       JOIN events e ON e.id = tt.event_id
      WHERE tt.id = $1`,
    [item.ticket_type_id],
  );
  const row = rows[0];
  // Không có / sự kiện nháp / chưa có giá -> 404, không lộ là nó tồn tại
  if (!row || row.status !== "on_sale" || row.price === null) {
    return new AppError(404, "TICKET_TYPE_NOT_FOUND", `Không có loại vé ${item.ticket_type_id} đang mở bán`);
  }
  // Xét SAU nhánh 404 (sự kiện nháp đã qua vẫn là 404, không lộ là nó tồn tại)
  // và TRƯỚC nhánh hết vé (sự kiện đã diễn ra thì còn vé hay không cũng không mua được)
  if (row.started) {
    return new AppError(409, "EVENT_ALREADY_STARTED", "Sự kiện đã bắt đầu hoặc đã diễn ra, không thể mua vé");
  }
  return new AppError(
    409,
    "SOLD_OUT",
    `Loại vé ${item.ticket_type_id} chỉ còn ${row.available} vé, không đủ ${item.qty}`,
  );
}
