import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { LookController, LookSession, type ExplainRequest, type LookMode, type LookRegion } from "@heyclicky/look-engine";
import { LookLayer } from "@heyclicky/look-engine/react";
import { getJson, hearOnServer, logLine, serverCaller, serverModelMaker, serverPictureMaker, serverReferences, type Status } from "./api";
import { sampleCaller } from "./sample";

/// ?sample=board or ?sample=3d: a ready-made answer instead of the AI, for
/// trying the layer and for its self-test.
const sampled = sampleCaller(new URLSearchParams(window.location.search).get("sample") ?? "");
import { canRecord, Recorder, Speaker } from "./voice";

/// The page inside the Mac app's see-through window. The app (Rust) says
/// when ⌃⌥ is held, where the cursor goes, when it is let go and what was
/// circled; this page pictures the area through the app, hears or takes
/// the question, and draws the explanation with the same layer the web
/// page uses. Thinking, voice and pictures come from the heyclicky
/// server, which serves this page.

interface Picture { jpegBase64: string; width: number; height: number; app: string }
interface Circled { region: LookRegion; picture: Picture }

/// To the app's log and the server's, so the terminal shows both sides.
const log = (text: string) => {
  logLine(`[layer] ${text}`);
  void invoke("look_log", { text }).catch((e) => logLine(`[layer] the app did not take a log line: ${String(e)}`));
};

