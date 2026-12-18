import { ModelCallError, type ModelCaller, type PictureMaker, type PromptImage } from "./types";

export interface OpenAIOptions {
  apiKey: string;
  /// The chat model for plans, scenes, reviews and pins.
  model?: string;
  /// Another endpoint that speaks the same API.
  baseUrl?: string;
  /// "low" | "medium" | "high" for reasoning models. Defaults to "low"
  /// with the default model; left out for any other model unless set.
  reasoningEffort?: string;
  fetch?: typeof fetch;
}

/// What Look ran on in Smart Jelly for plans, scenes, reviews and pins, at
/// low effort (moved there 2026-11-18).
export const OPENAI_DEFAULT_MODEL = "gpt-6.2-sol";
const OPENAI_DEFAULT_EFFORT = "low";
export const OPENAI_DEFAULT_IMAGE_MODEL = "gpt-image-1";
const OPENAI_BASE = "https://api.openai.com/v1";

async function failure(res: Response): Promise<ModelCallError> {
  // The body says why (never the key): kept short, for logs.
  const body = await res.text().catch(() => "");
  return new ModelCallError(`the model answered ${res.status}: ${body.slice(0, 200)}`, res.status);
}

/// OpenAI's chat completions, with pictures. Works in Node and in a
/// browser (the API accepts calls from a page; the key is then in that
/// page, so keep it to the person's own browser).
export function openaiCaller(opts: OpenAIOptions): ModelCaller {
  const f = opts.fetch ?? fetch;
  const base = (opts.baseUrl ?? OPENAI_BASE).replace(/\/$/, "");
  const call = async (system: string, user: string, json: boolean, image?: PromptImage, signal?: AbortSignal): Promise<string> => {
    const content = image
      ? [
          { type: "text", text: user },
          { type: "image_url", image_url: { url: `data:${image.mime ?? "image/jpeg"};base64,${image.jpegBase64}`, detail: "high" } },
        ]
      : user;
    const body: Record<string, unknown> = {
      model: opts.model ?? OPENAI_DEFAULT_MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content },
      ],
    };
    if (json) body.response_format = { type: "json_object" };
    const effort = opts.reasoningEffort ?? (opts.model ? undefined : OPENAI_DEFAULT_EFFORT);
    if (effort) body.reasoning_effort = effort;
    const res = await f(`${base}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) throw await failure(res);
    const data = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
    const text = data.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new ModelCallError("the model sent no answer");
    return text;
  };
  return {
    json: (system, user, image, signal) => call(system, user, true, image, signal),
    text: (system, user, signal) => call(system, user, false, undefined, signal),
  };
}

/// Pictures made by OpenAI's image model, wide (1536 x 1024), as JPEG.
export function openaiPictureMaker(opts: { apiKey: string; model?: string; baseUrl?: string; fetch?: typeof fetch }): PictureMaker {
  const f = opts.fetch ?? fetch;
  const base = (opts.baseUrl ?? OPENAI_BASE).replace(/\/$/, "");
  return async (prompt, signal) => {
    const res = await f(`${base}/images/generations`, {
      method: "POST",
      headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: opts.model ?? OPENAI_DEFAULT_IMAGE_MODEL, prompt, size: "1536x1024", output_format: "jpeg", n: 1 }),
      signal,
    });
    if (!res.ok) throw await failure(res);
    const data = (await res.json()) as { data?: { b64_json?: string }[] };
    const b64 = data.data?.[0]?.b64_json;
    if (!b64) throw new ModelCallError("no picture came back");
    return { jpegBase64: b64, mime: "image/jpeg" };
  };
}
