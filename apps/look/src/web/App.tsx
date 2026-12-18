import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LookController, LookSession, pathArea, type ExplainRequest, type Explained, type LookRegion, type ModelCaller } from "@heyclicky/look-engine";
import { LookLayer } from "@heyclicky/look-engine/react";
import { neverReadShare } from "../server/guard";
import { ApiError, getJson, hearOnServer, logLine, postJson, serverCaller, serverModelMaker, serverPictureMaker, serverReferences, type Status } from "./api";
import { Pair } from "./Pair";
import { areaInFrame, areaOnScreen, canShareScreen, captureScreen, cut, fitRect, frameOfBlob, frameOfJpeg, type Cut, type Frame } from "./picture";
import { sampleCaller } from "./sample";
import { Settings } from "./Settings";
import { canRecord, Recorder, Speaker } from "./voice";

/// Open HeyClicky in the browser. Ask about anything, or look at your screen
/// (or a photo), circle what you mean and ask: the explanation is drawn
/// over it by the same layer Smart Jelly draws over the screen. The flow
/// runs here; everything that needs a key runs on this computer's server.

/// A kept explanation comes back after a reload while its area would still
/// answer follow-ups (the engine keeps a circled area this long).
const RESTORE_MS = 300_000;

/// A circle not yet asked about: where it is on the window, in the
/// picture's pixels, and the cut-out to send.
interface Circled {
  region: { x: number; y: number; w: number; h: number };
  px: [number, number, number, number];
  cut: Cut;
}

interface KeptLook {
  at?: number;
  question: string;
  explained: Explained;
  screen?: { jpegBase64: string; width: number; height: number };
  area?: [number, number, number, number];
}

const isLocalPage = () => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(window.location.hostname);

/// Typing in a box, or pressing a button, is never a hold.
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

