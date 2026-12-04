import "server-only";
import { aiConfigured, aiModel, env } from "@/lib/env";
import { rejectsTemperature } from "@/lib/domain/aiModels";

/** Deck content ready for the model. `text` is the deck's own text (PDF text layer or slide text). */
export type DeckInput =
  | { kind: "pdf"; data: Buffer; fileName: string; text: string }
  | { kind: "text"; text: string; fileName: string };

/** An image to read (a past result, SPEC §15.11); it has no text layer. */
export type ImageInput = { kind: "image"; data: Buffer; mime: string; fileName: string };

export interface GenerateRequest {
  system: string;
  prompt: string;
  /** The deck to read; omitted for text-only requests (e.g. the news filter, SPEC §15.10). */
  deck?: DeckInput | ImageInput;
  jsonSchema: unknown;
  signal?: AbortSignal;
  /** Overrides OPENROUTER_MODEL for this request (e.g. a cheaper model for a yes/no check). */
  model?: string;
  /** Room for the answer; without it some providers cut long JSON answers off. */
  maxTokens?: number;
  /** Defaults to 0.2. Claude Opus 5 and Sonnet 5 models on OpenRouter reject the setting, so it is left out for them. */
  temperature?: number;
  /** False: only the asked-for model; a 404 fails the request instead of moving to FALLBACK_MODELS (the read, SPEC §17.14). */
  fallback?: boolean;
  /**
   * "object": plain JSON mode, no schema sent (the schema goes in the instructions; the caller checks the answer). For
   * models that refuse a large schema: Claude Sonnet 5.5 answers "The compiled grammar is too large" to the read's.
   */
  jsonMode?: "schema" | "object";
}

export { rejectsTemperature };

/** Swappable model backend (SPEC §2). Returns the raw JSON text. */
export interface AiProvider {
  generateJson(req: GenerateRequest): Promise<string>;
}

export class AiError extends Error {
  constructor(
    public code: "not_configured" | "empty" | "blocked" | "cancelled" | "no_credits" | "failed",
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

/**
 * Models that read PDFs natively and keep figures straight, tried in turn when the asked-for one is no longer served.
 * The asked-for model is left out of its own list.
 */
export const FALLBACK_MODELS = ["google/gemini-3.1-pro-preview", "anthropic/claude-opus-5.5", "google/gemini-3.5-flash"];
export const fallbacksFor = (model: string) => FALLBACK_MODELS.filter((m) => m !== model);

/** Running totals of AI use in this process (counts and cost only, never content), for logs and checks. */
export const aiUsage = { calls: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 };

type ContentPart =
  | { type: "text"; text: string }
  | { type: "file"; file: { filename: string; file_data: string } }
  | { type: "image_url"; image_url: { url: string } };

/** OpenRouter chat completions (SPEC §2, §9, §13). Never logs deck content. */
class OpenRouterProvider implements AiProvider {
  async generateJson({ system, prompt, deck, jsonSchema, signal, model, maxTokens, temperature = 0.2, fallback = true, jsonMode = "schema" }: GenerateRequest): Promise<string> {
    const useModel = model ?? aiModel;
    const content: ContentPart[] = [];
    if (deck?.kind === "pdf") {
      content.push({
        type: "file",
        file: { filename: deck.fileName.replace(/\.pptx$/i, ".pdf"), file_data: "data:application/pdf;base64," + deck.data.toString("base64") },
      });
    }
    if (deck?.kind === "image") content.push({ type: "image_url", image_url: { url: `data:${deck.mime};base64,${deck.data.toString("base64")}` } });
    content.push({ type: "text", text: prompt }); // includes the deck's text layer (see prompt.ts)

    type Body = {
      choices?: { message?: { content?: string | null }; finish_reason?: string; native_finish_reason?: string }[];
      error?: { code?: number; metadata?: { scope?: string } };
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
    } | null;
    const call = async (m: string): Promise<{ res: Response; body: Body }> => {
      let res: Response;
      try {
        res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          signal,
          headers: {
            Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
            "Content-Type": "application/json",
            "X-Title": "Niveshaay PE Desk",
          },
          body: JSON.stringify({
            model: m,
            ...(rejectsTemperature(m) ? {} : { temperature }),
            ...(maxTokens ? { max_tokens: maxTokens } : {}),
            messages: [
              { role: "system", content: system },
              { role: "user", content },
            ],
            response_format: jsonMode === "object" ? { type: "json_object" } : { type: "json_schema", json_schema: { name: "deck_summary", strict: true, schema: jsonSchema } },
            // NDA decks: only providers that don't store or train on prompts, and that support the schema.
            provider: { data_collection: "deny", require_parameters: true },
            // Token counts and cost in the answer, for aiUsage (numbers only).
            usage: { include: true },
            ...(deck?.kind === "pdf" ? { plugins: [{ id: "file-parser", pdf: { engine: "native" } }] } : {}),
          }),
        });
      } catch (e) {
        if (signal?.aborted) throw new AiError("cancelled", "Cancelled");
        throw e;
      }
      return { res, body: (await res.json().catch(() => null)) as Body };
    };

    // A model OpenRouter no longer serves (404: retired, or no private provider left for it) moves on to the next one
    // (2026-12-02: google/gemini-2.5-pro was retired and every summary failed). Model names only in the log.
    let { res, body } = await call(useModel);
    for (const next of fallback ? fallbacksFor(useModel) : []) {
      if (res.status !== 404) break;
      console.warn("[ai] model unavailable, trying another", useModel, "->", next);
      ({ res, body } = await call(next));
    }
    if (body?.usage) {
      aiUsage.calls++;
      aiUsage.tokensIn += body.usage.prompt_tokens ?? 0;
      aiUsage.tokensOut += body.usage.completion_tokens ?? 0;
      aiUsage.costUsd += body.usage.cost ?? 0;
    }
    if (res.status === 402) throw new AiError("no_credits", "The AI account is out of credits. Top up OpenRouter and generate again.", 402);
    // The key's own monthly spending limit (set in OpenRouter) is reached: 403 with scope "key_limit".
    if (res.status === 403 && body?.error?.metadata?.scope === "key_limit") {
      throw new AiError("no_credits", "The AI key has reached its monthly spending limit. Raise the limit in OpenRouter (Settings, Keys) and try again.", 403);
    }
    if (!res.ok || body?.error) {
      throw new AiError("failed", "The summary could not be written. Try generating it again.", body?.error?.code ?? res.status);
    }
    const text = body?.choices?.[0]?.message?.content;
    if (body?.choices?.[0]?.finish_reason === "content_filter") throw new AiError("blocked", "The model declined to read this deck.");
    if (!text) {
      // Why it stopped (e.g. "length" when the answer ran out of room), never the content.
      console.warn("[ai] empty answer", body?.choices?.[0]?.finish_reason, body?.choices?.[0]?.native_finish_reason, body?.usage?.completion_tokens);
      throw new AiError("empty", "The summary came back empty.");
    }
    return text;
  }
}

