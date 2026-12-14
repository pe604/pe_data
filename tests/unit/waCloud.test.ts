import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buttonOf, closesPeriod, closingMonth, commandOf, companyFrom, isMisFileName, monthFrom, monthWords, parseInbound, say } from "@/lib/domain/waCloud";

// SPEC §15.25: the WhatsApp Cloud API's pure parts, the webhook checks and the HTTP client (fetch stubbed; no real
// WhatsApp call). Made-up companies and numbers only.

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { WA_TOKEN: "test-token", WA_PHONE_ID: "1000", WA_APP_SECRET: "test-secret", WA_VERIFY_TOKEN: "verify-me", WA_API_BASE: "http://graph.test/v21.0" },
}));

const hook = (messages: unknown[]) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { messaging_product: "whatsapp", messages } }] }] });
const msg = (extra: Record<string, unknown>) => ({ id: "wamid.1", from: "919800000001", timestamp: "1700000000", ...extra });

describe("parseInbound", () => {
  it("reads a document with its file name and caption", () => {
    const [m] = parseInbound(hook([msg({ type: "document", document: { id: "media-1", filename: "Rewards app MIS Sep.xlsx", caption: "rewards app sep" } })]));
    expect(m).toEqual({ waId: "wamid.1", from: "919800000001", kind: "document", mediaId: "media-1", fileName: "Rewards app MIS Sep.xlsx", caption: "rewards app sep", text: null });
  });

  it("keeps images, voice notes and text apart, and never keeps an image's media id", () => {
    const out = parseInbound(hook([msg({ id: "a", type: "image", image: { id: "img" } }), msg({ id: "b", type: "voice", voice: { id: "v" } }), msg({ id: "c", type: "text", text: { body: "status" } })]));
    expect(out.map((m) => [m.kind, m.mediaId, m.text])).toEqual([
      ["image", null, null],
      ["audio", null, null],
      ["text", null, "status"],
    ]);
  });

  it("reads reply buttons, list replies and template quick replies as button ids", () => {
    const out = parseInbound(
      hook([
        msg({ id: "a", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "rv:approve:r1", title: "Approve and send" } } }),
        msg({ id: "b", type: "interactive", interactive: { type: "list_reply", list_reply: { id: "co:c1:m1", title: "Company X" } } }),
        msg({ id: "c", type: "button", button: { payload: "rv:hold:r1", text: "Hold" } }),
      ]),
    );
    expect(out.map((m) => [m.kind, m.text])).toEqual([
      ["button", "rv:approve:r1"],
      ["button", "co:c1:m1"],
      ["button", "rv:hold:r1"],
    ]);
  });

  it("drops status updates, other objects and malformed messages", () => {
    expect(parseInbound({ object: "page", entry: [] })).toEqual([]);
    expect(parseInbound({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { statuses: [{ id: "x" }] } }] }] })).toEqual([]);
    expect(parseInbound(hook([{ id: "x", from: "not-a-number", type: "text", text: { body: "hi" } }]))).toEqual([]);
    expect(parseInbound("nonsense")).toEqual([]);
    expect(parseInbound(null)).toEqual([]);
  });
});

describe("file names and months", () => {
  it("takes PDF and Excel files as an MIS, nothing else", () => {
    for (const n of ["a.pdf", "a.XLSX", "a.xls", "a.csv", "a.xlsm"]) expect(isMisFileName(n)).toBe(true);
    for (const n of ["a.docx", "a.png", "a", "a.pdf.exe"]) expect(isMisFileName(n)).toBe(false);
  });

  it("finds the month in words, numbers and file names", () => {
    const today = "2026-12-14";
    expect(monthFrom("Company X Sep", today)).toBe("2026-09");
    expect(monthFrom("september 2025", today)).toBe("2025-09");
    expect(monthFrom("MIS_Nov_26.xlsx", today)).toBe("2026-11");
    expect(monthFrom("2026-06 MIS", today)).toBe("2026-06");
    expect(monthFrom("MIS 03-2026", today)).toBe("2026-03");
    expect(monthFrom("no month here", today)).toBeNull();
    expect(monthFrom(null, today)).toBeNull();
  });

  it("puts a month with no year in the past, never the future", () => {
    expect(monthFrom("Dec", "2026-12-14")).toBe("2026-12");
    expect(monthFrom("Jan", "2026-12-14")).toBe("2026-01");
    expect(monthFrom("Dec", "2027-01-05")).toBe("2026-12");
  });

  it("knows which months close a period", () => {
    expect(closesPeriod("2026-09", false)).toEqual({ closes: true, period: "FY27-Q2" });
    expect(closesPeriod("2026-08", false)).toEqual({ closes: false, period: "FY27-Q2" });
    expect(closesPeriod("2026-12", false).closes).toBe(true);
    expect(closesPeriod("2026-12", true).closes).toBe(false);
    expect(closesPeriod("2027-03", true)).toEqual({ closes: true, period: "FY27-Q4" });
    expect(closingMonth("FY27-Q2")).toBe("2026-09");
    expect(monthWords("2026-09")).toBe("Sep 2026");
  });
});

