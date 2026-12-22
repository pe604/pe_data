import "server-only";
import { aiConfigured, aiModel, aiRunCapUsd, env } from "@/lib/env";
import type { AiPurpose } from "@/lib/domain/costs";
import { fallbacksFor, reasoningParam, thinkingFor } from "./models";

/** Deck content ready for the model. `text` is the deck's own text (PDF text layer or slide text). */
export type DeckInput =
  | { kind: "pdf"; data: Buffer; fileName: string; text: string }
  | { kind: "text"; text: string; fileName: string };

/** An image to read (a past result, SPEC §15.11); it has no text layer. */
export type ImageInput = { kind: "image"; data: Buffer; mime: string; fileName: string };

export interface GenerateRequest {
  /** What the call is for, so its cost shows under the right line in the Costs panel (SPEC §15.21) */
  purpose: AiPurpose;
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
  /** Defaults to 0.2. Claude Opus models on OpenRouter reject the setting, so it is left out for them. */
  temperature?: number;
  /**
   * Text several calls share (a file's text layer): sent after the deck and before the prompt, and marked for prompt
   * caching with the deck, so later calls on the same file pay about a tenth for both (SPEC §15.22).
   */
  shared?: string;
  /** A thinking budget in tokens (OpenRouter reasoning.max_tokens), for a writer whose answer must not lose its room (SPEC §15.16.3) */
  thinkingTokens?: number;
  /** Told which model actually answered (a fallback may have), so the note saves the real writer */
  onModel?: (model: string) => void;
}

/** Models whose OpenRouter endpoints refuse `temperature` (with require_parameters they return "No endpoints found"). */
// Claude 5 Sonnet takes no temperature either (OpenRouter lists none for it, and require_parameters then finds no endpoint).
// Nor does Haiku 5.5 (the reader tier, SPEC §15.22): checked in OpenRouter's model list on 2026-12-11.
export const rejectsTemperature = (model: string) => /^anthropic\/claude-(opus|sonnet|haiku)-5/.test(model);

// ─── Chat with tools (Ask, SPEC §18.5) ──────────────────────────────────────

/** A message in OpenAI's chat format. Tool results go back as `tool` messages. */
export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

/** A tool the model may call (OpenAI function format). */
export interface ChatToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatRequest {
  /** What the call is for (SPEC §15.21) */
  purpose: AiPurpose;
  messages: ChatMessage[];
  tools?: ChatToolSpec[];
  model: string;
  /** Tried in turn when the model is no longer served (404). Ask passes its own list (SPEC §18.5) */
  fallbacks?: string[];
  maxTokens?: number;
  temperature?: number;
  /** "none": the model must answer in words (the tools stay defined, which tool results in the messages need) */
  toolChoice?: "auto" | "none";
  /** Mark the system prompt and the tool list for prompt caching (Anthropic models through OpenRouter) */
  cache?: boolean;
  signal?: AbortSignal;
  /** Called with each piece of the answer's text as it arrives (the request then streams) */
  onText?: (delta: string) => void;
}

export interface ChatResponse {
  /** The assistant's text, or null when it only asked for tools */
  content: string | null;
  toolCalls: ChatToolCall[];
  finishReason: string | null;
  /** The model that answered */
  model: string;
  /** This call's own cost and token counts (also added to aiUsage) */
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  cachedTokens: number;
}

/** Swappable model backend (SPEC §2). `generateJson` returns the raw JSON text; `chat` runs one turn with tools. */
export interface AiProvider {
  generateJson(req: GenerateRequest): Promise<string>;
  chat(req: ChatRequest): Promise<ChatResponse>;
}

export class AiError extends Error {
  constructor(
    public code: "not_configured" | "empty" | "blocked" | "cancelled" | "no_credits" | "failed",
    message: string,
    public status?: number,
    /** What the call cost when it failed after the usage arrived (non-OK reply, refusal, a stream cut short); 0 when unknown */
    public costUsd = 0,
  ) {
    super(message);
  }
}

// Which model a call falls back to when its model is no longer served, and how much it may think: src/lib/ai/models.ts
// (SPEC §15.22).

