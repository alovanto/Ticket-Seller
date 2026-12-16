// Các hàm không cần trình duyệt của web/js: định dạng, router, api. Không cần DB.
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

// import động theo URL: file .js của web/ được kiểm tra kiểu bằng tsconfig.web.json, không phải tsconfig này
const load = (path: string) => import(new URL(`../../web/js/${path}`, import.meta.url).href);
const { formatMoney, formatDateTime, dateParts } = await load("format.js");
const { isSessionLost, loginUrl, matchRoute } = await load("router.js");
const { isInternalUrl } = await load("dom.js");
const { api, ApiError, onSessionLost } = await load("api.js");
const { messageFor } = await load("messages.js");
const { stockOf } = await load("pages/event.js");
const { canAdd, countOf, fitToStock, totalOf } = await load("cart.js");
const { checkInput, placeError, safeNext } = await load("pages/auth.js");
const { pollWhileVisible } = await load("poll.js");

describe("format.js", () => {
  it("tiền VND kiểu Việt Nam", () => {
    assert.equal(formatMoney(1_500_000).replace(/\s/g, " "), "1.500.000 ₫");
    assert.equal(formatMoney(0).replace(/\s/g, " "), "0 ₫");
  });
  it("giờ UTC -> giờ Việt Nam, kể cả khi sang ngày hôm sau", () => {
    assert.equal(formatDateTime("2027-01-08T13:00:00.000Z"), "Thứ Sáu, 08/01/2027 · 20:00");
    assert.equal(formatDateTime("2026-12-31T17:30:00.000Z"), "Thứ Sáu, 01/01/2027 · 00:30");
    assert.equal(dateParts("2027-01-10T02:05:00.000Z").weekday, "Chủ Nhật");
    assert.throws(() => formatDateTime("khong phai ngay"));
  });
  it("thứ viết tắt cho danh sách: đủ 7 ngày, tính theo ngày Việt Nam", () => {
    // 04/01/2027 là thứ Hai. 17:30 UTC = 00:30 hôm sau ở Việt Nam, nên bắt đầu từ ngày 03 giờ UTC
    const week = [3, 4, 5, 6, 7, 8, 9].map((d) => dateParts(`2027-01-0${d}T17:30:00.000Z`).weekdayShort);
    assert.deepEqual(week, ["Th 2", "Th 3", "Th 4", "Th 5", "Th 6", "Th 7", "CN"]);
  });
});

describe("router.js: URL -> màn hình", () => {
  const routes = ["#/", "#/events/:id", "#/login"].map((pattern) => ({ pattern, page: () => pattern }));
  const match = (hash: string) => {
    const m = matchRoute(routes, hash);
    return m && [m.route.pattern, m.params];
  };
  it("khớp đúng màn hình và lấy id", () => {
    for (const home of ["", "#", "#/"]) assert.deepEqual(match(home), ["#/", {}]);
    assert.deepEqual(match("#/events/12"), ["#/events/:id", { id: "12" }]);
    assert.equal(matchRoute(routes, "#/login?next=%23%2Forders")?.query.get("next"), "#/orders");
  });
  for (const bad of ["#/abc", "#/events", "#/events/", "#/events/0", "#/events/abc", "#/events/1/x", "#/events/../orders",
    "#/events/1%2F..", "#/events/99999999999999999999", "#x"]) {
    it(`không có trang: ${bad}`, () => assert.equal(match(bad), null));
  }
});

describe("dom.js: địa chỉ được phép trong link", () => {
  it("chỉ trong trang mình", () => {
    for (const ok of ["#/", "#/events/1", "/", "/api/events"]) assert.equal(isInternalUrl(ok), true, ok);
    for (const bad of ["javascript:alert(1)", " javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "//evil.example",
      "/\\evil.example", "/\t/evil.example", "https://evil.example", "", "#", "evil"]) {
      assert.equal(isInternalUrl(bad), false, bad);
    }
  });
});