describe("companyFrom", () => {
  const cos = [
    { id: "c1", name: "Rewards App Pvt Ltd", aliases: [] },
    { id: "c2", name: "Threadworks", aliases: [] },
    { id: "c3", name: "Boltline Co", aliases: ["boltline"] },
    { id: "c4", name: "Threadline Labs", aliases: [] },
  ];

  it("is sure when one name is in the caption or file name", () => {
    expect(companyFrom("rewards app sep", cos)).toEqual({ sure: "c1", candidates: [] });
    expect(companyFrom("Threadworks_MIS_Sep26.xlsx", cos).sure).toBe("c2");
    expect(companyFrom("boltline sep", cos).sure).toBe("c3");
  });

  it("offers close spellings as choices, never guesses", () => {
    // A plural or spacing difference is the same name; a misspelling is only offered.
    expect(companyFrom("threadwork sep", cos).sure).toBe("c2");
    const r = companyFrom("thredworks sep", cos);
    expect(r.sure).toBeNull();
    expect(r.candidates[0]).toBe("c2");
    expect(r.candidates.length).toBeLessThanOrEqual(3);
    expect(companyFrom("quarterly numbers", cos)).toEqual({ sure: null, candidates: [] });
    expect(companyFrom("", cos)).toEqual({ sure: null, candidates: [] });
  });
});

describe("commands and buttons", () => {
  it("reads the four commands, nothing else", () => {
    expect(commandOf(" Status ")).toEqual({ kind: "status" });
    expect(commandOf("UNDO")).toEqual({ kind: "undo" });
    expect(commandOf("hi")).toEqual({ kind: "help" });
    expect(commandOf("resend Company X")).toEqual({ kind: "resend", company: "company x" });
    expect(commandOf("please send everything")).toBeNull();
  });

  it("reads button ids and refuses anything else", () => {
    expect(buttonOf("co:c1:m1")).toEqual({ kind: "company", companyId: "c1", messageId: "m1" });
    expect(buttonOf("co-other:m1")).toEqual({ kind: "other", messageId: "m1" });
    expect(buttonOf("rv:approve:r1")).toEqual({ kind: "review", action: "approve", reviewId: "r1" });
    expect(buttonOf("rv:delete:r1")).toBeNull();
    expect(buttonOf("co:c1:m1;drop")).toBeNull();
  });
});

