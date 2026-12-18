import { speechFromServer } from "./api";

/// The page's microphone and speaker. The question is recorded while the
/// mic button or Space is held and sent as 16 kHz mono WAV, the one kind
/// every voice service takes; each segment of an explanation is played as
/// it is said, and the next ones are fetched while one plays, so the voice
/// never waits between segments.

/// Whether this page may use the microphone. Browsers allow it only on a
/// secure page: this computer's own address, not a Wi-Fi address.
export function canRecord(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

/// 16-bit mono PCM in a WAV file.
export function wavOf(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Blob([buf], { type: "audio/wav" });
}

const LISTEN_RATE = 16_000;

/// Records while held. `stop` gives the recording as WAV, or null for a
/// tap (under a third of a second is not a question).
export class Recorder {
  private rec: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private starting: Promise<void> | null = null;

  get recording(): boolean {
    return !!this.rec || !!this.starting;
  }

  start(): Promise<void> {
    if (this.recording) return this.starting ?? Promise.resolve();
    this.chunks = [];
    this.starting = (async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      this.stream = stream;
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      rec.start();
      this.rec = rec;
    })().finally(() => (this.starting = null));
    return this.starting;
  }

  async stop(): Promise<Blob | null> {
    await this.starting?.catch(() => {});
    const rec = this.rec;
    this.rec = null;
    if (!rec) return null;
    const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
    rec.stop();
    await stopped;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    const blob = new Blob(this.chunks, { type: rec.mimeType || "audio/webm" });
    if (!blob.size) return null;
    // Decoded and brought down to 16 kHz mono.
    const ctx = new AudioContext();
    try {
      const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
      if (audio.duration < 1 / 3) return null;
      const off = new OfflineAudioContext(1, Math.ceil(audio.duration * LISTEN_RATE), LISTEN_RATE);
      const src = off.createBufferSource();
      src.buffer = audio;
      src.connect(off.destination);
      src.start();
      const mono = await off.startRendering();
      return wavOf(mono.getChannelData(0), LISTEN_RATE);
    } finally {
      void ctx.close();
    }
  }
}

/// A short silent WAV, played on the first touch or key so the browser
/// lets this page play sound later without one.
const SILENCE = URL.createObjectURL(wavOf(new Float32Array(800), 8_000));

/// Says segments one at a time, each fetched ahead while the one before
/// plays.
export class Speaker {
  private audio = new Audio();
  private ahead = new Map<string, Promise<Blob | null>>();
  private unlocked = false;

  /// Called from a touch or key press.
  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    this.audio.src = SILENCE;
    void this.audio.play().catch(() => (this.unlocked = false));
  }

  private fetch(text: string): Promise<Blob | null> {
    let p = this.ahead.get(text);
    if (!p) {
      p = speechFromServer(text).catch(() => null);
      this.ahead.set(text, p);
    }
    return p;
  }

  /// Starts fetching every segment of a new explanation, in order.
  prefetch(texts: string[]) {
    this.ahead.clear();
    let chain: Promise<unknown> = Promise.resolve();
    for (const t of texts.filter((x) => x.trim())) chain = chain.then(() => this.fetch(t));
  }

  /// `LookSession.say`: resolves true once it was said, false when it
  /// could not be (the drawing then keeps its own pace).
  async say(text: string, signal: AbortSignal): Promise<boolean> {
    const blob = await this.fetch(text);
    this.ahead.delete(text);
    if (!blob || signal.aborted) return false;
    const url = URL.createObjectURL(blob);
    const audio = this.audio;
    try {
      return await new Promise<boolean>((resolve) => {
        const done = (ok: boolean) => {
          audio.onended = null;
          audio.onerror = null;
          signal.removeEventListener("abort", stop);
          resolve(ok);
        };
        const stop = () => {
          audio.pause();
          done(false);
        };
        signal.addEventListener("abort", stop, { once: true });
        audio.onended = () => done(true);
        audio.onerror = () => done(false);
        audio.src = url;
        audio.play().catch(() => done(false));
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  stop() {
    this.audio.pause();
    this.ahead.clear();
  }
}
