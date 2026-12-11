// A local mail catcher for the E2E run (SPEC §3.1): the test server sends sign-in codes here instead of to the firm's
// mailbox, and the tests read them back from MAIL_LOG. Nothing leaves the machine.
import { appendFileSync, writeFileSync } from "node:fs";
import { SMTPServer } from "smtp-server";
import { e2eSlot } from "./slot";

/** 2526, or this folder's E2E_MAIL_PORT (tests/e2e/slot.ts) */
export const MAIL_PORT = e2eSlot().mailPort;
export const MAIL_LOG = "tests/e2e/.mail.jsonl";

export default async function startMailSink() {
  writeFileSync(MAIL_LOG, "");
  const server = new SMTPServer({
    authOptional: true,
    allowInsecureAuth: true,
    disabledCommands: ["STARTTLS"],
    onAuth: (_auth, _session, cb) => cb(null, { user: "e2e" }),
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const to = session.envelope.rcptTo.map((r) => r.address.toLowerCase());
        appendFileSync(MAIL_LOG, JSON.stringify({ to, raw, at: Date.now() }) + "\n");
        cb();
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(MAIL_PORT, "127.0.0.1", resolve));
  return async () => new Promise<void>((resolve) => server.close(() => resolve()));
}
