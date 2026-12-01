import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env, mailConfigured, mailFrom } from "@/lib/env";

// Sending email (SPEC §3.1): only sign-in codes, from the firm's Microsoft 365 mailbox over SMTP with STARTTLS.
// Never logs a message's content or the address it went to; errors are logged by code only.

let transport: Transporter | null = null;

function transporter(): Transporter {
  transport ??= nodemailer.createTransport({
    host: env.MAIL_SERVER,
    port: env.MAIL_PORT,
    secure: env.MAIL_PORT === 465,
    requireTLS: !/^(false|0|no)$/i.test(env.MAIL_USE_TLS),
    auth: { user: env.MAIL_USERNAME, pass: env.MAIL_PASSWORD },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  return transport;
}

/** Sends a plain-text email. Throws when mail isn't configured or the server refuses it. */
export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (!mailConfigured) throw new Error("MAIL_NOT_CONFIGURED");
  await transporter().sendMail({ from: { name: "Niveshaay PE Desk", address: mailFrom }, to, subject, text });
}
