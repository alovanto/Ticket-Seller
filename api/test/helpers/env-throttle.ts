// Import NGAY SAU helpers/env.ts trong test chống dò mật khẩu: ngưỡng nhỏ để test chạy nhanh.
// (Import được chạy theo thứ tự -> các giá trị này có trước khi config.ts được đọc.)
process.env.AUTH_THROTTLE_WINDOW_MINUTES = "15";
process.env.AUTH_THROTTLE_DELAY_AFTER = "3";
process.env.AUTH_THROTTLE_LOCK_AFTER = "6";
process.env.AUTH_THROTTLE_IP_MAX_EMAILS = "4";
process.env.AUTH_THROTTLE_REGISTER_MAX_PER_IP = "3";
process.env.AUTH_THROTTLE_ACCOUNT_ALERT_FAILURES = "8";
