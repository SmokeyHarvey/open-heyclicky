import type { VoiceChoice } from "./config";

/// The voice, only with the person's own voice key: the page records the
/// question while the key or button is held and it is written down here;
/// each segment of an explanation is then spoken, so the drawing follows
/// the voice as it did in Smart Jelly. Without a key nothing here runs: the
/// question is typed and the explanation is captions only.
///
/// One service does both jobs, end to end (Smart Jelly's voice_key.rs:
/// never one service hearing and another speaking): Deepgram, OpenAI,
/// ElevenLabs or Fish Audio. Every service is asked for raw 24 kHz 16-bit
/// mono PCM, which is wrapped in a WAV file for the page to play.

export type VoiceService = Exclude<VoiceChoice, "off">;

const DEEPGRAM_LISTEN_URL = "https://api.deepgram.com/v1/listen";
const DEEPGRAM_SPEAK_URL = "https://api.deepgram.com/v1/speak";
const OPENAI_TRANSCRIBE_URL = "https://api.openai.com/v1/audio/transcriptions";
const OPENAI_SPEECH_URL = "https://api.openai.com/v1/audio/speech";
const ELEVENLABS_SPEECH_URL = "https://api.elevenlabs.io/v1/text-to-speech/";
const ELEVENLABS_TRANSCRIBE_URL = "https://api.elevenlabs.io/v1/speech-to-text";
const FISH_SPEECH_URL = "https://api.fish.audio/v1/tts";
const FISH_TRANSCRIBE_URL = "https://api.fish.audio/v1/asr";

/// Deepgram's listening model, across languages.
const DEEPGRAM_MODEL = "nova-3";
/// Smart Jelly's default voice on Deepgram.
const DEEPGRAM_VOICE = "aura-2-thalia-en";
/// OpenAI's speech to text, as Smart Jelly used it.
const OPENAI_TRANSCRIBE_MODEL = "gpt-transcribe";
/// OpenAI's voice for anything said outside a conversation.
const OPENAI_SPEECH_MODEL = "gpt-4o-mini-tts";
const OPENAI_VOICE = "marin";
/// ElevenLabs' low-latency voice, and its speech to text.
const ELEVENLABS_SPEECH_MODEL = "eleven_flash_v2_5";
const ELEVENLABS_TRANSCRIBE_MODEL = "scribe_v2";
/// Sarah, one of ElevenLabs' ready-made voices, there on every account.
const ELEVENLABS_VOICE = "EXAVITQu4vr4xnSDxMaL";
/// Fish Audio's voice, named in a `model` header, and its speech to text
/// (an unknown name quietly falls back to its retiring model, so this is
/// exact).
const FISH_SPEECH_MODEL = "s3-pro";
const FISH_TRANSCRIBE_MODEL = "transcribe-2-pro";

/// Every service speaks raw 16-bit mono PCM at this rate.
export const SPEECH_RATE = 24_000;
/// The page sends its recordings as 16 kHz mono WAV.
export const LISTEN_RATE = 16_000;

/// A failed voice call. `status` is the service's HTTP status; the message
/// is for logs, never for a person.
export class VoiceError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = "VoiceError";
  }
}

// ---- sound files ---------------------------------------------------------------------

/// 16-bit mono PCM bytes in a WAV file.
export function wavOfPcm(pcm: Uint8Array, rate: number): Buffer {
  const len = pcm.length - (pcm.length % 2);
  const out = Buffer.alloc(44 + len);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + len, 4);
  out.write("WAVEfmt ", 8, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(1, 22); // one channel
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(len, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, len).copy(out, 44);
  return out;
}

