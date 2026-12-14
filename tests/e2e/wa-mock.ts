import { createServer, type IncomingMessage, type Server } from "node:http";

// A local stand-in for the WhatsApp Cloud API (Graph API), for wacloud.spec.ts only. It answers the calls Halo makes
// (messages, media upload and download, groups) and records them so the test can check what would have been sent.
// Nothing here talks to Meta. Made-up ids only.

export interface SentMessage {
  to: string;
  recipientType: string;
  type: string;
  /** text body, interactive body, or image caption */
  body: string;
  /** reply button or list row ids */
  ids: string[];
}

/** The parts of an outgoing Graph message the mock records. */
interface GraphMessage {
  to: string;
  recipient_type: string;
  type: string;
  text?: { body: string };
  image?: { caption?: string };
  template?: { name: string };
  interactive?: { body?: { text: string }; action?: { buttons?: { reply: { id: string } }[]; sections?: { rows: { id: string }[] }[] } };
}

export class WaMock {
  sent: SentMessage[] = [];
  uploads = 0;
  downloads: string[] = [];
  groups = 0;
  private files = new Map<string, Buffer>();
  private server: Server | null = null;

  constructor(
    private port: number,
    private token: string,
    private phoneId: string,
  ) {}

  /** Makes a file downloadable as inbound media `id`. */
  media(id: string, bytes: Buffer) {
    this.files.set(id, bytes);
  }

  texts(to?: string) {
    return this.sent.filter((m) => !to || m.to === to).map((m) => m.body);
  }

  async start() {
    this.server = createServer((req, res) => void this.handle(req, res.writeHead.bind(res), (b) => res.end(b)));
    await new Promise<void>((ok) => this.server?.listen(this.port, "127.0.0.1", ok));
  }

  async stop() {
    await new Promise<void>((ok) => (this.server ? this.server.close(() => ok()) : ok()));
  }

  private async handle(req: IncomingMessage, head: (s: number, h: Record<string, string>) => void, end: (b?: string | Buffer) => void) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const json = (status: number, body: unknown) => {
      head(status, { "content-type": "application/json" });
      end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${this.token}`) return json(401, { error: { code: 190 } });
    const url = new URL(req.url ?? "/", "http://mock");
    const p = url.pathname.replace(/^\/v21\.0/, "");

    if (req.method === "POST" && p === `/${this.phoneId}/messages`) {
      const m = JSON.parse(raw.toString()) as GraphMessage;
      const inter = m.interactive;
      this.sent.push({
        to: m.to,
        recipientType: m.recipient_type,
        type: m.type,
        body: m.text?.body ?? inter?.body?.text ?? m.image?.caption ?? m.template?.name ?? "",
        ids: inter?.action?.buttons?.map((b) => b.reply.id) ?? inter?.action?.sections?.[0]?.rows?.map((r) => r.id) ?? [],
      });
      return json(200, { messaging_product: "whatsapp", messages: [{ id: `wamid.out.${this.sent.length}` }] });
    }
    if (req.method === "POST" && p === `/${this.phoneId}/media`) {
      this.uploads += 1;
      return json(200, { id: `up-${this.uploads}` });
    }
    if (req.method === "POST" && p === `/${this.phoneId}/groups`) {
      this.groups += 1;
      return json(200, { id: `grp-${this.groups}` });
    }
    const inv = /^\/(grp-\d+)\/invite_link$/.exec(p);
    if (req.method === "GET" && inv) return json(200, { invite_link: `https://chat.example.invalid/${inv[1]}` });
    if (req.method === "GET" && /^\/grp-\d+$/.test(p)) return json(200, { total_participant_count: 1 });
    const file = /^\/file\/(.+)$/.exec(p);
    if (req.method === "GET" && file?.[1]) {
      const b = this.files.get(decodeURIComponent(file[1]));
      if (!b) return json(404, { error: { code: 100 } });
      this.downloads.push(file[1]);
      head(200, { "content-type": "application/octet-stream" });
      return end(b);
    }
    const media = /^\/([^/]+)$/.exec(p);
    if (req.method === "GET" && media?.[1] && this.files.has(decodeURIComponent(media[1]))) {
      const id = decodeURIComponent(media[1]);
      return json(200, { url: `http://127.0.0.1:${this.port}/v21.0/file/${encodeURIComponent(id)}`, mime_type: "application/pdf", file_size: this.files.get(id)?.length ?? 0 });
    }
    return json(404, { error: { code: 100 } });
  }
}