describe("replies", () => {
  it("are sentence case with no em dashes and no figures", () => {
    const texts = [
      say.notAFile,
      say.wrongType,
      say.help,
      say.whichCompany,
      say.otherCompany,
      say.ack("Company X", "2026-09", true),
      say.ackNoMonth("Company X", false),
      say.duplicate("3 Oct"),
      say.undone,
      say.undoLate,
      say.undoNone,
      say.readSummary("2026-08", 12, 1, "FY27-Q2"),
      say.readFailed("the file is password-protected.", "https://desk.test"),
      say.flags(["Revenue", "EBITDA"]),
      say.review("Company X", "FY27-Q2", true),
      say.autoNotice("Company X", "FY27-Q2", 2),
      say.groupCaption("Company X", "FY27-Q2", "2026-09", "A Person", false),
      say.sent,
      say.held,
      say.status([]),
      say.noResult("company x"),
    ];
    for (const t of texts) {
      expect(t).not.toMatch(/—/);
      expect(t[0]).toMatch(/[A-Z"0-9]/);
      expect(t).not.toMatch(/₹/);
    }
    expect(say.ack("Company X", "2026-09", true)).toBe("Got it: Company X · MIS · Sep 2026 · reading now.");
    expect(say.groupCaption("Company X", "FY27-Q2", "2026-09", "A Person", false)).toBe("Company X · Q2 FY27 result · from the Sep 2026 MIS · approved by A Person");
    expect(say.readSummary("2026-08", 12, 1, "FY27-Q2")).toBe("Aug 2026 read: 12 lines, 1 data flag. The Q2 result will be made when Sep 2026 comes in.");
  });
});

describe("webhook checks", async () => {
  const { signedByMeta, handshake } = await import("@/lib/wacloud/verify");
  const body = Buffer.from(JSON.stringify(hook([])));
  const sig = "sha256=" + createHmac("sha256", "test-secret").update(body).digest("hex");

  it("accepts only a body signed with the app secret", () => {
    expect(signedByMeta(body, sig)).toBe(true);
    expect(signedByMeta(Buffer.from(body.toString() + " "), sig)).toBe(false);
    expect(signedByMeta(body, sig.replace("sha256=", "sha1="))).toBe(false);
    expect(signedByMeta(body, null)).toBe(false);
    expect(signedByMeta(body, "sha256=" + "0".repeat(64))).toBe(false);
    expect(signedByMeta(body, sig, "")).toBe(false);
  });

  it("echoes the challenge only for our verify token", () => {
    const p = (t: string, mode = "subscribe") => new URLSearchParams({ "hub.mode": mode, "hub.verify_token": t, "hub.challenge": "12345" });
    expect(handshake(p("verify-me"))).toBe("12345");
    expect(handshake(p("wrong"))).toBeNull();
    expect(handshake(p("verify-me", "unsubscribe"))).toBeNull();
    expect(handshake(p("verify-me"), "")).toBeNull();
  });
});

describe("client (fetch stubbed)", async () => {
  const client = await import("@/lib/wacloud/client");
  afterEach(() => vi.unstubAllGlobals());

  const stub = (handler: (url: string, init: RequestInit) => Response) => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return handler(url, init);
    });
    return calls;
  };
  const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });

  it("sends text to a person and to a group with the bearer token", async () => {
    const calls = stub(() => ok({ messages: [{ id: "out-1" }] }));
    expect(await client.sendText({ phone: "919800000001" }, "Hello")).toBe("out-1");
    await client.sendText({ group: "group-1" }, "Hi all");
    expect(calls[0]?.url).toBe("http://graph.test/v21.0/1000/messages");
    expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({ messaging_product: "whatsapp", recipient_type: "individual", to: "919800000001", type: "text" });
    expect(JSON.parse(String(calls[1]?.init.body))).toMatchObject({ recipient_type: "group", to: "group-1" });
  });

  it("keeps to WhatsApp's limits: 3 buttons of 20 characters, 10 list rows of 24", async () => {
    const calls = stub(() => ok({ messages: [{ id: "x" }] }));
    await client.sendButtons({ phone: "1" }, "Pick", [1, 2, 3, 4].map((i) => ({ id: `b${i}`, title: "A very long button title here" })));
    const b = JSON.parse(String(calls[0]?.init.body)).interactive.action.buttons;
    expect(b).toHaveLength(3);
    expect(b[0].reply.title.length).toBeLessThanOrEqual(20);
    await client.sendList({ phone: "1" }, "Pick", "Choose company", Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, title: "A company with a long legal name" })));
    const rows = JSON.parse(String(calls[1]?.init.body)).interactive.action.sections[0].rows;
    expect(rows).toHaveLength(10);
    expect(rows[0].title.length).toBeLessThanOrEqual(24);
  });

  it("uploads an image before sending it", async () => {
    const calls = stub((url) => (url.endsWith("/media") ? ok({ id: "m-1" }) : ok({ messages: [{ id: "x" }] })));
    await client.sendImage({ phone: "1" }, Buffer.from([137, 80, 78, 71]), "result.png", "Caption");
    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["media", "messages"]);
    expect(JSON.parse(String(calls[1]?.init.body)).image).toEqual({ id: "m-1", caption: "Caption" });
  });

  it("downloads media within the size limit, and refuses a bigger file", async () => {
    stub((url) => (url.includes("/media-1") ? ok({ url: "http://graph.test/file/abc", mime_type: "application/pdf", file_size: 4 }) : new Response(Buffer.from("%PDF"))));
    const r = await client.downloadMedia("media-1", 100);
    expect(r.bytes.toString()).toBe("%PDF");
    stub(() => ok({ url: "http://graph.test/file/abc", file_size: 500 }));
    await expect(client.downloadMedia("media-1", 100)).rejects.toMatchObject({ status: 413 });
  });

  it("turns an API error into a status and Meta's code only", async () => {
    stub(() => new Response(JSON.stringify({ error: { code: 131047, message: "Re-engagement message with private text" } }), { status: 400 }));
    const e = await client.sendText({ phone: "1" }, "x").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(client.WaError);
    expect((e as Error).message).toBe("WhatsApp API 400 131047");
  });
});
