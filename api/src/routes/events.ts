import type { FastifyPluginAsync } from "fastify";
import { pool } from "../db.ts";
import { AppError } from "../errors.ts";
import {
  dateTimeSchema,
  errorResponses,
  idParamsSchema,
  idSchema,
  moneySchema,
} from "../schemas/common.ts";

// Kiểu dữ liệu của từng dòng trả về từ SQL (giúp TypeScript kiểm tra khi dùng)
type EventRow = {
  id: number;
  name: string;
  venue: string;
  starts_at: Date; // pg tự đổi TIMESTAMPTZ -> Date; khi trả JSON sẽ thành chuỗi ISO (giờ UTC)
  status: string;
};

type EventListRow = EventRow & { min_price: number | null };

type TicketTypeRow = {
  id: number;
  name: string;
  price: number | null; // null = ban tổ chức chưa nhập giá
  available_qty: number;
};

// ---------------------------------------------------------------------------
// DTO RA: chỉ các trường khai báo ở đây mới tới được client
// ---------------------------------------------------------------------------
const eventSummarySchema = {
  type: "object",
  required: ["id", "name", "venue", "starts_at", "status"],
  properties: {
    id: idSchema,
    name: { type: "string" },
    venue: { type: "string" },
    starts_at: dateTimeSchema,
    status: { type: "string" },
  },
} as const;

// Một dòng trong DANH SÁCH: thêm "Từ ... đ". Chỉ danh sách có: trang chi tiết đã có giá từng loại vé.
const eventListItemSchema = {
  ...eventSummarySchema,
  required: [...eventSummarySchema.required, "min_price"],
  properties: {
    ...eventSummarySchema.properties,
    min_price: { ...moneySchema, type: ["integer", "null"] }, // null = chưa loại vé nào có giá (khác 0 = miễn phí)
  },
} as const;

const ticketTypeSchema = {
  type: "object",
  required: ["id", "name", "price", "available_qty"],
  properties: {
    id: idSchema,
    name: { type: "string" },
    price: { ...moneySchema, type: ["integer", "null"] }, // null = chưa có giá
    // Chỉ số vé CÒN LẠI. Cố ý không gửi total_qty: API này công khai, lấy tổng trừ còn lại là ai cũng tính
    // được đã bán bao nhiêu vé và doanh thu. Màn hình cũng không cần tới.
    available_qty: { type: "integer" },
  },
} as const;

const eventDetailSchema = {
  ...eventSummarySchema,
  required: [...eventSummarySchema.required, "ticket_types"],
  properties: {
    ...eventSummarySchema.properties,
    ticket_types: { type: "array", items: ticketTypeSchema },
  },
} as const;

export const eventRoutes: FastifyPluginAsync = async (app) => {
  // -------------------------------------------------------------------------
  // GET /api/events — danh sách sự kiện ĐANG MỞ BÁN và CHƯA DIỄN RA, sắp diễn ra trước
  // (xem chi tiết /api/events/:id thì sự kiện đã qua VẪN hiện, chỉ là không mua được)
  //
  // min_price = giá NIÊM YẾT thấp nhất, tính cả loại vé đã hết. Cố ý không nhìn số vé còn lại:
  // nhìn vào thì con số nhảy lên xuống mỗi lần có người giữ chỗ / nhả vé, và không cache được (phase 6).
  // min() tự bỏ qua NULL; cả sự kiện chưa có giá thì ra NULL.
  // Gộp trong một câu SQL: client không phải gọi thêm /api/events/:id cho từng sự kiện (lỗi N+1).
  // -------------------------------------------------------------------------
  app.get("/api/events", {
    schema: {
      response: {
        200: {
          type: "object",
          required: ["events"],
          properties: { events: { type: "array", items: eventListItemSchema } },
        },
        ...errorResponses,
      },
    },
  }, async () => {
    const { rows } = await pool.query<EventListRow>(
      `SELECT e.id, e.name, e.venue, e.starts_at, e.status,
              (SELECT min(tt.price) FROM ticket_types tt WHERE tt.event_id = e.id) AS min_price
         FROM events e
        WHERE e.status = 'on_sale' AND e.starts_at > now()
        ORDER BY e.starts_at, e.id`,
    );
    return { events: rows };
  });

  // -------------------------------------------------------------------------
  // GET /api/events/:id — chi tiết một sự kiện + số vé còn lại của từng loại
  // -------------------------------------------------------------------------
  app.get<{ Params: { id: number } }>(
    "/api/events/:id",
    {
      schema: {
        // VÀO: Fastify kiểm tra :id TRƯỚC khi vào handler; sai thì tự trả 400.
        // idSchema có maximum = MAX_SAFE_INTEGER: số lớn hơn JS không giữ chính xác được
        // và có thể vượt BIGINT của Postgres -> chặn ngay ở cửa, không để chạm DB
        params: idParamsSchema,
        // RA
        response: {
          200: {
            type: "object",
            required: ["event"],
            properties: { event: eventDetailSchema },
          },
          ...errorResponses,
        },
      },
    },
    async (request) => {
      const { id } = request.params;

      // $1 là tham số: giá trị gửi riêng cho Postgres, không ghép vào chuỗi SQL
      // -> chống SQL injection
      const eventResult = await pool.query<EventRow>(
        `SELECT id, name, venue, starts_at, status
           FROM events
          WHERE id = $1 AND status = 'on_sale'`,
        [id],
      );
      const event = eventResult.rows[0];

      // Không có HOẶC đang là nháp -> đều trả 404, không để lộ sự kiện nháp có tồn tại
      if (!event) {
        throw new AppError(404, "EVENT_NOT_FOUND", "Không tìm thấy sự kiện");
      }

      const ticketResult = await pool.query<TicketTypeRow>(
        `SELECT id, name, price,
                total_qty - sold_qty AS available_qty
           FROM ticket_types
          WHERE event_id = $1
          ORDER BY price DESC NULLS LAST, id`,
        [id],
      );

      return { event: { ...event, ticket_types: ticketResult.rows } };
    },
  );
};
