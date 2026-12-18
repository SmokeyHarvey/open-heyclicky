/// Real 3D models made from a description, for the scene's "assets"
/// (owner 2026-11-01: a figure falling into a black hole was a toy made of
/// capsules). People, animals, vehicles and spacecraft are made by Tripo
/// from a short description, on the person's own Tripo key; machines and
/// diagrams are still built by the scene itself.
///
/// Each model can be kept under the hash of its description (`modelKey`),
/// so the second "astronaut in a white spacesuit" is instant. Pass a
/// `ModelCache` to keep them.
///
/// Tripo's API does not accept calls from a web page (no CORS), so call it
/// from Node, from a native host (the Mac app calls it from Rust), or from
/// a small server that holds the key. A browser page cannot use it
/// directly.

export const MODEL_PREFIX = "models3d/";
/// Library models, kept apart from made ones.
export const LIBRARY_PREFIX = "models3d/library/";
const LIBRARY_NAME = /^[a-z0-9_]{2,40}$/;

export function libraryKey(name: unknown): string | null {
  return typeof name === "string" && LIBRARY_NAME.test(name) ? `${LIBRARY_PREFIX}${name}.glb` : null;
}
export const MAX_MODEL_PROMPT = 600;
const TRIPO = "https://api.tripo3d.ai/v2/openapi/task";
/// Made within this or not at all: the explanation gives up a little later.
const DEADLINE_MS = 100_000;
const POLL_MS = 2_000;

/// A model that could not be made, with an HTTP-like status (400 a bad
/// description, 502 Tripo failed, 504 too slow). The message is for logs.
export class ModelError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ModelError";
  }
}

/// One description, however it was spaced or cased: the cache key's text.
export function normalizeModelPrompt(p: string): string {
  return p.trim().replace(/\s+/g, " ").toLowerCase();
}

/// The description from a request body `{ prompt }`, trimmed; throws on an
/// empty or too long one.
export function checkModelRequest(body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  const prompt = typeof b.prompt === "string" ? b.prompt.trim().replace(/\s+/g, " ") : "";
  if (!prompt) throw new ModelError(400, "a model needs a description");
  if (prompt.length > MAX_MODEL_PROMPT) throw new ModelError(400, "that description is too long");
  return prompt;
}

export async function modelKey(prompt: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalizeModelPrompt(prompt)));
  const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${MODEL_PREFIX}${hex}.glb`;
}

/// Where Tripo put the finished model: the textured one first.
export function modelUrlOf(output: unknown): string | null {
  const o = (output ?? {}) as Record<string, unknown>;
  for (const k of ["pbr_model", "model", "base_model"]) {
    const v = o[k];
    if (typeof v === "string" && v.startsWith("http")) return v;
    if (v && typeof v === "object" && typeof (v as { url?: unknown }).url === "string") return (v as { url: string }).url;
  }
  return null;
}

/// Asks Tripo for a model and waits for it: the GLB's bytes.
export async function makeModel(
  apiKey: string,
  prompt: string,
  f: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  deadlineMs = DEADLINE_MS,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const auth = { authorization: `Bearer ${apiKey}`, "content-type": "application/json" };
  const started = Date.now();
  const made = await f(TRIPO, { method: "POST", headers: auth, body: JSON.stringify({ type: "text_to_model", prompt, texture: true, pbr: true }), signal });
  const madeText = await made.text();
  if (!made.ok) throw new ModelError(502, `the model could not be started (${made.status}: ${madeText.slice(0, 200)})`);
  const taskId = (JSON.parse(madeText) as { data?: { task_id?: string } }).data?.task_id;
  if (!taskId) throw new ModelError(502, "no task came back");
  while (Date.now() - started < deadlineMs) {
    await sleep(POLL_MS);
    if (signal?.aborted) throw new ModelError(499, "stopped");
    const res = await f(`${TRIPO}/${taskId}`, { headers: auth, signal });
    if (!res.ok) continue;
    const data = ((await res.json()) as { data?: { status?: string; output?: unknown } }).data ?? {};
    const status = (data.status ?? "").toLowerCase();
    if (status === "success") {
      const url = modelUrlOf(data.output);
      if (!url) throw new ModelError(502, "the model came back without a file");
      const glb = await f(url, { signal });
      if (!glb.ok) throw new ModelError(502, `the model file could not be fetched (${glb.status})`);
      return new Uint8Array(await glb.arrayBuffer());
    }
    if (["failed", "cancelled", "banned", "expired", "unknown"].includes(status)) throw new ModelError(502, `the model was not made (${status})`);
  }
  throw new ModelError(504, "the model took too long");
}

/// Where made models are kept, by `modelKey`: a folder, a bucket, a map.
export interface ModelCache {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array, meta: { prompt: string }): Promise<void>;
}

export interface TripoOptions {
  /// The person's own Tripo key. Never logged.
  apiKey: string;
  cache?: ModelCache;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

/// A model for a description: the kept copy, or made by Tripo and kept.
/// `cache` says which ("hit" or "miss").
export async function tripoModel(prompt: string, opts: TripoOptions): Promise<{ glb: Uint8Array; cache: "hit" | "miss" }> {
  const clean = checkModelRequest({ prompt });
  const key = await modelKey(clean);
  const kept = await opts.cache?.get(key).catch(() => null);
  if (kept) return { glb: kept, cache: "hit" };
  const glb = await makeModel(opts.apiKey, clean, opts.fetch ?? fetch, undefined, undefined, opts.signal);
  await opts.cache?.put(key, glb, { prompt: clean.slice(0, 500) }).catch(() => {});
  return { glb, cache: "miss" };
}

/// A `ModelMaker` (see explain.ts) on a Tripo key: null when it cannot be
/// made, so the scene shows a plain stand-in.
export function tripoModelMaker(opts: Omit<TripoOptions, "signal">): (prompt: string, signal?: AbortSignal) => Promise<Uint8Array | null> {
  return async (prompt, signal) => {
    try {
      return (await tripoModel(prompt, { ...opts, signal })).glb;
    } catch {
      return null;
    }
  };
}