/// A WAV file starts with "RIFF....WAVE".
export function isWav(b: Uint8Array): boolean {
  return b.length > 44 && Buffer.from(b.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(b.subarray(8, 12)).toString("ascii") === "WAVE";
}

// ---- hearing ---------------------------------------------------------------------------

/// Percent-encoding for a query value.
function enc(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/// Deepgram's prerecorded listening address, with the names just drawn
/// as words to expect ("Cooper Station" was heard as "Cupertino station"
/// without them).
export function deepgramListenUrl(names: string[]): string {
  let url = `${DEEPGRAM_LISTEN_URL}?model=${DEEPGRAM_MODEL}&smart_format=true&language=multi`;
  for (const n of names) url += `&keyterm=${enc(n)}`;
  return url;
}

/// The request that writes a recording down, per service.
export function hearRequest(service: VoiceService, key: string, wav: Uint8Array, names: string[]): { url: string; init: RequestInit } {
  const file = () => new Blob([wav], { type: "audio/wav" });
  switch (service) {
    case "deepgram":
      return { url: deepgramListenUrl(names), init: { method: "POST", headers: { authorization: `Token ${key}`, "content-type": "audio/wav" }, body: wav } };
    case "openai": {
      const form = new FormData();
      form.set("model", OPENAI_TRANSCRIBE_MODEL);
      form.set("response_format", "json");
      if (names.length) form.set("prompt", names.join(", "));
      form.set("file", file(), "question.wav");
      return { url: OPENAI_TRANSCRIBE_URL, init: { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form } };
    }
    case "elevenlabs": {
      const form = new FormData();
      form.set("model_id", ELEVENLABS_TRANSCRIBE_MODEL);
      form.set("file", file(), "question.wav");
      return { url: ELEVENLABS_TRANSCRIBE_URL, init: { method: "POST", headers: { "xi-api-key": key }, body: form } };
    }
    case "fish": {
      const form = new FormData();
      form.set("ignore_timestamps", "true");
      form.set("audio", file(), "question.wav");
      return { url: FISH_TRANSCRIBE_URL, init: { method: "POST", headers: { authorization: `Bearer ${key}`, model: FISH_TRANSCRIBE_MODEL }, body: form } };
    }
  }
}

/// The words out of a service's answer: Deepgram nests them; the others
/// answer `{ "text": ... }`.
export function transcriptOf(service: VoiceService, body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  if (service === "deepgram") {
    const alt = (b.results as { channels?: { alternatives?: { transcript?: unknown }[] }[] } | undefined)?.channels?.[0]?.alternatives?.[0];
    return typeof alt?.transcript === "string" ? alt.transcript.trim() : "";
  }
  return typeof b.text === "string" ? b.text.trim() : "";
}

/// Writes down a 16 kHz WAV recording. Empty when nothing was said.
export async function hear(service: VoiceService, key: string, wav: Uint8Array, names: string[], f: typeof fetch = fetch, signal?: AbortSignal): Promise<string> {
  const { url, init } = hearRequest(service, key, wav, names.filter((n) => n.trim()).slice(0, 8));
  const res = await f(url, { ...init, signal });
  const text = await res.text().catch(() => "");
  if (!res.ok) throw new VoiceError(`transcription answered ${res.status}: ${text.slice(0, 200)}`, res.status);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new VoiceError("transcription answered something other than JSON");
  }
  return transcriptOf(service, body);
}

// ---- speaking ----------------------------------------------------------------------------

/// The request that says `text`, with raw 24 kHz 16-bit mono PCM back on
/// every service, so the same player plays it.
export function speechRequest(service: VoiceService, key: string, text: string): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  switch (service) {
    case "deepgram":
      return { url: `${DEEPGRAM_SPEAK_URL}?model=${DEEPGRAM_VOICE}&encoding=linear16&sample_rate=${SPEECH_RATE}&container=none`, headers: { authorization: `Token ${key}` }, body: { text } };
    case "openai":
      return { url: OPENAI_SPEECH_URL, headers: { authorization: `Bearer ${key}` }, body: { model: OPENAI_SPEECH_MODEL, voice: OPENAI_VOICE, input: text, response_format: "pcm" } };
    case "elevenlabs":
      return { url: `${ELEVENLABS_SPEECH_URL}${ELEVENLABS_VOICE}?output_format=pcm_${SPEECH_RATE}`, headers: { "xi-api-key": key }, body: { text, model_id: ELEVENLABS_SPEECH_MODEL } };
    case "fish":
      return { url: FISH_SPEECH_URL, headers: { authorization: `Bearer ${key}`, model: FISH_SPEECH_MODEL }, body: { text, format: "pcm", sample_rate: SPEECH_RATE, latency: "balanced" } };
  }
}

/// Says `text`: a WAV file of it.
export async function speak(service: VoiceService, key: string, text: string, f: typeof fetch = fetch, signal?: AbortSignal): Promise<Buffer> {
  const { url, headers, body } = speechRequest(service, key, text);
  const res = await f(url, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok) {
    const snippet = (await res.text().catch(() => "")).slice(0, 200);
    throw new VoiceError(`the voice answered ${res.status}: ${snippet}`, res.status);
  }
  const pcm = new Uint8Array(await res.arrayBuffer());
  if (pcm.length < 2) throw new VoiceError("the voice sent no sound");
  return wavOfPcm(pcm, SPEECH_RATE);
}

/// What the log calls each service (the person picked it by name).
export const VOICE_NAMES: Record<VoiceService, string> = { openai: "OpenAI", deepgram: "Deepgram", elevenlabs: "ElevenLabs", fish: "Fish Audio" };