export function Layer() {
  const [status, setStatus] = useState<Status | null>(null);
  const [ask, setAsk] = useState<{ region: LookRegion } | null>(null);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const controller = useMemo(() => new LookController(), []);
  const speaker = useMemo(() => new Speaker(), []);
  const recorder = useMemo(() => new Recorder(), []);
  const circled = useRef<Circled | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const screen = useRef({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    getJson<Status>("/api/status").then(setStatus).catch(() => setStatus(null));
    const onResize = () => {
      screen.current.w = window.innerWidth;
      screen.current.h = window.innerHeight;
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const voiceOn = !!status?.voiceReady;
  const micOn = voiceOn && canRecord();

  const session = useMemo(
    () =>
      new LookSession({
        model: sampled ?? serverCaller,
        emit: controller.emit,
        library: { baseUrl: "/models/" },
        makePicture: !sampled && status?.pictures ? serverPictureMaker : undefined,
        makeModel: !sampled && status?.models ? serverModelMaker : undefined,
        findReferences: sampled ? undefined : serverReferences,
        say: voiceOn ? (text, signal) => speaker.say(text, signal) : undefined,
        screen: screen.current,
        log,
      }),
    // Only what changes the session makes a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [status?.pictures, status?.models, voiceOn, controller, speaker],
  );
  useEffect(() => () => session.close(), [session]);

  // The next segments' speech is fetched while one is said.
  useEffect(() => controller.on("render", (p) => voiceOn && speaker.prefetch((p.plan.segments ?? []).map((s) => s.say ?? ""))), [controller, speaker, voiceOn]);

  const close = useCallback(() => {
    speaker.stop();
    session.close();
    circled.current = null;
    setAsk(null);
    void invoke("look_board", { up: false }).catch(() => {});
    void invoke("look_close").catch(() => {});
  }, [session, speaker]);

  /// Pictures the circled area through the app, hiding the layer's own
  /// drawing first so it is never in what is read.
  const picture = useCallback(
    async (area: LookRegion): Promise<Picture | null> => {
      controller.emit("mode", { mode: "picturing", region: area });
      try {
        const pic = await invoke<Picture>("look_picture", { x: area.x, y: area.y, w: area.w, h: area.h });
        circled.current = { region: area, picture: pic };
        controller.emit("mode", { mode: "listening", region: area });
        return pic;
      } catch (e) {
        controller.emit("mode", { mode: "error", text: typeof e === "string" ? e : "Jelly couldn't see that area. Try again." });
        return null;
      }
    },
    [controller],
  );

  const explain = useCallback(
    async (asked: string) => {
      const q = asked.trim();
      if (!q) return;
      setAsk(null);
      setQuestion("");
      void invoke("look_keys", { on: false }).catch(() => {});
      void invoke("look_board", { up: true }).catch(() => {});
      const c = circled.current;
      circled.current = null;
      const req: ExplainRequest = c
        ? { question: q, picture: { jpegBase64: c.picture.jpegBase64, width: c.picture.width, height: c.picture.height }, region: c.region, app: c.picture.app ? `the window of ${c.picture.app}` : undefined }
        : { question: q, topic: !session.board };
      log(`asked: ${q}${c ? " (about the circled area)" : ""}`);
      setBusy(true);
      const done = await session.explain(req);
      setBusy(false);
      if (!done) log("nothing was drawn");
    },
    [session],
  );

  /// The question box under the circled area, with the keyboard.
  const openBox = useCallback((region: LookRegion) => {
    setAsk({ region });
    void invoke("look_keys", { on: true }).catch(() => {});
    window.setTimeout(() => input.current?.focus(), 50);
  }, []);

  // While the box shows, the mouse reaches it (its place goes to the app).
  useEffect(() => {
    if (!ask || !box.current) return;
    const r = box.current.getBoundingClientRect();
    void invoke("look_card_rect", { x: r.left, y: r.top, w: r.width, h: r.height }).catch(() => {});
  }, [ask]);

  const stopRecording = useCallback(async (): Promise<string | null> => {
    if (!recorder.recording) return null;
    const wav = await recorder.stop().catch(() => null);
    if (!wav) return null;
    try {
      return (await hearOnServer(wav, session.recentNames)).trim() || null;
    } catch {
      return null;
    }
  }, [recorder, session]);

  // What the app says: the hold, the cursor, the release, the self-test.
  useEffect(() => {
    const offs: Array<() => void> = [];
    let gone = false;
    const sub = <T,>(name: string, fn: (p: T) => void) => {
      void listen<T>(name, (e) => fn(e.payload)).then((off) => (gone ? off() : offs.push(off)));
    };
    sub("look-hold", () => {
      circled.current = null;
      setAsk(null);
      controller.emit("mode", { mode: "circle" });
      if (micOn) {
        speaker.unlock();
        recorder.start().catch(() => log("the microphone is not allowed; type the question instead"));
      }
    });
    sub<{ x: number; y: number }>("look-path", (p) => controller.emit("path", p));
    sub<{ area: LookRegion | null }>("look-release", async ({ area }) => {
      const heardP = stopRecording();
      if (area) {
        const pic = await picture(area);
        const heard = await heardP;
        if (!pic) {
          if (!session.board) window.setTimeout(close, 2500);
          return;
        }
        if (heard) void explain(heard);
        else openBox(area);
        return;
      }
      const heard = await heardP;
      if (heard) void explain(heard);
      else if (session.board) controller.emit("mode", { mode: "render" });
    });
    sub<{ question: string; area: LookRegion | null }>("look-demo", async ({ question, area }) => {
      log(`self-test received: ${question}`);
      if (area && !(await picture(area))) return;
      void explain(question);
    });
    sub<{ mode: LookMode; text?: string; region?: LookRegion }>("look-mode", (p) => controller.emit("mode", p));
    return () => {
      gone = true;
      offs.forEach((off) => off());
    };
  }, [controller, session, micOn, recorder, speaker, picture, explain, openBox, stopRecording, close]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [close]);

  const boxPlace = ask
    ? {
        left: Math.max(12, Math.min(ask.region.x, window.innerWidth - 392)),
        top: ask.region.y + ask.region.h + 12 > window.innerHeight - 90 ? Math.max(12, ask.region.y - 84) : ask.region.y + ask.region.h + 12,
      }
    : null;

  return (
    <>
      <LookLayer
        controller={controller}
        dracoPath="/draco/"
        onClose={close}
        onAskPart={(part, model) => void session.askPart(part, model)}
        onCardRect={(r) => void invoke("look_card_rect", { x: r.x, y: r.y, w: r.w, h: r.h }).catch(() => {})}
        onSceneStatus={(ok, why) => session.sceneStatus(ok, why)}
        onSnapshot={(data, code) => session.sceneSnapshot(data, code)}
        onLog={log}
      />
      {ask && boxPlace && (
        <div ref={box} className={`ask${busy ? " is-busy" : ""}`} style={boxPlace}>
          <input
            ref={input}
            value={question}
            placeholder="Ask about this"
            disabled={busy}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy) {
                speaker.unlock();
                void explain(question);
              }
            }}
          />
          <small>{micOn ? "Or hold ⌃⌥ again and say it. Esc closes." : "Enter asks. Esc closes."}</small>
        </div>
      )}
    </>
  );
}
