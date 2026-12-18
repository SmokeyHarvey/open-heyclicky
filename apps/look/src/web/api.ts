import { ModelCallError, type ModelCaller, type ModelMaker, type PictureMaker, type ReferenceFinder } from "@heyclicky/look-engine";

/// The page's link to the local server, which holds the keys: every call
/// goes there, never to an AI service directly.

/// What the server says can be used (see server.ts `Status`).
export interface Status {
  think: "auto" | "claude" | "codex" | "openai" | "anthropic";
  thinks: "claude" | "codex" | "openai" | "anthropic" | null;
  can: { openai: boolean; anthropic: boolean; claude: boolean; codex: boolean };
  voice: "off" | "openai" | "deepgram" | "elevenlabs" | "fish";
  voiceReady: boolean;
  pictures: boolean;
  models: boolean;
  keys: Record<"openai" | "anthropic" | "deepgram" | "elevenlabs" | "fish" | "tripo", { set: boolean; fromEnv: boolean }>;
  lan: boolean;
  pairCode?: string;
  lanUrls?: string[];
}

/// A call the server refused, with its plain sentence.
export class ApiError extends Error {
  constructor(message: string, public status: number, public pair = false) {
    super(message);
  }
}

/// Every call carries this header: a page from another site cannot send
/// it without asking, and the server refuses calls without it.
const MARK = { "x-heyclicky": "1" };

async function failure(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; pair?: boolean };
  return new ApiError(body.error ?? "Something went wrong. Try again.", res.status, !!body.pair);
}

export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: MARK });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

export async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { ...MARK, "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

async function postBytes(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(path, { method: "POST", headers: { ...MARK, "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok) throw await failure(res);
  return res;
}

/// The engine's `ModelCaller`, answered by the server with whatever thinks
/// there. A refused key comes back as status 401.
export const serverCaller: ModelCaller = {
  json: async (system, user, image, signal) => {
    try {
      return (await postJson<{ text: string }>("/api/think", { as: "json", system, user, image: image?.jpegBase64, mime: image?.mime }, signal)).text;
    } catch (e) {
      throw e instanceof ApiError ? new ModelCallError(e.message, e.status) : e;
    }
  },
  text: async (system, user, signal) => {
    try {
      return (await postJson<{ text: string }>("/api/think", { as: "text", system, user }, signal)).text;
    } catch (e) {
      throw e instanceof ApiError ? new ModelCallError(e.message, e.status) : e;
    }
  },
};

export const serverPictureMaker: PictureMaker = (prompt, signal) => postJson("/api/picture", { prompt }, signal);

export const serverModelMaker: ModelMaker = async (prompt, signal) => {
  try {
    const res = await postBytes("/api/model3d", { prompt }, signal);
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
};

export const serverReferences: ReferenceFinder = async (search, page, max, signal) => {
  try {
    return (await postJson<{ refs: { src: string; credit: string }[] }>("/api/refs", { search, page, max }, signal)).refs;
  } catch {
    return [];
  }
};

/// Writes a recording down (16 kHz WAV), expecting the names just drawn.
export async function hearOnServer(wav: Blob, names: string[]): Promise<string> {
  const q = names.map((n) => `name=${encodeURIComponent(n)}`).join("&");
  const res = await fetch(`/api/hear${q ? `?${q}` : ""}`, { method: "POST", headers: { ...MARK, "content-type": "audio/wav" }, body: wav });
  if (!res.ok) throw await failure(res);
  return ((await res.json()) as { text: string }).text;
}

/// One segment said: a WAV file.
export async function speechFromServer(text: string, signal?: AbortSignal): Promise<Blob> {
  const res = await postBytes("/api/speak", { text }, signal);
  return res.blob();
}

/// A line for the terminal's log (never shown to a person).
export function logLine(text: string) {
  void fetch("/api/log", { method: "POST", headers: { ...MARK, "content-type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => {});
}