/** Running totals of AI use in this process (counts and cost only, never content), for logs and checks. */
export const aiUsage = { calls: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 };

type Usage = { prompt_tokens?: number; completion_tokens?: number; cost?: number; prompt_tokens_details?: { cached_tokens?: number } };

/**
 * Adds a call's usage to aiUsage and writes its AiCall row (SPEC §15.21). Called once per answer that carried usage,
 * whether it succeeded or not (a failure after the usage arrived still cost money). Numbers only.
 */
async function countUsage(purpose: AiPurpose, model: string, u: Usage | undefined, ok: boolean): Promise<void> {
  if (!u) return;
  aiUsage.calls++;
  aiUsage.tokensIn += u.prompt_tokens ?? 0;
  aiUsage.tokensOut += u.completion_tokens ?? 0;
  aiUsage.costUsd += u.cost ?? 0;
  // Loaded on use: costLog imports the database, whose timing extension imports this file.
  const { logAiCall } = await import("./costLog");
  await logAiCall({
    purpose,
    model,
    tokensIn: u.prompt_tokens ?? 0,
    tokensOut: u.completion_tokens ?? 0,
    cachedTokens: u.prompt_tokens_details?.cached_tokens ?? 0,
    costUsd: u.cost ?? 0,
    ok,
  });
}

/** A script run stops before a call once it has spent its limit (aiRunCapUsd, SPEC §15.21). The app's server has none. */
function checkRunCap(): void {
  if (aiRunCapUsd === null || aiUsage.costUsd < aiRunCapUsd) return;
  throw new AiError(
    "no_credits",
    `This run has spent US$${aiUsage.costUsd.toFixed(2)}, its limit of US$${aiRunCapUsd}. Set AI_RUN_CAP_USD higher for this run if the rest is worth it.`,
  );
}

type ContentPart =
  | { type: "text"; text: string; cache_control?: { type: "ephemeral" } }
  | { type: "file"; file: { filename: string; file_data: string } }
  | { type: "image_url"; image_url: { url: string } };

