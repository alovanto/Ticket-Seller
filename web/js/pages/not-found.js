import { notFoundView } from "../components/status.js";

export function notFoundPage() {
  return notFoundView("Không tìm thấy trang này", "Địa chỉ có thể đã sai, hoặc màn hình này chưa được làm xong.");
}
