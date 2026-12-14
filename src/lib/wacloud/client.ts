import "server-only";
import { env } from "@/lib/env";

// The WhatsApp Business Platform Cloud API (SPEC §15.25), by fetch, no SDK. Every call goes to WA_API_BASE (the Graph
// API; tests point it at a local mock). Never logs message text, captions, file bytes or the token: errors carry an HTTP
// status and Meta's error code only.

export class WaError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`WhatsApp API ${status} ${code}`);
  }
}

const base = () => env.WA_API_BASE.replace(/\/+$/, "");
const auth = () => ({ Authorization: `Bearer ${env.WA_TOKEN}` });

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${base()}/${path.replace(/^\//, "")}`, { ...init, headers: { ...auth(), ...(init.headers ?? {}) }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: { code?: number | string } } | null;
    throw new WaError(res.status, String(j?.error?.code ?? "http"));
  }
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** A recipient: a phone number (digits) or a group id (from the Groups API). */
export type To = { phone: string } | { group: string };
const recipient = (to: To) => ("group" in to ? { recipient_type: "group", to: to.group } : { recipient_type: "individual", to: to.phone });

async function send(to: To, msg: Record<string, unknown>): Promise<string> {
  const r = await call<{ messages?: { id: string }[] }>(`${env.WA_PHONE_ID}/messages`, json({ messaging_product: "whatsapp", ...recipient(to), ...msg }));
  return r.messages?.[0]?.id ?? "";
}

export const sendText = (to: To, body: string) => send(to, { type: "text", text: { body: body.slice(0, 4096), preview_url: false } });

/** Up to 3 reply buttons (titles cut to WhatsApp's 20 characters). */
export function sendButtons(to: To, body: string, buttons: readonly { id: string; title: string }[]) {
  return send(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: body.slice(0, 1024) },
      action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) },
    },
  });
}

/** A list message: one button opening up to 10 rows (titles cut to 24 characters). Used when there are more than 3 choices. */
export function sendList(to: To, body: string, button: string, rows: readonly { id: string; title: string }[]) {
  return send(to, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: body.slice(0, 1024) },
      action: { button: button.slice(0, 20), sections: [{ title: "Companies", rows: rows.slice(0, 10).map((r) => ({ id: r.id.slice(0, 200), title: r.title.slice(0, 24) })) }] },
    },
  });
}

/** A template message (outside the 24-hour window), with body parameters in order. */
export function sendTemplate(to: To, name: string, params: readonly string[]) {
  return send(to, {
    type: "template",
    template: { name, language: { code: "en" }, components: params.length ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] : [] },
  });
}

/** Uploads a PNG and sends it as an image with a caption. */
export async function sendImage(to: To, png: Buffer, fileName: string, caption: string) {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "image/png");
  form.append("file", new Blob([new Uint8Array(png)], { type: "image/png" }), fileName);
  const up = await call<{ id: string }>(`${env.WA_PHONE_ID}/media`, { method: "POST", body: form });
  return send(to, { type: "image", image: { id: up.id, caption: caption.slice(0, 1024) } });
}

/** Downloads an inbound file at once (its URL expires): the bytes and Meta's mime type. */
export async function downloadMedia(mediaId: string, maxBytes: number): Promise<{ bytes: Buffer; mime: string }> {
  const meta = await call<{ url: string; mime_type?: string; file_size?: number }>(encodeURIComponent(mediaId));
  if ((meta.file_size ?? 0) > maxBytes) throw new WaError(413, "too_large");
  // The media URL is Meta's (or the test mock's); it needs the same token.
  const res = await fetch(meta.url, { headers: auth(), signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new WaError(res.status, "media");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > maxBytes) throw new WaError(413, "too_large");
  return { bytes, mime: meta.mime_type ?? "" };
}

/** Groups API: a new invite-only group, and its invite link. */
export async function createGroup(subject: string): Promise<{ id: string; inviteLink: string | null }> {
  const g = await call<{ id: string }>(`${env.WA_PHONE_ID}/groups`, json({ messaging_product: "whatsapp", subject: subject.slice(0, 100), join_approval_mode: "approval_required" }));
  return { id: g.id, inviteLink: await inviteLink(g.id).catch(() => null) };
}

export async function inviteLink(groupId: string): Promise<string | null> {
  const r = await call<{ invite_link?: string }>(`${encodeURIComponent(groupId)}/invite_link`);
  return r.invite_link ?? null;
}

export async function groupMembers(groupId: string): Promise<number> {
  const r = await call<{ participants?: unknown[]; total_participant_count?: number }>(`${encodeURIComponent(groupId)}?fields=participants,total_participant_count`);
  return r.total_participant_count ?? r.participants?.length ?? 0;
}
