import type { LookEmit, LookRegion, Rect, Reference, StagePin } from "./events";
import { fetchLibraryModel, LIBRARY, type LibraryModel } from "./models/library";
import { jsonIn, planOf, quotedIn, rememberNames, sameWords, unfence, type LooksLike, type Plan, type PlanAsset, type PlanJson } from "./plan";
import {
  askPartQuestion,
  explainPrompt,
  looksLikePicturePrompt,
  lookSystem,
  pictureBriefPrompt,
  pinsPrompt,
  reviewPrompt,
  reviewSystem,
  scenePrompt,
  sceneSystem,
  stagePicturePrompt,
  talkAnsweredPrompt,
} from "./prompts/compose";
import { PICTURE_BRIEF_SYSTEM, PIN_SYSTEM } from "./prompts/pictures";
import { TALK_ANSWERED_SYSTEM } from "./prompts/talk";
import type { ModelCaller, PictureMaker } from "./providers/types";

/// The explain flow: a question (and the picture of the circled area, when
/// there is one) becomes a plan, the plan's scene and real models are
/// made, the layer is told what to draw, and the segments are said one at
/// a time in step with it. A newer explanation (or closing) stops an older
/// one before it shows or says anything (live 2026-10-31: three calls
/// while a 3D scene was written, and one plan's words were spoken over
/// another's model).

/// A real 3D model made from a description, as GLB bytes, or null when it
/// cannot be had (the scene then shows a plain stand-in).
export type ModelMaker = (prompt: string, signal?: AbortSignal) => Promise<Uint8Array | null>;
/// Real reference pictures for "search" words and an encyclopedia "page".
export type ReferenceFinder = (search: string, page: string, max: number, signal?: AbortSignal) => Promise<Reference[]>;

export interface LookSessionOptions {
  model: ModelCaller;
  /// Where the layer hears what to draw (`LookController.emit`, or a
  /// function that sends events to another window).
  emit: LookEmit;
  /// Free library models: where the host serves the models/ folder.
  library?: { baseUrl: string; fetch?: typeof fetch; models?: readonly LibraryModel[] };
  /// Real models made from a description (Tripo on the person's key; see
  /// `tripoModelMaker`). Without it, only library models are real.
  makeModel?: ModelMaker;
  /// Pictures made from a description: the stage and "what it looks like".
  makePicture?: PictureMaker;
  /// Real reference pictures beside the drawing.
  findReferences?: ReferenceFinder;
  /// Says one segment out loud and resolves when it has been said; resolve
  /// false when it could not be said, and the drawing keeps its own pace.
  say?: (text: string, signal: AbortSignal) => Promise<boolean>;
  /// Lines for the host's log (never shown to a person).
  log?: (text: string) => void;
  /// Both kinds are on unless switched off.
  allow3d?: boolean;
  allowDrawn?: boolean;
  /// Look at the drawn scene and redraw it once when it falls short.
  review?: boolean;
  /// The layer's size, for placing a topic's board when nothing is circled.
  screen?: { w: number; h: number };
}

export interface ExplainRequest {
  question: string;
  /// The circled area's picture: JPEG, base64, its size in pixels ("mime"
  /// names another kind, such as a PNG given from the terminal).
  picture?: { jpegBase64: string; width: number; height: number; mime?: string };
  /// Where that area is on the layer, in layer points.
  region?: Rect;
  /// What the area was circled in ("Safari"), for the planner.
  app?: string;
  /// Nothing circled, even when an earlier area is still fresh.
  topic?: boolean;
  /// What a voice assistant already said before handing this over: when it
  /// was the answer itself, the drawing is shown without saying it twice.
  saidBefore?: string;
  signal?: AbortSignal;
}

/// One explanation as it was given, for the host to keep (a chat, a file).
export interface Explained {
  question: string;
  plan: Plan;
  region: LookRegion;
  picture?: ExplainRequest["picture"];
  app?: string;
  /// The 3D scene's code as it was drawn (written apart from the plan, or
  /// redrawn after its review), so a host can keep it with the plan.
  scene?: string | null;
}

/// A circled area answers questions for this long.
const REGION_FRESH_MS = 300_000;
const PLAN_MS = 90_000;
const ASSETS_MS = 95_000;

class Stopped extends Error {}