describe("api.js: mọi kiểu hỏng thành ApiError", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    onSessionLost(() => {});
  });
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    globalThis.fetch = async () =>
      typeof body === "string"
        ? new Response(body, { status, headers: { "content-type": "text/html", ...headers } })
        : new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  };
  const failure = async (path = "/api/events") => {
    const err = await api.get(path).then(() => assert.fail("phải lỗi"), (e: unknown) => e);
    assert.ok(err instanceof ApiError, String(err));
    return err as { status: number; code: string; requestId: string | null; retryAfter: number | null; message: string };
  };

  it("lỗi của API: giữ code, mã yêu cầu, Retry-After; KHÔNG mang theo câu chữ của server", async () => {
    reply(503, { error: { code: "SERVER_BUSY", message: "bang orders bi khoa", request_id: "r-1" } }, { "retry-after": "2" });
    const e = await failure();
    assert.deepEqual([e.status, e.code, e.requestId, e.retryAfter], [503, "SERVER_BUSY", "r-1", 2]);
    assert.doesNotMatch(e.message, /orders/);
    assert.equal(messageFor(e), "Hệ thống đang bận. Thử lại sau 2 giây.");
  });
  it("API tắt (Nginx trả trang 502 HTML), hoặc mất mạng -> cùng một lỗi", async () => {
    reply(502, "<html>Bad Gateway</html>");
    assert.equal((await failure()).code, "NETWORK_ERROR");
    globalThis.fetch = async () => Promise.reject(new TypeError("Failed to fetch"));
    assert.equal((await failure()).code, "NETWORK_ERROR");
  });
  it("mất phiên thì báo cho ứng dụng; gõ sai mật khẩu thì không", async () => {
    const lost: string[] = [];
    onSessionLost((e: { code: string }) => lost.push(e.code));
    for (const code of ["UNAUTHENTICATED", "SESSION_REVOKED", "INVALID_CREDENTIALS"]) {
      reply(401, { error: { code, message: "", request_id: "r" } });
      await failure();
    }
    assert.deepEqual(lost, ["UNAUTHENTICATED", "SESSION_REVOKED"]);
  });
  it("204 không có body -> null", async () => {
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.equal(await api.post("/api/auth/logout"), null);
  });
  it("gửi kèm Idempotency-Key và body JSON", async () => {
    let sent: RequestInit | undefined;
    globalThis.fetch = async (_url, init) => ((sent = init), new Response("{}", { headers: { "content-type": "application/json" } }));
    await api.post("/api/orders", { body: { a: 1 }, idempotencyKey: "k-12345678" });
    assert.equal((sent?.headers as Record<string, string>)["idempotency-key"], "k-12345678");
    assert.equal(sent?.body, '{"a":1}');
  });
  it("không gọi ra ngoài API của mình", async () => {
    globalThis.fetch = async () => assert.fail("không được gọi mạng");
    for (const bad of ["https://evil.example/api/x", "//evil.example/api/", "/apix", "/api\\..\\x"]) {
      await assert.rejects(api.get(bad), /Đường dẫn API không hợp lệ/);
    }
  });
});

