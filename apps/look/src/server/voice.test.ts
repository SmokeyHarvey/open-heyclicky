import { describe, expect, it } from "vitest";
import { deepgramListenUrl, hear, isWav, speak, transcriptOf, wavOfPcm, type VoiceService } from "./voice";

function recorder(reply: BodyInit | object, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const body = typeof reply === "object" && !(reply instanceof Uint8Array) ? JSON.stringify(reply) : (reply as BodyInit);
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  return { f, calls, headers: (i = 0) => calls[i].init.headers as Record<string, string> };
}

const WAV = wavOfPcm(new Uint8Array(3200), 16_000);

describe("the voice, per service", () => {
  it("wraps raw PCM in a WAV file", () => {
    const w = wavOfPcm(new Uint8Array([1, 0, 255, 255, 7]), 24_000);
    expect(w.toString("ascii", 0, 4)).toBe("RIFF");
    expect(w.toString("ascii", 8, 16)).toBe("WAVEfmt ");
    expect(w.readUInt32LE(24)).toBe(24_000);
    expect(w.readUInt32LE(40)).toBe(4);
    expect([...w.subarray(44)]).toEqual([1, 0, 255, 255]);
    expect(isWav(WAV)).toBe(true);
    expect(isWav(new Uint8Array(100))).toBe(false);
  });

  it("listens on Deepgram for the names just drawn", async () => {
    const url = deepgramListenUrl(["Cooper Station", "Interstellar"]);
    expect(url.startsWith("https://api.deepgram.com/v1/listen?model=nova-3")).toBe(true);
    expect(url).toContain("&keyterm=Cooper%20Station&keyterm=Interstellar");
    const r = recorder({ results: { channels: [{ alternatives: [{ transcript: " what is this " }] }] } });
    expect(await hear("deepgram", "dg-key", WAV, ["Cooper Station"], r.f)).toBe("what is this");
    expect(r.headers().authorization).toBe("Token dg-key");
    expect(r.headers()["content-type"]).toBe("audio/wav");
    expect(r.calls[0].init.body).toBe(WAV);
  });

  it("writes it down on OpenAI, ElevenLabs and Fish Audio as a file in a form", async () => {
    const cases: [VoiceService, string, string, Record<string, string>, string][] = [
      ["openai", "https://api.openai.com/v1/audio/transcriptions", "file", { model: "gpt-transcribe", response_format: "json", prompt: "Saturn V" }, "authorization"],
      ["elevenlabs", "https://api.elevenlabs.io/v1/speech-to-text", "file", { model_id: "scribe_v2" }, "xi-api-key"],
      ["fish", "https://api.fish.audio/v1/asr", "audio", { ignore_timestamps: "true" }, "authorization"],
    ];
    for (const [service, url, field, fields, auth] of cases) {
      const r = recorder({ text: " hello " });
      expect(await hear(service, "k1", WAV, ["Saturn V"], r.f)).toBe("hello");
      expect(r.calls[0].url).toBe(url);
      expect(r.headers()[auth]).toBe(service === "elevenlabs" ? "k1" : "Bearer k1");
      const form = r.calls[0].init.body as FormData;
      for (const [k, v] of Object.entries(fields)) expect(form.get(k)).toBe(v);
      const file = form.get(field) as File;
      expect(file.type).toBe("audio/wav");
      expect(file.size).toBe(WAV.length);
    }
    const fish = recorder({ text: "x" });
    await hear("fish", "k", WAV, [], fish.f);
    expect(fish.headers().model).toBe("transcribe-2-pro");
  });

  it("speaks raw PCM at 24 kHz on every service, returned as WAV", async () => {
    const pcm = new Uint8Array([1, 2, 3, 4]);
    const want: Record<VoiceService, { url: RegExp; auth: [string, string]; body: Record<string, unknown> }> = {
      deepgram: { url: /^https:\/\/api\.deepgram\.com\/v1\/speak\?model=aura-2-.*encoding=linear16&sample_rate=24000&container=none$/, auth: ["authorization", "Token k"], body: { text: "Hi." } },
      openai: { url: /^https:\/\/api\.openai\.com\/v1\/audio\/speech$/, auth: ["authorization", "Bearer k"], body: { model: "gpt-4o-mini-tts", voice: "marin", input: "Hi.", response_format: "pcm" } },
      elevenlabs: { url: /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/\w+\?output_format=pcm_24000$/, auth: ["xi-api-key", "k"], body: { text: "Hi.", model_id: "eleven_flash_v2_5" } },
      fish: { url: /^https:\/\/api\.fish\.audio\/v1\/tts$/, auth: ["authorization", "Bearer k"], body: { text: "Hi.", format: "pcm", sample_rate: 24000, latency: "balanced" } },
    };
    for (const [service, w] of Object.entries(want) as [VoiceService, (typeof want)[VoiceService]][]) {
      const r = recorder(pcm);
      const wav = await speak(service, "k", "Hi.", r.f);
      expect(r.calls[0].url).toMatch(w.url);
      expect(r.headers()[w.auth[0]]).toBe(w.auth[1]);
      expect(JSON.parse(String(r.calls[0].init.body))).toEqual(w.body);
      expect(wav.readUInt32LE(24)).toBe(24_000);
      expect([...wav.subarray(44)]).toEqual([1, 2, 3, 4]);
      if (service === "fish") expect(r.headers().model).toBe("s3-pro");
    }
  });

  it("fails with the status and never the key", async () => {
    const r = recorder({ error: "bad key" }, 401);
    const e = await speak("openai", "sk-secret", "Hi.", r.f).catch((x) => x);
    expect(e.status).toBe(401);
    expect(String(e.message)).not.toContain("sk-secret");
    const h = await hear("elevenlabs", "xi-secret", WAV, [], recorder({ detail: "no" }, 403).f).catch((x) => x);
    expect(h.status).toBe(403);
    expect(String(h.message)).not.toContain("xi-secret");
    expect(transcriptOf("deepgram", {})).toBe("");
    expect(transcriptOf("openai", { text: 3 })).toBe("");
  });
});
