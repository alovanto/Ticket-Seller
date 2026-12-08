// Vòng lặp của worker nền (phase 4): cứ mỗi intervalMs chạy một "lượt việc".
//
// Tách khỏi src/worker.ts (điểm khởi động) để test được: file này KHÔNG đụng tới
// process, tín hiệu hệ điều hành hay DB — việc cần làm được truyền vào qua runOnce.
// Test truyền một hàm giả, worker thật truyền releaseExpiredHolds.
import { setTimeout as sleep } from "node:timers/promises";

export type WorkerLog = {
  info: (msg: string, data?: Record<string, unknown>) => void;
  error: (msg: string, data?: Record<string, unknown>) => void;
};

export type WorkerOptions = {
  intervalMs: number;
  // Một lượt việc. Trả true = "có thể còn việc" (vd lấy đủ cả lô) -> chạy lượt tiếp NGAY,
  // không chờ. Trả false = đã hết việc -> nghỉ intervalMs.
  runOnce: () => Promise<boolean>;
  log: WorkerLog;
};

export type Worker = {
  // Xin dừng: không bắt đầu lượt mới, chờ lượt đang chạy (nếu có) làm xong rồi mới resolve.
  // Gọi nhiều lần vẫn an toàn, các lần sau nhận cùng một Promise.
  stop: () => Promise<void>;
  // Resolve khi vòng lặp đã thoát hẳn (sau stop()).
  done: Promise<void>;
};

export function startWorker({ intervalMs, runOnce, log }: WorkerOptions): Worker {
  let stopping = false;
  // Dùng để "đánh thức" giấc ngủ giữa hai lượt khi có lệnh dừng,
  // thay vì bắt người dùng đợi hết 5 giây mới tắt được.
  const wakeUp = new AbortController();

  async function loop(): Promise<void> {
    while (!stopping) {
      let moreWork = false;
      try {
        moreWork = await runOnce();
      } catch (err) {
        // Một lượt lỗi (vd DB khởi động lại) KHÔNG được giết cả worker: ghi log, nghỉ, thử lại.
        // Dữ liệu an toàn vì lượt việc chạy trong transaction -> lỗi giữa chừng = ROLLBACK.
        // moreWork vẫn là false -> nghỉ đủ intervalMs rồi mới thử lại, không quay vòng điên cuồng
        // bắn lỗi liên tục vào một DB đang có vấn đề.
        log.error("Lượt việc bị lỗi, sẽ thử lại sau", { error: (err as Error).message });
      }

      if (stopping || moreWork) continue; // đang dừng -> thoát; còn việc -> chạy tiếp ngay

      try {
        await sleep(intervalMs, undefined, { signal: wakeUp.signal });
      } catch {
        // Bị đánh thức bởi stop() (AbortError) -> quay lên đầu vòng, thấy stopping -> thoát
      }
    }
  }

  const done = loop();
  let stopped: Promise<void> | null = null;

  return {
    done,
    stop() {
      if (!stopped) {
        stopping = true;
        wakeUp.abort();
        stopped = done;
      }
      return stopped;
    },
  };
}

// Log dạng JSON một dòng (giống log của Fastify ở API) -> sau này máy gom log đọc được.
export const jsonLog: WorkerLog = {
  info: (msg, data) => console.log(JSON.stringify({ time: new Date().toISOString(), level: "info", msg, ...data })),
  error: (msg, data) =>
    console.error(JSON.stringify({ time: new Date().toISOString(), level: "error", msg, ...data })),
};