describe("state.js: ai đang đăng nhập", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => void (globalThis.fetch = realFetch));
  // ?n: mỗi test một bản state.js mới tinh (module chỉ chạy một lần, giữ biến user bên trong)
  const guest = () => new Response('{"error":{"code":"UNAUTHENTICATED"}}', { status: 401, headers: { "content-type": "application/json" } });

  it("mất mạng -> chưa biết, lần sau hỏi lại; biết là khách rồi thì không hỏi nữa", async () => {
    const state = await load("state.js?1");
    let calls = 0;
    globalThis.fetch = async () => (calls++, Promise.reject(new TypeError("offline")));
    await state.ensureUser();
    assert.equal(state.getUser(), undefined);
    globalThis.fetch = async () => (calls++, guest());
    await state.ensureUser();
    assert.equal(state.getUser(), null);
    await state.ensureUser();
    assert.equal(calls, 2);
  });

  it("hai nơi cùng hỏi một lúc: một request, cả hai cùng chờ tới khi có câu trả lời", async () => {
    const state = await load("state.js?3");
    let calls = 0;
    globalThis.fetch = async () => (calls++, guest());
    await Promise.all([state.ensureUser(), state.ensureUser().then(() => assert.equal(state.getUser(), null))]);
    assert.equal(calls, 1);
  });

  it("câu trả lời cũ 'là khách' về sau khi đã đăng nhập -> không đá người dùng ra", async () => {
    const state = await load("state.js?2");
    let answer = (_: Response) => {};
    globalThis.fetch = () => new Promise<Response>((resolve) => (answer = resolve));
    const asking = state.ensureUser();
    state.setUser({ id: 1, email: "an@example.com", created_at: "" });
    answer(guest());
    await asking;
    assert.equal(state.getUser()?.email, "an@example.com");
  });
});

describe("trang chi tiết sự kiện: chữ ở cột Còn lại", () => {
  const stock = (price: number | null, available_qty: number) => {
    const s = stockOf({ price, available_qty });
    return [s.state, s.text];
  };
  it("đang bán, sắp hết, hết vé", () => {
    assert.deepEqual(stock(300_000, 10), ["open", "10 vé"]);
    assert.deepEqual(stock(300_000, 9), ["low", "9 vé"]);
    assert.deepEqual(stock(300_000, 0), ["sold-out", "Hết vé"]);
  });
  it("chưa có giá là chưa mở bán dù kho còn vé; giá 0 đồng là vé miễn phí, vẫn bán", () => {
    assert.deepEqual(stock(null, 200), ["closed", "—"]);
    assert.deepEqual(stock(null, 0), ["closed", "—"]);
    assert.deepEqual(stock(0, 50), ["open", "50 vé"]);
  });
});

describe("cart.js: chọn số lượng vé", () => {
  const type = (id: number, price: number | null, available_qty: number) => ({ id, name: `L${id}`, price, available_qty });
  const vip = type(1, 2_000_000, 12);
  const normal = type(2, 500_000, 3);

  it("tạm tính và số vé", () => {
    const cart = new Map([[1, 2], [2, 1]]);
    assert.equal(countOf(cart), 3);
    assert.equal(totalOf([vip, normal], cart), 4_500_000);
    assert.equal(totalOf([vip, normal], new Map()), 0);
  });
  it("không chọn quá số còn lại, không quá 10 vé TỔNG CỘNG mọi loại", () => {
    assert.equal(canAdd(normal, new Map([[2, 2]])), true);
    assert.equal(canAdd(normal, new Map([[2, 3]])), false);
    assert.equal(canAdd(vip, new Map([[1, 7], [2, 2]])), true);
    assert.equal(canAdd(vip, new Map([[1, 8], [2, 2]])), false);
    assert.equal(canAdd(normal, new Map([[1, 10]])), false);
  });
  it("hết vé hoặc chưa mở bán thì không chọn được; vé 0 đồng thì được", () => {
    assert.equal(canAdd(type(3, 300_000, 0), new Map()), false);
    assert.equal(canAdd(type(4, null, 100), new Map()), false);
    assert.equal(canAdd(type(5, 0, 5), new Map()), true);
  });
  it("số vé tụt xuống: chỉ hạ loại bị vượt, giữ nguyên loại khác, báo đúng loại nào", () => {
    const cart = new Map([[1, 4], [2, 3], [3, 1], [9, 2]]);
    const reduced = fitToStock([vip, type(2, 500_000, 2), type(3, 300_000, 0)], cart);
    assert.deepEqual(reduced, [{ name: "L2", left: 2 }, { name: "L3", left: 0 }]);
    assert.deepEqual([...cart], [[1, 4], [2, 2]]); // loại 3 hết vé, loại 9 đã bị gỡ khỏi sự kiện
    assert.deepEqual(fitToStock([vip, type(2, 500_000, 50)], cart), []);
    assert.deepEqual([...cart], [[1, 4], [2, 2]]); // vé nhiều lên thì không tự tăng số đã chọn
  });
});

