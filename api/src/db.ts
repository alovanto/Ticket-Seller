import pg from "pg";
import { config } from "./config.ts";

// ---------------------------------------------------------------------------
// Chuyển kiểu dữ liệu Postgres -> JavaScript
//
// Mặc định thư viện pg trả BIGINT (OID 20) và NUMERIC (OID 1700) về dạng CHUỖI,
// vì số của JavaScript chỉ chính xác tới 2^53 - 1 (Number.MAX_SAFE_INTEGER).
// Với dự án này id và giá (VND, NUMERIC(12,0)) luôn nằm trong giới hạn đó, nên
// đổi sang number cho tiện. Nếu lỡ gặp số vượt giới hạn -> báo lỗi chứ không
// lặng lẽ làm sai số.
// ---------------------------------------------------------------------------
function toSafeNumber(text: string): number {
  const n = Number(text);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`Giá trị ${text} vượt giới hạn số an toàn của JavaScript`);
  }
  return n;
}

pg.types.setTypeParser(pg.types.builtins.INT8, toSafeNumber);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, toSafeNumber);

// ---------------------------------------------------------------------------
// Pool: giữ sẵn một nhóm kết nối, các request mượn rồi trả lại.
// ---------------------------------------------------------------------------
export type DbTimeouts = { lockMs: number; statementMs: number; idleInTransactionMs: number };

// timeouts: chỉ pool của API/worker truyền vào. Pool quản trị (migrate/seed/reset) không giới hạn,
// vì tạo index trên bảng lớn có thể chạy lâu một cách hợp lệ.
export function createPool(connection: pg.PoolConfig, timeouts?: DbTimeouts): pg.Pool {
  const p = new pg.Pool({
    ...connection,
    max: 10, // tối đa 10 kết nối cùng lúc; request thứ 11 phải xếp hàng chờ
    idleTimeoutMillis: 30_000, // kết nối rảnh quá 30s thì đóng bớt
    connectionTimeoutMillis: 5_000, // chờ mượn kết nối quá 5s thì báo lỗi, không treo mãi
    // Gửi kèm lúc mở kết nối -> Postgres tự áp cho MỌI câu lệnh trên kết nối đó,
    // không câu SQL nào "quên" được giới hạn.
    ...(timeouts && {
      lock_timeout: timeouts.lockMs,
      statement_timeout: timeouts.statementMs,
      idle_in_transaction_session_timeout: timeouts.idleInTransactionMs,
    }),
  });

  // Một kết nối đang rảnh trong pool bị lỗi (vd: Postgres khởi động lại).
  // Không bắt sự kiện này thì cả tiến trình Node sẽ bị sập.
  p.on("error", (err) => {
    console.error("Lỗi trên kết nối rảnh trong pool:", err.message);
  });
  return p;
}

// Pool của API và worker — đăng nhập bằng user "app" (quyền tối thiểu), có giới hạn thời gian
export const pool = createPool(config.db, config.dbTimeouts);

// Câu lệnh bị Postgres hủy vì chờ khóa quá lâu (55P03) hoặc chạy quá lâu (57014).
// Đây là "hệ thống đang bận", không phải bug: transaction đã ROLLBACK sạch, thử lại là an toàn.
const DB_BUSY_CODES = new Set(["55P03", "57014"]);
export function isDbBusyError(err: unknown): boolean {
  return typeof err === "object" && err !== null && DB_BUSY_CODES.has((err as { code?: string }).code ?? "");
}

// ---------------------------------------------------------------------------
// Chạy nhiều câu SQL trong MỘT transaction, trên MỘT kết nối.
//
// pool.query() mỗi lần có thể mượn một kết nối KHÁC -> BEGIN ở kết nối này,
// UPDATE ở kết nối kia = không phải transaction. Hàm này giữ một kết nối suốt
// từ BEGIN tới COMMIT. fn ném lỗi -> ROLLBACK toàn bộ -> ném lỗi tiếp ra ngoài.
// ---------------------------------------------------------------------------
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let connectionBroken = false;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      connectionBroken = true; // ROLLBACK cũng lỗi -> kết nối hỏng, không trả về pool
    }
    throw err;
  } finally {
    client.release(connectionBroken);
  }
}

// Gọi lúc khởi động: thử một câu SQL đơn giản để chắc chắn kết nối được.
export async function checkDbConnection(): Promise<void> {
  const { rows } = await pool.query<{ version: string; user: string }>(
    "SELECT version() AS version, current_user AS user",
  );
  const row = rows[0];
  console.log(`Đã kết nối Postgres (user: ${row?.user}):`, row?.version.split(" on ")[0]);
}