/// Waits `ms`, or less when stopped.
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done);
  });
}

/// The promise's value, or null after `ms`, when it fails, or when stopped.
async function within<T>(p: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | null> {
  let t: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  const late = new Promise<null>((r) => {
    t = setTimeout(() => r(null), ms);
    stop = () => r(null);
    signal?.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([p.catch(() => null), late]);
  } finally {
    clearTimeout(t);
    if (stop) signal?.removeEventListener("abort", stop);
  }
}

/// Base64 for bytes, in Node and in a browser.
export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function words(s: string): number {
  return s.split(/\s+/).filter((w) => w).length;
}

// ------------------------------------------------------------ single steps

/// Writes the 3D scene for a plan's model as code (real gears and pianos,
/// showing how the thing really works): the plan says what is said and
/// which parts light up and move; the scene is the real object, built and
/// animated to match. Null when it fails.
export async function writeScene(model: ModelCaller, question: string, plan: PlanJson, signal?: AbortSignal): Promise<string | null> {
  if (!plan.model?.parts) return null;
  try {
    const raw = await model.text(sceneSystem(), scenePrompt(question, plan), signal);
    const code = unfence(raw);
    return code.includes("kit.part") && code.length > 200 ? code : null;
  } catch {
    return null;
  }
}

/// The review: the scene's picture of itself, judged against what was
/// asked and how the real thing looks. A better scene when it fell short,
/// null when it looks right or the review could not run.
export async function reviewScene(
  model: ModelCaller,
  args: { question: string; plan: PlanJson; code: string; assetIds: string[]; snapshotJpegBase64: string },
  signal?: AbortSignal,
): Promise<{ good: boolean; problems: string[]; scene: string | null } | null> {
  let raw: string;
  try {
    raw = await model.json(reviewSystem(), reviewPrompt(args.question, args.plan, args.code, args.assetIds), { jpegBase64: args.snapshotJpegBase64 }, signal);
  } catch {
    return null;
  }
  const v = (jsonIn(raw) ?? {}) as { good?: unknown; problems?: unknown; scene?: unknown };
  const good = typeof v.good === "boolean" ? v.good : true;
  const problems = Array.isArray(v.problems) ? v.problems.filter((x): x is string => typeof x === "string") : [];
  const better = typeof v.scene === "string" ? unfence(v.scene) : "";
  return { good, problems, scene: !good && better.includes("kit.part") && better.length >= 200 ? better : null };
}

/// Where each named part is in a picture, found by a model that looks at
/// it: fractions of its width and height, or no place when it is not seen.
export async function locatePins(model: ModelCaller, jpegBase64: string, finds: { label: string; find: string }[], signal?: AbortSignal): Promise<StagePin[]> {
  if (!finds.length) return [];
  let raw: string;
  try {
    raw = await model.json(PIN_SYSTEM, pinsPrompt(finds), { jpegBase64 }, signal);
  } catch {
    return finds.map((f) => ({ label: f.label }));
  }
  const v = jsonIn(raw) as { pins?: unknown } | null;
  const found = (Array.isArray(v?.pins) ? v!.pins : []) as { label?: unknown; x?: unknown; y?: unknown }[];
  // The same part, however its label came back: exact, then by its words.
  const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
  return finds.map((f, i) => {
    const lw = wordsOf(f.label);
    const label = (p: { label?: unknown }) => (typeof p.label === "string" ? p.label : null);
    const hit =
      found.find((p) => label(p)?.trim().toLowerCase() === f.label.toLowerCase()) ??
      found.find((p) => {
        const l = label(p);
        if (l === null || !lw.length) return false;
        const w = wordsOf(l);
        return lw.filter((x) => w.includes(x)).length * 2 >= lw.length;
      }) ??
      (found.length === finds.length ? found[i] : undefined);
    // Fractions, or percentages when that is what came back.
    const coord = (k: "x" | "y") => {
      const x = hit?.[k];
      if (typeof x !== "number") return null;
      const v2 = x > 1 && x <= 100 ? x / 100 : x;
      return v2 >= 0 && v2 <= 1 ? v2 : null;
    };
    const x = coord("x");
    const y = coord("y");
    return x !== null && y !== null ? { label: f.label, x, y } : { label: f.label };
  });
}

/// A quick description of what it looks like, from the question alone, so
/// the picture is made while the explanation is planned. Null for an
/// abstract idea or when it could not be asked.
export async function pictureBrief(model: ModelCaller, question: string, signal?: AbortSignal): Promise<LooksLike | null> {
  try {
    const v = jsonIn(await model.json(PICTURE_BRIEF_SYSTEM, pictureBriefPrompt(question), undefined, signal)) as LooksLike | null;
    return v && typeof v.picture === "string" && v.picture.trim().length > 20 ? v : null;
  } catch {
    return null;
  }
}

/// Whether what a voice assistant said before handing a question over
/// already explained it. Null when it could not be asked.
export async function talkAlreadyAnswered(model: ModelCaller, question: string, said: string, signal?: AbortSignal): Promise<boolean | null> {
  try {
    const v = jsonIn(await model.json(TALK_ANSWERED_SYSTEM, talkAnsweredPrompt(question, said), undefined, signal)) as { answered?: unknown } | null;
    return typeof v?.answered === "boolean" ? v.answered : null;
  } catch {
    return null;
  }
}

/// The real models a scene asks for, made or fetched at once and waited
/// for (at most `ms`): base64 GLB by asset id. Missing ones are left out.
export async function resolveAssets(
  assets: PlanAsset[],
  opts: { library?: LookSessionOptions["library"]; makeModel?: ModelMaker; signal?: AbortSignal; ms?: number },
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await within(
    Promise.all(
      assets.map(async (a) => {
        let glb: Uint8Array | null = null;
        if ("library" in a) {
          if (opts.library) glb = await fetchLibraryModel(a.library, { baseUrl: opts.library.baseUrl, fetch: opts.library.fetch, signal: opts.signal });
        } else if (opts.makeModel) {
          glb = await opts.makeModel(a.prompt, opts.signal).catch(() => null);
        }
        if (glb) out[a.id] = bytesToBase64(glb);
      }),
    ),
    opts.ms ?? ASSETS_MS,
    opts.signal,
  );
  return out;
}

// ------------------------------------------------------------ the session

interface Area {
  region: LookRegion;
  picture?: ExplainRequest["picture"];
  app?: string;
  at: number;
}

/// One person's explanations, one at a time. The host feeds the layer's
/// answers back (`sceneStatus`, `sceneSnapshot`) and closes it (`close`).
export class LookSession {
  private opts: LookSessionOptions;
  /// The explanation running now, and what it is for.
  private current: { ctrl: AbortController; question: string; done: Promise<Explained | null> } | null = null;
  private area: Area | null = null;
  /// A board is on the screen (until closed): a follow-up knows what it
  /// said, and a circle on it goes deeper.
  private boardUp = false;
  private lastBoard: string | null = null;
  /// The last scene drawn (its model's title, code and parts): a follow-up
  /// about the same model reuses it instead of writing it again.
  private lastScene: { title: string; code: string; parts: string } | null = null;
  /// The layer's word on the scene it was given.
  private sceneState: "waiting" | "drawn" | "failed" = "waiting";
  /// Read through here: the layer changes it while the flow waits.
  private scene(): "waiting" | "drawn" | "failed" {
    return this.sceneState;
  }
  private snapshot: { code: string; jpegBase64: string } | null = null;
  private backdrop = false;
  /// The early picture, for the explanation it was made for.
  private early: { ctrl: AbortController; started?: boolean; bytes?: string } | null = null;
  /// Stage pictures ready, by id.
  private stageReady = new Set<string>();
  private names: string[] = [];

  constructor(opts: LookSessionOptions) {
    this.opts = opts;
  }

  /// Proper names just drawn, newest first: words a voice host's listener
  /// should expect next.
  get recentNames(): string[] {
    return [...this.names];
  }

  /// An explanation is being worked out or said.
  get busy(): boolean {
    return !!this.current;
  }

  /// What is drawn now ("title: what was said"), or null.
  get board(): string | null {
    return this.boardUp ? this.lastBoard : null;
  }

  private log(text: string) {
    this.opts.log?.(text.slice(0, 600));
  }

  /// The layer drew the scene, or could not (then the parts model shows).
  sceneStatus(ok: boolean, why = "") {
    this.log(`[look] scene ${ok ? "drawn" : `failed: ${why}`}`);
    this.sceneState = ok ? "drawn" : "failed";
  }

  /// The scene's own picture of itself, a moment after it was drawn (a
  /// data: URL or plain base64), with the code it was drawn from.
  sceneSnapshot(data: string, code: string) {
    const b64 = data.includes(",") ? data.slice(data.indexOf(",") + 1) : data;
    this.snapshot = { code, jpegBase64: b64 };
  }

  /// Puts the layer away and forgets the drawing (not the circled area,
  /// which follow-ups reuse while it is fresh). Whatever was being worked
  /// out or said stops with it.
  close() {
    this.current?.ctrl.abort();
    this.current = null;
    this.early?.ctrl.abort();
    this.early = null;
    this.boardUp = false;
    this.opts.emit("mode", { mode: "idle" });
  }

  /// An explanation kept by the host (a file, after a reload) put back:
  /// its area and board are what a follow-up builds on, as if it had just
  /// been said, and its drawing is shown again without being said. Scene
  /// code kept with the plan is reused for a follow-up about the same model.
  restore(kept: Explained, opts: { show?: boolean } = {}) {
    this.current?.ctrl.abort();
    this.current = null;
    const region = kept.region;
    this.area = { region, picture: kept.picture, app: kept.app, at: Date.now() };
    this.boardUp = true;
    this.lastBoard = `${kept.plan.title}: ${kept.plan.say}`;
    const title = kept.plan.json.model?.title ?? "";
    const drawn = kept.scene ?? kept.plan.scene;
    const code = typeof drawn === "string" && drawn.includes("kit.part") ? drawn : null;
    const parts = (kept.plan.json.model?.parts ?? []).map((p) => `${p.id ?? ""} "${p.name ?? ""}"`).join(", ");
    this.lastScene = kept.plan.model && code ? { title, code, parts } : null;
    if (opts.show === false) return;
    const emit = this.opts.emit;
    // The scene first, so the quick parts model never flashes up before it.
    if (this.lastScene) {
      this.sceneState = "waiting";
      emit("scene", { title, code: this.lastScene.code, assets: {}, backdrop: false });
    }
    emit("render", { plan: kept.plan.json, region });
    const n = kept.plan.json.segments?.length ?? 0;
    if (n) emit("seg", { i: n - 1 });
    emit("seg", { i: n, done: true });
  }

  /// A part of the 3D model or a stage label was clicked: explained, going
  /// deeper from what is on the screen.
  askPart(part: string, model: string): Promise<Explained | null> {
    this.log(`[look] asked about the ${part} of the ${model}`);
    return this.explain({ question: askPartQuestion(part, model) });
  }

  /// Explains the question: over the given picture, over the area still on
  /// screen (a follow-up), or as a topic when nothing is circled. Resolves
  /// when it has been said (null when replaced, closed or failed). The
  /// same question again while it is worked out is the same explanation.
  explain(req: ExplainRequest): Promise<Explained | null> {
    const question = req.question.trim();
    if (this.current && sameWords(this.current.question, question)) return this.current.done;
    if (this.current) {
      this.log("[look] a new question replaces the one being worked out");
      this.current.ctrl.abort();
    }
    const ctrl = new AbortController();
    if (req.signal) {
      if (req.signal.aborted) ctrl.abort();
      else req.signal.addEventListener("abort", () => ctrl.abort(), { once: true });
    }
    const done = this.run({ ...req, question }, ctrl.signal)
      .catch((e) => {
        if (!(e instanceof Stopped)) this.log(`[look] explanation failed: ${String(e).slice(0, 200)}`);
        return null;
      })
      .finally(() => {
        if (this.current?.ctrl === ctrl) this.current = null;
      });
    this.current = { ctrl, question, done };
    return done;
  }

  /// The area this explanation is about: the new picture, the area still on
  /// screen (only while its board is up, or just after it was given), or a
  /// topic in the middle of the screen.
  private areaFor(req: ExplainRequest): Area {
    if (req.picture) {
      const r = req.region ?? { x: 0, y: 0, w: req.picture.width, h: req.picture.height };
      return { region: { ...r, img_w: req.picture.width, img_h: req.picture.height, topic: false }, picture: req.picture, app: req.app, at: Date.now() };
    }
    const kept = this.area;
    if (!req.topic && kept && !kept.region.topic && Date.now() - kept.at < REGION_FRESH_MS && (this.boardUp || Date.now() - kept.at < 20_000)) return kept;
    const { w, h } = this.opts.screen ?? { w: 1512, h: 982 };
    return { region: { x: w * 0.3, y: h * 0.2, w: w * 0.4, h: h * 0.3, img_w: 0, img_h: 0, topic: true }, at: Date.now() };
  }

  private async run(req: ExplainRequest, signal: AbortSignal): Promise<Explained | null> {
    const o = this.opts;
    const emit = o.emit;
    const alive = () => !signal.aborted;
    const check = () => {
      if (!alive()) throw new Stopped();
    };
    const allow3d = o.allow3d !== false;
    const allowDrawn = o.allowDrawn !== false;
    if (!allow3d && !allowDrawn) return null;
    const question = req.question;
    const area = this.areaFor(req);
    this.area = area;
    const region = area.region;
    const topic = !!region.topic;
    const started = Date.now();
    emit("mode", { mode: "thinking", region: { x: region.x, y: region.y, w: region.w, h: region.h, topic } });

    // Did a voice assistant already give this answer itself? Read, not
    // counted (word counts silenced a 15-word "bringing it up" and let real
    // answers through), and asked while the plan is written, so no wait.
    const said = req.saidBefore ?? "";
    const answeredP: Promise<boolean | null> = words(said) >= 8 ? talkAlreadyAnswered(o.model, question, said, signal) : Promise.resolve(false);

    const earlier = this.boardUp ? this.lastBoard : null;
    const prompt = explainPrompt({
      question,
      topic,
      app: area.app ?? "the screen",
      imgW: region.img_w,
      imgH: region.img_h,
      allow3d,
      allowDrawn,
      previousBoard: earlier,
      previousScene: earlier && this.lastScene ? { title: this.lastScene.title, parts: this.lastScene.parts } : null,
    });

    // The picture of what it looks like starts now, beside the plan: made
    // from the plan, it arrived after the explanation was over (live
    // 2026-11-04: a picture at 41 s, speech done at 37 s).
    this.early?.ctrl.abort();
    this.early = null;
    const earlyPicture = topic && !!o.makePicture;
    if (earlyPicture) {
      const early: { ctrl: AbortController; started?: boolean; bytes?: string } = { ctrl: new AbortController() };
      signal.addEventListener("abort", () => early.ctrl.abort(), { once: true });
      this.early = early;
      void pictureBrief(o.model, question, early.ctrl.signal).then((ll) => {
        if (ll && alive() && this.early === early) {
          early.started = true;
          this.looksLike(ll, true, signal, early);
        }
        else if (this.early === early) this.early = null;
      });
    }

    // A plan is back within a minute and a half or not at all.
    const raw = await within(o.model.json(lookSystem(o.library?.models ?? LIBRARY), prompt, area.picture ? { jpegBase64: area.picture.jpegBase64, mime: area.picture.mime } : undefined, signal), PLAN_MS, signal);
    if (!alive()) {
      this.log("[look] explanation replaced or closed while it was worked out");
      return null;
    }
    const plan = raw ? planOf(raw, o.library?.models ?? LIBRARY) : null;
    // Space or a sky behind the subject only when their own words asked
    // for it, quoted from the question (asked for a black hole only, they
    // get no space around it).
    this.backdrop = typeof plan?.json.backdrop === "string" && quotedIn(plan.json.backdrop, question);
    if (!plan) {
      this.log(`[look] no plan after ${Date.now() - started} ms`);
      emit("mode", { mode: "error", text: "I couldn't work that out just now. Try asking again." });
      return null;
    }
    // What a switched-off kind sent anyway is dropped.
    if (!allow3d && plan.model) {
      plan.model = false;
      plan.scene = null;
      plan.assets = [];
      delete plan.json.model;
    }
    if (!allowDrawn && (plan.card || plan.stage)) {
      plan.card = false;
      plan.stage = false;
      delete plan.json.card;
      delete plan.json.stage;
    }
    if (!allowDrawn && !plan.model) {
      this.log("[look] the plan needed a drawing, and drawings are switched off");
      emit("mode", { mode: "error", text: "That one needs a drawing, and drawings are switched off." });
      return null;
    }
    // What it looks like, beside the explanation: a picture made to look
    // like it does in its source, and real stills found for it. Unless the
    // early brief already started it.
    const startedEarly = earlyPicture && !!this.early?.started;
    const ll = plan.json.looks_like;
    if (plan.stage) {
      // The stage makes its own pictures; the references still come.
      if (ll && !startedEarly) this.looksLike(ll, false, signal);
    } else if (ll && !startedEarly && typeof ll.picture === "string" && ll.picture.trim()) {
      this.looksLike(ll, true, signal);
    }
    this.names = rememberNames(this.names, `${question} ${plan.title} ${plan.json.model?.title ?? ""}`);
    this.log(`[look] plan in ${Date.now() - started} ms: ${plan.segments} segment(s), ${words(plan.say)} words, card ${plan.card}, 3D ${plan.model}, stage ${plan.stage}, scene ${plan.scene === "keep" ? "kept" : plan.scene ? `${plan.scene.split("\n").length} lines` : "none"}`);
    const regionJson: LookRegion = { x: region.x, y: region.y, w: region.w, h: region.h, img_w: region.img_w, img_h: region.img_h, topic };
    let stagePics: string[] = [];

    if (plan.stage) {
      stagePics = this.startStage(plan, signal);
      this.boardUp = true;
      this.lastBoard = `${plan.title}: ${plan.say}`;
      this.lastScene = null;
      emit("render", { plan: plan.json, region: regionJson });
      // Nothing is said before its picture is up.
      if (stagePics[0]) {
        const waited = Date.now();
        while (!this.stageReady.has(stagePics[0]) && Date.now() - waited < 70_000 && alive()) await sleep(150, signal);
        this.log(`[look] stage on screen ${Date.now() - started} ms after the question`);
      }
    } else if (plan.model) {
      // The 3D scene: written with the plan, kept from the one on screen,
      // or (when the plan came without one) written now.
      const title = plan.json.model?.title ?? "";
      const parts = (plan.json.model?.parts ?? []).map((p) => `${p.id ?? ""} "${p.name ?? ""}"`).join(", ");
      const kept = this.lastScene && this.lastScene.title === title ? this.lastScene.code : null;
      let code: string | null = plan.scene === "keep" ? kept : plan.scene && plan.scene.includes("kit.part") ? plan.scene : null;
      code = code ?? kept;
      if (!code) {
        emit("scene", { building: true });
        code = await writeScene(o.model, question, plan.json, signal);
        emit("scene", { building: false });
        if (code) this.log(`[look] scene written: ${code.split("\n").length} lines`);
      }
      check();
      // Real models the scene asks for, made at once and waited for (at
      // most a minute and a half): what is said must be on screen.
      let assets: Record<string, string> = {};
      if (code && plan.assets.length) {
        emit("scene", { building: true });
        assets = await resolveAssets(plan.assets, { library: o.library, makeModel: o.makeModel, signal });
        emit("scene", { building: false });
        this.log(`[look] ${Object.keys(assets).length} of ${plan.assets.length} model(s) ready ${Date.now() - started} ms after the question`);
      }
      check();
      this.sceneState = "waiting";
      // The scene first, so the quick parts model never flashes up before it.
      if (code) emit("scene", { title, code, assets, backdrop: this.backdrop });
      this.boardUp = true;
      this.lastBoard = `${plan.title}: ${plan.say}`;
      emit("render", { plan: plan.json, region: regionJson });
      // Nothing is said before it is on the screen: the scene says it is
      // drawn, or failed (then the parts model shows instead).
      if (code) {
        const waited = Date.now();
        const limit = plan.assets.length ? 25_000 : 14_000;
        while (this.scene() === "waiting" && Date.now() - waited < limit && alive()) await sleep(80, signal);
        const ok = this.scene() === "drawn";
        this.log(`[look] scene ${ok ? "on screen" : "not drawn, parts model instead,"} ${Date.now() - started} ms after the question`);
        if (ok && o.review !== false) void this.review(signal, question, plan.json, title, code, assets);
        this.lastScene = ok ? { title, code, parts } : null;
      } else {
        this.lastScene = null;
      }
    } else {
      this.boardUp = true;
      this.lastBoard = `${plan.title}: ${plan.say}`;
      this.lastScene = null;
      emit("render", { plan: plan.json, region: regionJson });
    }
    check();

    // One part at a time: the layer moves the pointer, draws that part's
    // marks and builds its board items as the part is said, never on a
    // guessed clock. Already answered by the voice assistant (more than a
    // "looking" line): drawn without saying it all again (live 2026-10-30:
    // the same answer heard twice).
    const answered = (await within(answeredP, 3_000)) ?? false;
    if (answered) this.log("[look] already answered; drawing without speaking");
    this.log(`[look] speaking starts ${Date.now() - started} ms after the question`);
    const says = (plan.json.segments ?? []).map((s) => (typeof s?.say === "string" ? s.say.trim() : ""));
    for (let i = 0; i < says.length; i++) {
      check();
      // A step said over a picture still being made waits for it.
      const pic = stagePics[i];
      if (pic) {
        const waited = Date.now();
        while (!this.stageReady.has(pic) && Date.now() - waited < 30_000 && alive()) await sleep(150, signal);
      }
      check();
      emit("seg", { i, say: says[i] });
      const spoken = !says[i] || answered || !o.say ? false : await o.say(says[i], signal).catch(() => false);
      if (!spoken) {
        // No voice to speak in: the drawing keeps its pace.
        await sleep(Math.max(1.6, words(says[i]) / 2.6) * 1000, signal);
      }
    }
    check();
    emit("seg", { i: says.length, done: true });
    this.log(`[look] explanation said in ${Date.now() - started} ms`);
    return { question, plan, region: regionJson, picture: area.picture, app: area.app, scene: plan.model ? this.lastScene?.code ?? null : null };
  }

  /// Looks at the scene it drew and makes it right, so an unusual ask does
  /// not get a poor drawing; when it falls short, the scene is rewritten
  /// once and drawn again. A rewrite that fails to draw gives the first
  /// scene back.
  private async review(signal: AbortSignal, question: string, plan: PlanJson, title: string, code: string, assets: Record<string, string>) {
    const alive = () => !signal.aborted;
    const t = Date.now();
    let jpeg: string | null = null;
    while (alive()) {
      if (this.snapshot?.code === code) {
        jpeg = this.snapshot.jpegBase64;
        this.snapshot = null;
        break;
      }
      if (Date.now() - t > 10_000) break;
      await sleep(150, signal);
    }
    if (!jpeg) {
      this.log("[look] scene not reviewed: no picture of it");
      return;
    }
    const started = Date.now();
    const v = await reviewScene(this.opts.model, { question, plan, code, assetIds: Object.keys(assets), snapshotJpegBase64: jpeg }, signal);
    if (!v) {
      this.log("[look] scene review could not run");
      return;
    }
    this.log(`[look] scene reviewed in ${Date.now() - started} ms: ${v.good ? "looks right" : "redrawing"}${v.problems.length ? ` (${v.problems.join("; ")})` : ""}`);
    const better = v.scene;
    if (v.good || !better || !alive()) return;
    if (this.lastScene && this.lastScene.title !== title) return;
    this.sceneState = "waiting";
    this.opts.emit("scene", { title, code: better, assets, backdrop: this.backdrop });
    const waited = Date.now();
    while (this.scene() === "waiting" && Date.now() - waited < 16_000 && alive()) await sleep(80, signal);
    if (this.scene() === "drawn") {
      this.log(`[look] better scene on screen (${better.split("\n").length} lines)`);
      if (this.lastScene) this.lastScene.code = better;
    } else if (alive()) {
      this.log("[look] the better scene did not draw; the first one is back");
      this.sceneState = "waiting";
      this.opts.emit("scene", { title, code, assets, backdrop: this.backdrop });
    }
  }

  /// The picture of what it looks like and real references for it, each
  /// shown the moment it is ready, for this explanation only.
  private looksLike(ll: LooksLike, withPicture: boolean, signal: AbortSignal, early?: { ctrl: AbortController; started?: boolean; bytes?: string }) {
    const o = this.opts;
    const text = (k: keyof LooksLike) => (typeof ll[k] === "string" ? (ll[k] as string).trim() : "");
    const [picture, search, page] = [text("picture"), text("search"), text("page")];
    if (o.findReferences && (search || page)) {
      void o.findReferences(search, page, 3, signal).then(
        (found) => {
          this.log(`[look] ${found.length} real reference(s) for "${search}"`);
          if (!signal.aborted && found.length) o.emit("refs", { refs: found });
        },
        () => {},
      );
    }
    if (!withPicture || !picture || !o.makePicture) {
      if (early && this.early === early) this.early = null;
      return;
    }
    o.emit("picture", { making: true });
    const started = Date.now();
    void o.makePicture(looksLikePicturePrompt(picture), signal).then(
      (made) => {
        if (signal.aborted) return;
        if (early) early.bytes = made.jpegBase64;
        this.log(`[look] picture of what it looks like in ${Date.now() - started} ms`);
        o.emit("picture", { src: `data:${made.mime ?? "image/jpeg"};base64,${made.jpegBase64}`, caption: made.caption ?? "What it looks like, made by Jelly" });
      },
      (why) => {
        this.log(`[look] no picture of what it looks like: ${String(why).slice(0, 200)}`);
        if (early && this.early === early) this.early = null;
        if (!signal.aborted) o.emit("picture", { making: false });
      },
    );
  }

  /// Starts the stage: the realistic picture is the board, and labels are
  /// pinned on the real parts as they are said. Each picture is made (the
  /// early one reused for a single picture), its parts are found in it,
  /// and it is sent to the layer the moment it is ready. Returns the
  /// picture id each segment is said over.
  private startStage(plan: Plan, signal: AbortSignal): string[] {
    const o = this.opts;
    const v = plan.json;
    const str = (x: unknown) => (typeof x === "string" ? x.trim() : "");
    const pictures = (v.stage?.pictures ?? []).filter((p) => str(p?.picture).length > 20).slice(0, 5);
    const ids = pictures.map((p, i) => str(p.id) || `p${i + 1}`);
    const segs = v.segments ?? [];
    const segPics = segs.map((s) => {
      const p = str(s.picture);
      return ids.includes(p) ? p : ids[0];
    });
    const pinsOf = (s: (typeof segs)[number]) =>
      (Array.isArray(s.pins) ? s.pins : [])
        .map((p) => ({ label: str(p?.label), find: str(p?.find) }))
        .filter((p) => p.label)
        .slice(0, 3);
    o.emit("stage", {
      title: plan.title,
      timeline: ids.length > 1,
      pictures: pictures.map((p, i) => ({ id: ids[i], era: str(p.era), caption: str(p.caption) })),
      steps: segs.map((s, i) => ({ picture: segPics[i], pins: pinsOf(s).map((p) => p.label) })),
    });
    this.stageReady = new Set();
    const ready = this.stageReady;
    pictures.forEach((p, i) => {
      const id = ids[i];
      const finds = segs.flatMap((s, k) => (segPics[k] === id ? pinsOf(s) : []));
      const single = ids.length === 1 && i === 0;
      void (async () => {
        const started = Date.now();
        // The early picture, when this is the only one and it is on its way.
        let bytes: string | null = null;
        if (single) {
          while (!signal.aborted && this.early?.started && Date.now() - started < 40_000) {
            if (this.early.bytes) {
              bytes = this.early.bytes;
              break;
            }
            await sleep(250, signal);
          }
        }
        let made: string | null = bytes;
        let why = "no picture maker";
        if (!made && o.makePicture) {
          try {
            made = (await o.makePicture(stagePicturePrompt(str(p.picture)), signal)).jpegBase64;
          } catch (e) {
            why = String(e).slice(0, 200);
          }
        }
        if (signal.aborted) return;
        if (made) {
          const pins = await locatePins(o.model, made, finds, signal);
          if (signal.aborted) return;
          this.log(`[look] stage picture ${id} ready in ${Date.now() - started} ms, ${pins.filter((x) => typeof x.x === "number").length} of ${finds.length} part(s) found`);
          o.emit("stagePicture", { id, src: `data:image/jpeg;base64,${made}`, pins });
        } else {
          this.log(`[look] stage picture ${id} not made: ${why}`);
          o.emit("stagePicture", { id, failed: true });
        }
        ready.add(id);
      })();
    });
    return segPics;
  }
}