describe("poll.js: hỏi lại theo chu kỳ", () => {
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const setup = (task: () => Promise<unknown>) => {
    mock.timers.enable({ apis: ["setTimeout"] });
    mock.method(console, "warn", () => {});
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    (globalThis as { document?: unknown }).document = doc;
    const controller = new AbortController();
    pollWhileVisible(task, { delay: () => 1000, signal: controller.signal });
    return {
      leave: () => controller.abort(),
      show: (visible: boolean) => {
        doc.visibilityState = visible ? "visible" : "hidden";
        doc.dispatchEvent(new Event("visibilitychange"));
      },
    };
  };
  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
    delete (globalThis as { document?: unknown }).document;
  });

  it("đều đặn khi tab mở; ẩn thì ngừng; quay lại thì hỏi ngay; rời trang thì thôi hẳn", async () => {
    let calls = 0;
    const page = setup(async () => void calls++);
    assert.equal(calls, 0);
    for (const expected of [1, 2]) {
      mock.timers.tick(1000);
      await settle();
      assert.equal(calls, expected);
    }
    page.show(false);
    mock.timers.tick(60_000);
    await settle();
    assert.equal(calls, 2);
    page.show(true);
    await settle();
    assert.equal(calls, 3);
    page.leave();
    page.show(true);
    mock.timers.tick(60_000);
    await settle();
    assert.equal(calls, 3);
  });
  it("hỏi hỏng thì lần sau vẫn hỏi tiếp", async () => {
    let calls = 0;
    setup(async () => { calls++; throw new Error("mất mạng"); });
    for (const expected of [1, 2, 3]) {
      mock.timers.tick(1000);
      await settle();
      assert.equal(calls, expected);
    }
  });
  it("đang hỏi dở mà quay lại tab nhiều lần: không hỏi chồng lên nhau", async () => {
    let calls = 0;
    let finish = () => {};
    const page = setup(() => (calls++, new Promise<void>((resolve) => (finish = resolve))));
    mock.timers.tick(1000);
    for (let i = 0; i < 5; i++) { page.show(false); page.show(true); }
    await settle();
    assert.equal(calls, 1);
    finish();
    await settle();
    mock.timers.tick(1000);
    assert.equal(calls, 2);
  });
  it("ẩn tab đúng lúc đang hỏi dở: trả lời về rồi cũng không hẹn lần sau", async () => {
    let calls = 0;
    let finish = () => {};
    const page = setup(() => (calls++, new Promise<void>((resolve) => (finish = resolve))));
    mock.timers.tick(1000);
    page.show(false);
    finish();
    await settle();
    mock.timers.tick(60_000);
    assert.equal(calls, 1);
  });
});

describe("messages.js", () => {
  it("mã lạ -> câu chung, kể cả tên thuộc tính có sẵn của object", () => {
    for (const code of ["MA_LA", "constructor", "__proto__", "toString"]) assert.equal(messageFor({ code }), "Có lỗi xảy ra");
    assert.equal(messageFor(null), "Có lỗi xảy ra");
    assert.equal(messageFor({ code: "SOLD_OUT" }, { SOLD_OUT: "Hết vé" }), "Hết vé");
  });
});