export function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const sample = params.get("sample") ?? "";
  const askId = useRef(params.get("ask"));
  const [paired, setPaired] = useState<boolean | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [view, setView] = useState<"home" | "settings">("home");
  const [frame, setFrame] = useState<Frame | null>(null);
  const [question, setQuestion] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [over, setOver] = useState(false);
  const controller = useMemo(() => new LookController(), []);
  const speaker = useMemo(() => new Speaker(), []);
  const recorder = useMemo(() => new Recorder(), []);
  const screen = useRef({ w: window.innerWidth, h: window.innerHeight });
  const refused = useRef(false);
  const circled = useRef<Circled | null>(null);
  const path = useRef<[number, number][]>([]);
  const circling = useRef<null | "mouse" | "space">(null);
  const lastError = useRef<string | null>(null);
  const restored = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const frameRef = useRef<Frame | null>(null);
  frameRef.current = frame;

  // Paired (always, on this computer), then what can be used.
  useEffect(() => {
    getJson<{ paired: boolean }>("/api/hello")
      .then((h) => setPaired(h.paired))
      // No server (the page alone, for the samples): nothing to pair with.
      .catch(() => setPaired(true));
  }, []);
  const refresh = useCallback(() => {
    getJson<Status>("/api/status")
      .then(setStatus)
      .catch((e) => {
        if (e instanceof ApiError && e.pair) setPaired(false);
      });
  }, []);
  useEffect(() => {
    if (paired) refresh();
  }, [paired, refresh]);

  const voiceOn = !sample && !!status?.voiceReady;
  const micOn = voiceOn && canRecord();
  const ready = !!sample || !!status;

  const session = useMemo(() => {
    if (!ready) return null;
    const sampled = sampleCaller(sample);
    const base = sampled ?? serverCaller;
    // A key that is not accepted is said plainly, once per question.
    const mark = (e: unknown) => {
      refused.current ||= (e as { status?: number })?.status === 401;
      return Promise.reject(e);
    };
    const model: ModelCaller = {
      json: (s, u, i, sig) => base.json(s, u, i, sig).catch(mark),
      text: (s, u, sig) => base.text(s, u, sig).catch(mark),
    };
    return new LookSession({
      model,
      emit: controller.emit,
      library: { baseUrl: "/models/" },
      makePicture: !sampled && status?.pictures ? serverPictureMaker : undefined,
      makeModel: !sampled && status?.models ? serverModelMaker : undefined,
      findReferences: sampled ? undefined : serverReferences,
      say: voiceOn ? (text, signal) => speaker.say(text, signal) : undefined,
      screen: screen.current,
      log: (t) => (sampled ? console.debug(t) : logLine(t)),
    });
    // Only what changes the session makes a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, sample, status?.pictures, status?.models, voiceOn, controller, speaker]);

  useEffect(() => () => session?.close(), [session]);

  // The next segments are fetched while one is said.
  useEffect(() => {
    const offRender = controller.on("render", (p) => voiceOn && speaker.prefetch((p.plan.segments ?? []).map((s) => s.say ?? "")));
    const offMode = controller.on("mode", (p) => {
      if (p.mode === "error") lastError.current = p.text ?? null;
    });
    return () => {
      offRender();
      offMode();
    };
  }, [controller, speaker, voiceOn]);

  useEffect(() => {
    const onResize = () => {
      screen.current.w = window.innerWidth;
      screen.current.h = window.innerHeight;
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const close = useCallback(() => {
    speaker.stop();
    session?.close();
  }, [session, speaker]);

  /// Keeps an explanation on this computer, so a follow-up works after a
  /// reload.
  const keep = (q: string, done: Explained, px?: [number, number, number, number]) => {
    if (sample) return;
    const f = frameRef.current;
    void postJson("/api/looks", { question: q, explained: done, picture: done.picture, screen: f && px ? { jpegBase64: f.jpegBase64, width: f.width, height: f.height } : undefined, area: f ? px : undefined }).catch(() => {});
  };

  /// The whole picture as the area, when nothing was circled.
  const wholeOf = (f: Frame): Circled => {
    const px: [number, number, number, number] = [0, 0, f.width, f.height];
    return { region: fitRect(f.width, f.height, screen.current.w, screen.current.h), px, cut: cut(f, px) };
  };

  /// Explains a question: about the area just circled, about the area still
  /// on screen (a follow-up), about the whole picture, or as a topic.
  const explain = async (asked: string): Promise<Explained | null> => {
    if (!session) {
      setNote("Open HeyClicky is still starting. Try again in a moment.");
      return null;
    }
    if (!sample && status && !status.thinks) {
      setNote("Nothing can think yet. Open Settings to add an AI key.");
      return null;
    }
    const f = frameRef.current;
    let c = circled.current;
    circled.current = null;
    if (f && !c && !session.board) c = wholeOf(f);
    const q = asked.trim() || (c ? "What is this?" : "");
    if (!q) {
      setNote(f ? "Circle what you mean, then ask." : "Ask a question, or add a picture.");
      return null;
    }
    const req: ExplainRequest = c && f
      ? { question: q, picture: c.cut, region: c.region, app: f.label ? `the window "${f.label}"` : "a picture they added" }
      : { question: q, topic: !f && !session.board };
    setNote(null);
    setBusy(true);
    refused.current = false;
    lastError.current = null;
    const done = await session.explain(req);
    setBusy(false);
    if (!done && refused.current) setNote("That AI key was not accepted. Check it in Settings.");
    if (done) keep(q, done, c?.px);
    return done;
  };

  const ask = () => {
    speaker.unlock();
    const q = question;
    setQuestion("");
    void explain(q);
  };

  // ---- voice ---------------------------------------------------------------------------

  const startRecording = async () => {
    if (!micOn) return;
    speaker.unlock();
    try {
      setRecording(true);
      await recorder.start();
    } catch {
      setRecording(false);
      setNote("The microphone isn't allowed. Allow it in your browser, or type your question.");
    }
  };

  /// The recording written down, then asked; null when nothing was said.
  const stopRecording = async (): Promise<string | null> => {
    if (!recorder.recording) return null;
    setRecording(false);
    const wav = await recorder.stop().catch(() => null);
    if (!wav) return null;
    try {
      const text = (await hearOnServer(wav, session?.recentNames ?? [])).trim();
      return text || null;
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Your question couldn't be heard. Try again, or type it.");
      return null;
    }
  };

  // ---- circling ----------------------------------------------------------------------------

  const addPoint = (x: number, y: number) => {
    const p = path.current;
    const last = p[p.length - 1];
    if (last && Math.abs(x - last[0]) + Math.abs(y - last[1]) < 2) return;
    p.push([x, y]);
    controller.emit("path", { x, y });
  };

  const startCircle = (kind: "mouse" | "space") => {
    circling.current = kind;
    path.current = [];
    controller.emit("mode", { mode: "circle" });
  };

  /// The circle ends: the area it went round is cut out and waits for its
  /// question. True when something was circled.
  const endCircle = (): boolean => {
    circling.current = null;
    const f = frameRef.current;
    const area = pathArea(path.current);
    path.current = [];
    const px = f && area ? areaInFrame({ x: area[0], y: area[1], w: area[2], h: area[3] }, f, screen.current.w, screen.current.h) : null;
    if (f && area && px) {
      const region = { x: area[0], y: area[1], w: area[2], h: area[3] };
      circled.current = { region, px, cut: cut(f, px) };
      controller.emit("mode", { mode: "listening", region });
      return true;
    }
    // Let go without circling: the board stays, and so does an
    // explanation still being worked out.
    if (session?.board) controller.emit("mode", { mode: "render" });
    else if (session?.busy) controller.emit("mode", { mode: "thinking" });
    else controller.emit("mode", { mode: "idle" });
    return false;
  };

  // Hold Space: circle with the mouse (no button needed) and ask out loud
  // while holding, as the hotkey did. Let go to see it explained.
  useEffect(() => {
    if (view !== "home") return;
    const down = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        close();
        return;
      }
      if (e.code !== "Space" || typing(e.target) || (e.target as HTMLElement | null)?.tagName === "BUTTON") return;
      // Nothing to circle and no voice: Space stays the page's own key.
      if (!frameRef.current && !micOn) return;
      e.preventDefault();
      if (e.repeat || circling.current === "space" || recorder.recording) return;
      speaker.unlock();
      if (frameRef.current) startCircle("space");
      void startRecording();
    };
    const up = async (e: KeyboardEvent) => {
      if (e.code !== "Space" || (circling.current !== "space" && !recorder.recording)) return;
      e.preventDefault();
      const wasCircling = circling.current === "space";
      const didCircle = wasCircling ? endCircle() : false;
      const heard = await stopRecording();
      if (heard) void explain(heard);
      else if (didCircle) input.current?.focus();
    };
    const move = (e: PointerEvent) => {
      if (circling.current === "space") addPoint(e.clientX, e.clientY);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("pointermove", move);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("pointermove", move);
    };
  });

  // ---- pictures ----------------------------------------------------------------------------

  const showFrame = (f: Frame | null) => {
    close();
    circled.current = null;
    setFrame((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return f;
    });
  };

  const lookAtScreen = async () => {
    speaker.unlock();
    setNote(null);
    try {
      const f = await captureScreen();
      const blocked = f.label ? neverReadShare(f.label) : null;
      if (blocked) {
        URL.revokeObjectURL(f.url);
        setNote(`${blocked} is one of the apps Jelly never reads.`);
        return;
      }
      showFrame(f);
    } catch (e) {
      if ((e as DOMException)?.name === "NotAllowedError") return;
      setNote("Jelly couldn't see your screen. Try again.");
    }
  };

  const takePicture = async (file: Blob) => {
    try {
      showFrame(await frameOfBlob(file));
      setNote(null);
    } catch {
      setNote("That picture could not be opened. Try another one.");
    }
  };

  // A picture pasted anywhere on the page.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
      if (file) void takePicture(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  // ---- after a reload, and questions from the terminal ---------------------------------------

  useEffect(() => {
    if (!session || restored.current || sample) return;
    restored.current = true;
    const id = askId.current;
    if (id) {
      askId.current = null;
      window.history.replaceState(null, "", window.location.pathname);
      void fromTerminal(id);
      return;
    }
    void getJson<KeptLook | null>("/api/looks/last")
      .then(async (kept) => {
        if (!kept?.at || Date.now() - kept.at > RESTORE_MS) return;
        let explained = kept.explained;
        if (kept.screen && kept.area) {
          const f = await frameOfJpeg(kept.screen.jpegBase64);
          setFrame(f);
          frameRef.current = f;
          const r = areaOnScreen(kept.area, f, screen.current.w, screen.current.h);
          const region: LookRegion = { ...explained.region, ...r };
          explained = { ...explained, region };
        }
        session.restore(explained);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  /// A question asked with `heyclicky ask`: explained here, and every
  /// segment sent back to the terminal as it is said.
  const fromTerminal = async (id: string) => {
    const post = (ev: Record<string, unknown>) => postJson(`/api/asks/${id}/events`, ev).catch(() => {});
    try {
      const a = await getJson<{ question: string; image?: { jpegBase64: string; width: number; height: number; mime?: string } }>(`/api/asks/${id}`);
      if (a.image) {
        const f = await frameOfJpeg(a.image.jpegBase64, a.image.mime);
        setFrame(f);
        frameRef.current = f;
      }
      const off = controller.on("seg", (p) => {
        if (p.say) void post({ say: p.say });
      });
      const done = await explain(a.question);
      off();
      if (done) void post({ done: true });
      else void post({ error: lastError.current ?? "That couldn't be explained just now. Try again." });
    } catch {
      void post({ error: "That couldn't be explained just now. Try again." });
    }
  };

  // ---- the screens ------------------------------------------------------------------------------

  if (paired === false) return <Pair onPaired={() => setPaired(true)} />;
  if (view === "settings" && status) {
    return (
      <Settings
        status={status}
        local={isLocalPage()}
        onChange={setStatus}
        onClose={() => {
          setView("home");
          refresh();
        }}
      />
    );
  }

  const mic = micOn && (
    <button
      type="button"
      className={`demo-button is-quiet app-mic${recording ? " is-on" : ""}`}
      aria-label="Hold to ask out loud"
      title="Hold to ask out loud"
      onPointerDown={(e) => {
        e.preventDefault();
        void startRecording();
      }}
      onPointerUp={async () => {
        const heard = await stopRecording();
        if (heard) void explain(heard);
      }}
      onPointerLeave={() => recorder.recording && void stopRecording().then((h) => h && void explain(h))}
    >
      {recording ? "Listening" : "Hold to talk"}
    </button>
  );

  const askRow = (placeholder: string, end?: ReactNode) => (
    <div className="demo-row">
      <input
        ref={input}
        className="demo-input"
        placeholder={placeholder}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !busy) ask();
        }}
      />
      {mic}
      <button type="button" className="demo-button" disabled={busy} onClick={ask}>
        {busy ? "Explaining" : "Explain"}
      </button>
      {end}
    </div>
  );

  const layer = (
    <LookLayer
      controller={controller}
      dracoPath="/draco/"
      onClose={close}
      onAskPart={(part, model) => void session?.askPart(part, model)}
      onSceneStatus={(ok, why) => session?.sceneStatus(ok, why)}
      onSnapshot={(data, code) => session?.sceneSnapshot(data, code)}
      onLog={(t) => (sample ? console.debug(t) : logLine(t))}
    />
  );

  // The layer stays the same element whichever screen is under it, so a
  // drawing survives moving between the question and the picture.
  const page = frame ? (
      <div className="app-pic">
        <img className="app-frame" src={frame.url} alt="" draggable={false} />
        <div
          className="app-surface"
          onPointerDown={(e) => {
            if (e.pointerType === "mouse" && e.button !== 0) return;
            speaker.unlock();
            e.currentTarget.setPointerCapture(e.pointerId);
            startCircle("mouse");
            addPoint(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => circling.current === "mouse" && addPoint(e.clientX, e.clientY)}
          onPointerUp={() => {
            if (circling.current === "mouse" && endCircle()) input.current?.focus();
          }}
          onPointerCancel={() => circling.current === "mouse" && endCircle()}
        />
        <div className="app-bar demo-card">
          {askRow(micOn ? "Circle what you mean, then ask or hold Space to talk" : "Circle what you mean, then ask", (
            <button type="button" className="demo-button is-quiet" onClick={() => showFrame(null)}>
              Done
            </button>
          ))}
          {note && <p className="demo-note">{note}</p>}
        </div>
      </div>
  ) : (
    <div className="demo">
      <header className="demo-top set-top">
        <div>
          <h1>Open HeyClicky</h1>
          <p>Ask about anything, or about something on your screen. Jelly explains it with a drawing or a 3D model.</p>
        </div>
        {status && (
          <button type="button" className="demo-button is-quiet" onClick={() => setView("settings")}>
            Settings
          </button>
        )}
      </header>

      {status && !status.thinks && !sample && (
        <section className="demo-card">
          <p className="demo-hint">Nothing can think yet. Open Settings to add an AI key, or install Claude Code or Codex and sign in.</p>
        </section>
      )}

      <section className="demo-card">
        <label className="demo-label" htmlFor="q">Your question</label>
        {askRow("How does a watch work?")}
        {note && <p className="demo-note">{note}</p>}
      </section>

      <section
        className={`demo-drop${over ? " is-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith("image/"));
          if (file) void takePicture(file);
        }}
      >
        <div className="app-start">
          {canShareScreen() && (
            <button type="button" className="demo-button" onClick={() => void lookAtScreen()}>
              Look at my screen
            </button>
          )}
          <label className="demo-button is-quiet app-photo">
            Take or pick a photo
            <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && void takePicture(e.target.files[0])} />
          </label>
          <span className="demo-hint">Or drop or paste a picture here. Then circle what you mean and ask.</span>
        </div>
      </section>
    </div>
  );

  return (
    <>
      {page}
      {layer}
    </>
  );
}
