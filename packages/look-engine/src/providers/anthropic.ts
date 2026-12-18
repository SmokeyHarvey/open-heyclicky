import { ModelCallError, type ModelCaller, type PromptImage } from "./types";

export interface AnthropicOptions {
  apiKey: string;
  model?: string;
  /// Another endpoint that speaks the same API.
  baseUrl?: string;
  /// The longest answer, in tokens. A plan with its scene runs to a few
  /// thousand; the default leaves room without hitting request timeouts.
  maxTokens?: number;
  /// "low" | "medium" | "high" | "xhigh" | "max": how hard the model thinks.
  effort?: string;
  /// Calling from a web page needs the API's direct browser access header.
  /// On by default when there is a `window`; the key is then in that page,
  /// so keep it to the person's own browser.
  browser?: boolean;
  fetch?: typeof fetch;
}

export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";
const ANTHROPIC_BASE = "https://api.anthropic.com/v1";
const API_VERSION = "2026-10-21";

/// Anthropic's Messages API, with pictures. JSON is asked for in the
/// prompts themselves ("JSON only"); the engine reads the object out of
/// the answer.
export function anthropicCaller(opts: AnthropicOptions): ModelCaller {
  const f = opts.fetch ?? fetch;
  const base = (opts.baseUrl ?? ANTHROPIC_BASE).replace(/\/$/, "");
  const model = opts.model ?? ANTHROPIC_DEFAULT_MODEL;
  const browser = opts.browser ?? typeof window !== "undefined";
  const call = async (system: string, user: string, image?: PromptImage, signal?: AbortSignal): Promise<string> => {
    const content: unknown[] = [];
    if (image) content.push({ type: "image", source: { type: "base64", media_type: image.mime ?? "image/jpeg", data: image.jpegBase64 } });
    content.push({ type: "text", text: user });
    const body: Record<string, unknown> = {
      model,
      max_tokens: opts.maxTokens ?? 16000,
      system,
      messages: [{ role: "user", content }],
    };
    if (opts.effort) body.output_config = { effort: opts.effort };
    const headers: Record<string, string> = {
      "x-api-key": opts.apiKey,
      "anthropic-version": API_VERSION,
      "content-type": "application/json",
    };
    // A declined request falls back to another model on the server
    // instead of failing (default model only; a named model may not
    // support it).
    if (model === ANTHROPIC_DEFAULT_MODEL) {
      headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
      body.fallbacks = "default";
    }
    if (browser) headers["anthropic-dangerous-direct-browser-access"] = "true";
    const res = await f(`${base}/messages`, { method: "POST", headers, body: JSON.stringify(body), signal });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ModelCallError(`the model answered ${res.status}: ${text.slice(0, 200)}`, res.status);
    }
    const data = (await res.json()) as { stop_reason?: string; content?: { type: string; text?: string }[] };
    if (data.stop_reason === "refusal") throw new ModelCallError("the model declined");
    const text = (data.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("");
    if (!text.trim()) throw new ModelCallError("the model sent no answer");
    return text;
  };
  return {
    json: (system, user, image, signal) => call(system, user, image, signal),
    text: (system, user, signal) => call(system, user, undefined, signal),
  };
}