describe("auth.js: quay lại trang đang dở (chống open redirect)", () => {
  it("nhận màn hình của chính trang này", () => {
    for (const ok of ["#/", "#/events/3", "#/orders/12", "#/tickets"]) assert.equal(safeNext(ok), ok);
  });
  it("từ chối mọi thứ khác", () => {
    for (const bad of [
      null, "", "#", "/orders", "https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)",
      "#/https://evil.example", "#/events/3?next=x", "#/events/3\n", " #/orders", "#/%2F", "data:text/html,x",
    ]) assert.equal(safeNext(bad), null, String(bad));
  });
});

describe("router.js: chuyển sang Đăng nhập rồi quay lại", () => {
  const roundTrip = (hash: string) => safeNext(matchRoute([{ pattern: "#/login" }], loginUrl(hash))?.query.get("next") ?? null);
  it("quay về đúng màn hình đang xem, bỏ phần sau dấu ?", () => {
    assert.equal(roundTrip("#/account"), "#/account");
    assert.equal(roundTrip("#/orders/12?x=1&next=https://evil.example"), "#/orders/12");
    assert.equal(roundTrip(""), "#/");
  });
  it("chỉ mất phiên mới bị chuyển; lỗi khác vẫn là lỗi", () => {
    assert.equal(isSessionLost(new ApiError(401, "UNAUTHENTICATED")), true);
    assert.equal(isSessionLost(new ApiError(401, "SESSION_REVOKED")), true);
    for (const code of ["INVALID_CREDENTIALS", "NETWORK_ERROR", "SERVER_BUSY"]) assert.equal(isSessionLost(new ApiError(401, code)), false);
    assert.equal(isSessionLost(new Error("bug")), false);
  });
});

describe("auth.js: kiểm tra sớm và chỗ hiện lỗi", () => {
  const good = { email: "an@example.com", password: "mot cau dai de nho" };

  it("ô trống, email thiếu @", () => {
    assert.deepEqual(checkInput(good, true), {});
    assert.deepEqual(Object.keys(checkInput({ email: "  ", password: "" }, false)), ["email", "password"]);
    assert.equal(checkInput({ ...good, email: "an.example.com" }, false).email, "Email chưa đúng định dạng.");
  });
  it("độ dài mật khẩu: chỉ xét khi đăng ký, đếm ký tự giống server", () => {
    const wrong = (password: string) => checkInput({ ...good, password }, true).password !== undefined;
    assert.equal(wrong("a".repeat(11)), true);
    assert.equal(wrong("a".repeat(12)), false);
    assert.equal(wrong("a".repeat(128)), false);
    assert.equal(wrong("a".repeat(129)), true);
    assert.equal(wrong("ệ".normalize("NFD").repeat(11)), true); // 33 mã nhưng chỉ 11 chữ
    assert.equal(wrong("ệ".normalize("NFD").repeat(128)), false);
    // Đăng nhập không báo "quá ngắn": luật có thể đã đổi sau khi tài khoản cũ được tạo
    assert.deepEqual(checkInput({ ...good, password: "ngan" }, false), {});
  });
  it("mỗi mã lỗi hiện đúng chỗ", () => {
    const place = (code: string, registering: boolean) => placeError(new ApiError(400, code), registering).place;
    assert.equal(place("EMAIL_TAKEN", true), "email");
    assert.equal(place("INVALID_EMAIL", true), "email");
    assert.equal(place("PASSWORD_TOO_SHORT", true), "password");
    assert.equal(place("PASSWORD_TOO_LONG", true), "password");
    for (const code of ["INVALID_CREDENTIALS", "TOO_MANY_ATTEMPTS", "NETWORK_ERROR", "SERVER_BUSY"]) {
      assert.equal(place(code, false), "form");
    }
    assert.equal(placeError(new ApiError(401, "INVALID_CREDENTIALS"), false).text, "Sai email hoặc mật khẩu.");
    assert.equal(placeError(new ApiError(400, "VALIDATION_ERROR"), false).text, "Sai email hoặc mật khẩu.");
    assert.equal(placeError(new Error("bug"), false).text, "Có lỗi xảy ra");
  });
});