/**
 * A JSON answer from a web search (OpenRouter's web plugin, Exa engine), with the results the model read, so code can
 * check every figure against them. For public facts only (funding news, SPEC §15.16): never send deck content here.
 */
export async function webSearchJson(req: { system: string; prompt: string; jsonSchema: unknown; model: string; maxResults?: number }): Promise<{
  text: string;
  results: { url: string; title: string; content: string }[];
}> {
  if (!aiConfigured) throw new AiError("not_configured", "AI is not set up.");
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "Content-Type": "application/json", "X-Title": "Niveshaay PE Desk" },
    body: JSON.stringify({
      model: req.model,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.prompt },
      ],
      plugins: [{ id: "web", engine: "exa", max_results: req.maxResults ?? 5 }],
      response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: req.jsonSchema } },
      provider: { data_collection: "deny" },
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string | null; annotations?: { type?: string; url_citation?: { url?: string; title?: string; content?: string } }[] } }[];
    error?: { code?: number; metadata?: { scope?: string } };
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  } | null;
  if (body?.usage) {
    aiUsage.calls++;
    aiUsage.tokensIn += body.usage.prompt_tokens ?? 0;
    aiUsage.tokensOut += body.usage.completion_tokens ?? 0;
    aiUsage.costUsd += body.usage.cost ?? 0;
  }
  if (res.status === 402 || (res.status === 403 && body?.error?.metadata?.scope === "key_limit")) throw new AiError("no_credits", "The AI key is out of credit.", res.status);
  if (!res.ok || body?.error) throw new AiError("failed", "The search failed.", body?.error?.code ?? res.status);
  const msg = body?.choices?.[0]?.message;
  if (!msg?.content) throw new AiError("empty", "The search came back empty.");
  const results = (msg.annotations ?? []).flatMap((a) =>
    a.url_citation?.url ? [{ url: a.url_citation.url, title: a.url_citation.title ?? "", content: a.url_citation.content ?? "" }] : [],
  );
  return { text: msg.content, results };
}

let provider: AiProvider | null = null;

export function aiProvider(): AiProvider {
  if (!aiConfigured) {
    throw new AiError("not_configured", "AI summaries are not set up yet. Add an OPENROUTER_API_KEY to enable them.");
  }
  provider ??= new OpenRouterProvider();
  return provider;
}