/** OpenRouter chat completions (SPEC §2, §9, §13). Never logs deck content. */
class OpenRouterProvider implements AiProvider {
  async generateJson({ purpose, system, prompt, deck, jsonSchema, signal, model, maxTokens, temperature = 0.2, shared, thinkingTokens, onModel }: GenerateRequest): Promise<string> {
    checkRunCap();
    const useModel = model ?? aiModel;
    const content: ContentPart[] = [];
    if (deck?.kind === "pdf") {
      content.push({
        type: "file",
        file: { filename: deck.fileName.replace(/\.pptx$/i, ".pdf"), file_data: "data:application/pdf;base64," + deck.data.toString("base64") },
      });
    }
    if (deck?.kind === "image") content.push({ type: "image_url", image_url: { url: `data:${deck.mime};base64,${deck.data.toString("base64")}` } });
    if (shared) content.push({ type: "text", text: shared, cache_control: { type: "ephemeral" } });
    content.push({ type: "text", text: prompt }); // includes the deck's text layer (see prompt.ts)

    type Body = {
      choices?: { message?: { content?: string | null }; finish_reason?: string; native_finish_reason?: string }[];
      error?: { code?: number; metadata?: { scope?: string } };
      usage?: Usage;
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
            ...(thinkingTokens ? { reasoning: { max_tokens: thinkingTokens } } : reasoningParam(thinkingFor(purpose))),
            messages: [
              { role: "system", content: system },
              { role: "user", content },
            ],
            response_format: { type: "json_schema", json_schema: { name: "deck_summary", strict: true, schema: jsonSchema } },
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
    let used = useModel;
    let { res, body } = await call(useModel);
    for (const next of fallbacksFor(useModel)) {
      if (res.status !== 404) break;
      console.warn("[ai] model unavailable, trying another", used, "->", next);
      used = next;
      ({ res, body } = await call(next));
    }
    await countUsage(purpose, used, body?.usage, res.ok && !body?.error && Boolean(body?.choices?.[0]?.message?.content));
    if (res.status === 402 || body?.error?.code === 402) throw new AiError("no_credits", "The AI account is out of credit. Top up OpenRouter and generate again.", 402);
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
    onModel?.(used);
    return text;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    checkRunCap();
    const { purpose, messages, tools, model, fallbacks = [], maxTokens, temperature = 0.2, cache, signal, onText, toolChoice } = req;
    // Prompt caching: the system prompt carries cache_control (Anthropic caches the tools and system as one prefix);
    // the last tool is marked too. OpenRouter passes both to Anthropic. Text only, never logged.
    const wire = messages.map((m) =>
      m.role === "system" && cache ? { role: "system", content: [{ type: "text", text: m.content, cache_control: { type: "ephemeral" } }] } : m,
    );
    const wireTools = tools?.length ? tools.map((t, i) => (cache && i === tools.length - 1 ? { ...t, cache_control: { type: "ephemeral" } } : t)) : undefined;
    type Usage = { prompt_tokens?: number; completion_tokens?: number; cost?: number; prompt_tokens_details?: { cached_tokens?: number } };
    type Body = {
      model?: string;
      choices?: { message?: { content?: string | null; tool_calls?: ChatToolCall[] }; finish_reason?: string | null }[];
      error?: { code?: number; metadata?: { scope?: string } };
      usage?: Usage;
    } | null;
    const call = async (m: string): Promise<{ res: Response; body: Body }> => {
      let res: Response;
      try {
        res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          signal,
          headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "Content-Type": "application/json", "X-Title": "Niveshaay PE Desk" },
          body: JSON.stringify({
            model: m,
            ...(rejectsTemperature(m) ? {} : { temperature }),
            ...(maxTokens ? { max_tokens: maxTokens } : {}),
            messages: wire,
            ...(wireTools ? { tools: wireTools, ...(toolChoice ? { tool_choice: toolChoice } : {}) } : {}),
            // Deal data: only providers that don't store or train on prompts, and that support tools.
            provider: { data_collection: "deny", require_parameters: true },
            usage: { include: true },
            ...(onText ? { stream: true } : {}),
          }),
        });
      } catch (e) {
        if (signal?.aborted) throw new AiError("cancelled", "Cancelled");
        throw e;
      }
      if (onText && res.ok && res.body) return { res, body: await readStream(res.body, onText, signal) };
      return { res, body: (await res.json().catch(() => null)) as Body };
    };

    let used = model;
    let { res, body } = await call(model);
    for (const next of fallbacks.filter((f) => f !== model)) {
      if (res.status !== 404) break;
      console.warn("[ai] model unavailable, trying another", used, "->", next);
      used = next;
      ({ res, body } = await call(next));
    }
    const u = body?.usage;
    await countUsage(purpose, body?.model ?? used, u, res.ok && !body?.error && body?.choices?.[0]?.finish_reason !== "content_filter");
    // A failure after the usage arrived still cost money: the error carries it, so Ask's log and monthly cap count it.
    const spent = u?.cost ?? 0;
    if (res.status === 402) throw new AiError("no_credits", "The AI account is out of credit. Top up OpenRouter and try again.", 402, spent);
    if (res.status === 403 && body?.error?.metadata?.scope === "key_limit") throw new AiError("no_credits", "The AI key has reached its monthly spending limit.", 403, spent);
    if (!res.ok || body?.error) throw new AiError("failed", "The model could not answer.", body?.error?.code ?? res.status, spent);
    const choice = body?.choices?.[0];
    if (choice?.finish_reason === "content_filter") throw new AiError("blocked", "The model declined to answer.", undefined, spent);
    return {
      content: choice?.message?.content ?? null,
      toolCalls: choice?.message?.tool_calls ?? [],
      finishReason: choice?.finish_reason ?? null,
      model: body?.model ?? used,
      costUsd: u?.cost ?? 0,
      tokensIn: u?.prompt_tokens ?? 0,
      tokensOut: u?.completion_tokens ?? 0,
      cachedTokens: u?.prompt_tokens_details?.cached_tokens ?? 0,
    };
  }
}

