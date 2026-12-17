// Mọi lệnh của lab phải đi qua đây: lab xóa và sửa dữ liệu, không bao giờ được chạm vào DB khác.
import { config } from "../../src/config.ts";

export const LAB_DB = "ticket_seller_lab";

export function assertLabOnly(): void {
  if (process.env.NODE_ENV === "production") throw new Error("Lab không được chạy trên production.");
  if (config.db.database !== LAB_DB) {
    throw new Error(`Lab chỉ chạy trên database "${LAB_DB}", đang là "${config.db.database}". Hãy dùng các lệnh npm run lab:...`);
  }
}