/**
 * Reads an OpenRouter stream (server-sent events) into the same shape as a whole answer: text pieces go to `onText` as
 * they come, tool calls are put together from their pieces, and the usage arrives in the last chunk.
 */
async function readStream(
  stream: ReadableStream<Uint8Array>,
  onText: (delta: string) => void,
  signal?: AbortSignal,
): Promise<{ model?: string; choices: { message: { content: string | null; tool_calls: ChatToolCall[] }; finish_reason: string | null }[]; error?: { code?: number }; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; prompt_tokens_details?: { cached_tokens?: number } } }> {
  type Delta = { content?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] };
  type Chunk = { model?: string; choices?: { delta?: Delta; finish_reason?: string | null }[]; usage?: Record<string, unknown>; error?: { code?: number } };
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  let model: string | undefined;
  let finish: string | null = null;
  let usage: Chunk["usage"];
  let error: { code?: number } | undefined;
  const calls: { id: string; name: string; args: string }[] = [];
  const handle = (line: string) => {
    if (!line.startsWith("data:")) return; // comments (": OPENROUTER PROCESSING") and blank lines
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let c: Chunk;
    try {
      c = JSON.parse(data) as Chunk;
    } catch {
      return;
    }
    if (c.error) error = c.error;
    if (c.model) model = c.model;
    if (c.usage) usage = c.usage;
    const ch = c.choices?.[0];
    if (!ch) return;
    if (ch.finish_reason) finish = ch.finish_reason;
    const d = ch.delta;
    if (d?.content) {
      text += d.content;
      onText(d.content);
    }
    for (const t of d?.tool_calls ?? []) {
      const at = (calls[t.index] ??= { id: "", name: "", args: "" });
      if (t.id) at.id = t.id;
      if (t.function?.name) at.name += t.function.name;
      if (t.function?.arguments) at.args += t.function.arguments;
    }
  };
  // Cut short (timeout or a broken connection): the error carries the cost when the usage had already arrived.
  const spent = () => (typeof usage?.cost === "number" ? usage.cost : 0);
  for (;;) {
    if (signal?.aborted) {
      await reader.cancel().catch(() => undefined);
      throw new AiError("cancelled", "Cancelled", undefined, spent());
    }
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw signal?.aborted ? new AiError("cancelled", "Cancelled", undefined, spent()) : new AiError("failed", "The model could not answer.", undefined, spent());
    }
    const { done, value } = chunk;
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      handle(buf.slice(0, i).trimEnd());
      buf = buf.slice(i + 1);
    }
  }
  if (buf.trim()) handle(buf.trim());
  return {
    model,
    error,
    usage: usage as { prompt_tokens?: number; completion_tokens?: number; cost?: number; prompt_tokens_details?: { cached_tokens?: number } } | undefined,
    choices: [
      {
        message: { content: text || null, tool_calls: calls.filter((c) => c && c.name).map((c, n) => ({ id: c.id || `call_${n}`, type: "function" as const, function: { name: c.name, arguments: c.args || "{}" } })) },
        finish_reason: finish,
      },
    ],
  };
}

/**
 * A JSON answer from a web search (OpenRouter's web plugin, Exa engine), with the results the model read, so code can
 * check every figure against them. For public facts only (funding news, SPEC §15.16): never send deck content here.
 */
export async function webSearchJson(req: { purpose: AiPurpose; system: string; prompt: string; jsonSchema: unknown; model: string; maxResults?: number }): Promise<{
  text: string;
  results: { url: string; title: string; content: string }[];
}> {
  if (!aiConfigured) throw new AiError("not_configured", "AI is not set up.");
  checkRunCap();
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
      ...reasoningParam(thinkingFor(req.purpose)),
      response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: req.jsonSchema } },
      provider: { data_collection: "deny" },
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string | null; annotations?: { type?: string; url_citation?: { url?: string; title?: string; content?: string } }[] } }[];
    error?: { code?: number; metadata?: { scope?: string } };
    usage?: Usage;
  } | null;
  await countUsage(req.purpose, req.model, body?.usage, res.ok && !body?.error && Boolean(body?.choices?.[0]?.message?.content));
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
