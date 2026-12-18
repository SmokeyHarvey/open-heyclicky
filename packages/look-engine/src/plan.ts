import { LIBRARY, type LibraryModel } from "./models/library";

/// The drawing plan the planner sends back (see LOOK_SYSTEM): what is said
/// one segment at a time, where it points on the picture, and one visual:
/// a board ("card"), a 3D model ("model", with its scene written as code)
/// or a stage of realistic pictures ("stage").

/// A mark on the picture, in the PICTURE's pixels: [x, y, w, h] from the
/// top-left.
export interface Mark { kind: "circle" | "underline" | "arrow" | "box"; box: [number, number, number, number] }

/// How a part moves while a sentence is said, as it really does: "spin"
/// (turns at its own speed), "tick" (one step a second, a second hand),
/// "morse" (short and long jerks spelling "pattern"), "swing" (back and
/// forth, a balance wheel or pendulum), "slide" (to and fro along its
/// "dir", a piston), "pulse" (beats, a heart). Turning moves turn the part
/// about its own axis, or its pivot for an arm.
export interface Move3D { part: string; kind: "spin" | "tick" | "morse" | "swing" | "slide" | "pulse"; speed?: number; amount?: number; pattern?: string }

/// A stage pin: a part named in a segment, and where it is in the picture
/// in words ("find"), for `locatePins`.
export interface PlanPin { label: string; find?: string }

/// One spoken step. "moves", "apart" and "view": how the 3D model moves,
/// opens and turns while this sentence is said, so a part moves when Jelly
/// says it does. "picture" and "pins": the stage picture it is said over
/// and the parts it names there.
export interface Segment {
  say: string;
  marks?: Mark[];
  show?: string[];
  moves?: Move3D[];
  apart?: boolean;
  view?: number[];
  picture?: string;
  pins?: PlanPin[];
}

export type Tone = "in" | "out" | "good" | "plain";
/// One piece of a board row.
export type Part =
  | { chips: string[]; tone?: Tone }
  | { box: string; tone?: Tone }
  | { icon: string }
  | { text: string }
  | { arrow: true };
export type SketchTone = "in" | "out" | "good" | "warm" | "plain" | "none";
/// A sketch shape on the 100 x 60 grid; "at" is the segment it is drawn on.
export type Shape =
  | { type: "path"; d: string; tone?: SketchTone; at?: number }
  | { type: "poly"; points: [number, number][]; tone?: SketchTone; at?: number }
  | { type: "rect"; x: number; y: number; w: number; h: number; tone?: SketchTone; at?: number }
  | { type: "ellipse"; cx: number; cy: number; rx: number; ry: number; tone?: SketchTone; at?: number }
  | { type: "line"; points: [number, number][]; at?: number }
  | { type: "arrow"; from: [number, number]; to: [number, number]; tone?: SketchTone; at?: number }
  | { type: "label"; x: number; y: number; text: string; to?: [number, number]; at?: number };
/// A board item, shown with the segment whose "show" names its id.
export type Item =
  | { id: string; kind: "sketch"; view?: string; shapes: Shape[]; caption?: string }
  | { id: string; kind: "row"; n?: number; label?: string; parts: Part[]; loop?: boolean; caption?: string }
  | { id: string; kind: "pair"; left: string; right: string; left_label?: string; right_label?: string; caption?: string }
  | { id: string; kind: "flow"; steps: string[] }
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "bullets"; items: string[] };
export interface Card { title: string; subtitle?: string; items: Item[] }

/// One part of the quick 3D model, built from ready-made pieces.
export interface Part3D {
  id: string;
  name: string;
  shape: string;
  size?: number[];
  pos?: number[];
  axis?: "x" | "y" | "z";
  rot?: number[];
  color?: string;
  material?: string;
  count?: number;
  spin?: boolean;
  speed?: number;
  apart?: number[];
  cut?: boolean;
  /// lathe: the side profile turned around the axis, as [radius, along] pairs.
  profile?: number[][];
  /// Points the part this way (arrows: where the flow or force goes).
  dir?: number[];
  /// Adds its mirror twin across the middle on this axis.
  mirror?: "x" | "y" | "z";
  /// Evenly spaced copies (stages, ribs, teeth).
  repeat?: { count?: number; step?: number[] };
  /// Copies turned evenly around an axis through "center" (spokes, bolts,
  /// blades, petals, teeth).
  around?: { count?: number; axis?: "x" | "y" | "z"; center?: number[] };
  /// extrude: a flat outline [x, y] pairs, given thickness (wings, fins).
  outline?: number[][];
  depth?: number;
  /// extrude: which plane the outline lies in. "top": [x, z] pairs, thin in
  /// y (wings, floors); "side": [x, y], thin in z (fins, panels); "front":
  /// [z, y], thin in x (bulkheads). With a plane the part is never turned
  /// by "axis" (a wing laid flat came out standing up).
  plane?: "top" | "side" | "front";
  /// hull: a body lofted through cross-sections, nose to tail, as
  /// [x, half width, half height, centre height] (fuselage, car, boat,
  /// fish, torso).
  stations?: number[][];
  section?: "round" | "chine" | "box";
  /// flow: a curved arrow through these [x, y, z] points (air into an
  /// intake, blood through a heart, current round a loop).
  path?: number[][];
  /// arm: degrees clockwise from 12 o'clock, seen from its axis.
  angle?: number;
}
/// "view": the direction from the object to the viewer (a watch lying face
/// up is seen from above, [0.25, 1, 0.55]); a three-quarter view otherwise.
export interface Model3D { title: string; parts: Part3D[]; view?: number[] }

/// The stage: realistic pictures as the board, labels pinned on them.
export interface StagePlanPicture { id?: string; era?: string; caption?: string; picture: string }
export interface StagePlan { pictures: StagePlanPicture[] }

/// What it really looks like: a brief for an image maker, words for a free
/// photo library, and an encyclopedia page.
export interface LooksLike { picture?: string; search?: string; page?: string }

/// The plan as it travels to the layer (the scene and assets taken out).
export interface PlanJson {
  segments: Segment[];
  card?: Card | null;
  model?: Model3D | null;
  stage?: StagePlan | null;
  title?: string;
  looks_like?: LooksLike;
  /// Their own words asking for what is around the subject (space, a sky).
  backdrop?: string;
  [key: string]: unknown;
}

/// A real model the scene asks for: a free library model by name, or a
/// description to be made.
export type PlanAsset = { id: string; library: string } | { id: string; prompt: string };

export interface Plan {
  json: PlanJson;
  /// The 3D scene's code, written with the plan, or "keep".
  scene: string | null;
  /// Real models the scene asks for (people, vehicles...), at most three.
  assets: PlanAsset[];
  say: string;
  title: string;
  segments: number;
  card: boolean;
  model: boolean;
  /// The picture is the stage.
  stage: boolean;
}

/// Model text with its em and en dashes turned into what a person would
/// write: a comma, a hyphen between numbers, or nothing after a stop.
export function plainDashes(s: string): string {
  if (!/[\u2014\u2013]/.test(s)) return s;
  const chars = Array.from(s);
  let out = "";
  let i = 0;
  const ws = (c: string | undefined) => c !== undefined && /\s/.test(c);
  while (i < chars.length) {
    const c = chars[i];
    if (c !== "\u2014" && c !== "\u2013") {
      out += c;
      i++;
      continue;
    }
    const tight = i > 0 && !ws(chars[i - 1]) && chars[i + 1] !== undefined && !ws(chars[i + 1]);
    const trimmed = out.trimEnd();
    const prev = trimmed.length ? Array.from(trimmed).at(-1) : undefined;
    const next = chars.slice(i + 1).find((n) => !ws(n));
    if (c === "\u2013" && tight && prev !== undefined && /[0-9]/.test(prev) && next !== undefined && /[0-9]/.test(next)) {
      out += "-";
      i++;
      continue;
    }
    while (out.endsWith(" ")) out = out.slice(0, -1);
    if (prev === undefined) {
      /* nothing before it */
    } else if ([",", ":", ";", ".", "(", '"'].includes(prev)) out += " ";
    else if (next !== undefined) out += ", ";
    i++;
    while (i < chars.length && ws(chars[i])) i++;
  }
  return out;
}

/// The drawing plan, checked: at least one segment with words. Null when
/// the answer is not a plan.
export function planOf(raw: string, library: readonly LibraryModel[] = LIBRARY): Plan | null {
  const t = raw.trim().replace(/^```json/, "").replace(/^```/, "").replace(/```$/, "").trim();
  let v: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(t);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    v = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  // The scene travels on its own (it is code, and the layer gets it
  // before the plan).
  const sceneRaw = v.scene;
  delete v.scene;
  const scene = typeof sceneRaw === "string" && sceneRaw.trim() ? sceneRaw.trim() : null;
  const assetsRaw = v.assets;
  delete v.assets;
  const assets: PlanAsset[] = (Array.isArray(assetsRaw) ? assetsRaw : [])
    .map((a): PlanAsset | null => {
      if (!a || typeof a !== "object") return null;
      const o = a as Record<string, unknown>;
      if (typeof o.id !== "string") return null;
      const id = o.id.trim();
      // A free library model by name, or a description to be made.
      const name = typeof o.model === "string" ? o.model.trim() : "";
      if (name && library.some((m) => m.name === name)) return { id, library: name };
      if (typeof o.prompt !== "string") return null;
      return { id, prompt: o.prompt.trim() };
    })
    .filter((a): a is PlanAsset => !!a && !!a.id && ("library" in a ? !!a.library : !!a.prompt))
    .slice(0, 3);
  const segs = v.segments;
  if (!Array.isArray(segs)) return null;
  const say = segs
    .map((s) => (s && typeof s === "object" && typeof (s as { say?: unknown }).say === "string" ? ((s as { say: string }).say).trim() : ""))
    .filter((s) => s);
  if (!say.length) return null;
  const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  const model = v.model;
  const stage = v.stage;
  return {
    say: plainDashes(say.join(" ")),
    title: Array.from(typeof v.title === "string" ? v.title : "Explained on your screen").slice(0, 60).join(""),
    segments: say.length,
    card: obj(v.card),
    model: obj(model) && Array.isArray(model.parts) && model.parts.length > 0,
    stage: obj(stage) && Array.isArray(stage.pictures) && stage.pictures.some((x) => obj(x) && typeof x.picture === "string" && x.picture.trim().length > 20),
    scene,
    assets,
    json: v as PlanJson,
  };
}

/// `quote` really is in `question`: the same words in the same order,
/// ignoring case and punctuation (space behind the subject only from their
/// own words).
export function quotedIn(quote: string, question: string): boolean {
  const plain = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w).join(" ");
  const q = plain(quote);
  return !!q && ` ${plain(question)} `.includes(` ${q} `);
}

/// The same words, ignoring case, spacing and punctuation.
export function sameWords(a: string, b: string): boolean {
  const n = (s: string) =>
    s
      .split(/\s+/)
      .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase())
      .filter((w) => w)
      .join(" ");
  return n(a) === n(b);
}

/// The JSON object inside a model's answer (some wrap it in prose or
/// fences): from the first "{" to the last "}".
export function jsonIn(raw: string): unknown {
  const a = raw.indexOf("{");
  const b = raw.lastIndexOf("}");
  if (a < 0 || b < a) return null;
  try {
    return JSON.parse(raw.slice(a, b + 1));
  } catch {
    return null;
  }
}

/// Scene code without the fences a model sometimes puts round it.
export function unfence(code: string): string {
  return code.trim().replace(/^```javascript/, "").replace(/^```js/, "").replace(/^```/, "").replace(/```$/, "").trim();
}

/// A drawn thing's proper names (a word with a capital past the first),
/// at least four characters: words a voice host's listener should expect
/// next (a restart once heard "Cooper Station" as "Cupertino station").
export function properNames(text: string): string[] {
  const words = text.split(/[^\p{L}\p{N}']+/u).filter((w) => w);
  const found: string[] = [];
  let run: string[] = [];
  words.forEach((w, i) => {
    if (i > 0 && /^\p{Lu}/u.test(w)) run.push(w);
    else {
      if (run.length) found.push(run.join(" "));
      run = [];
    }
  });
  if (run.length) found.push(run.join(" "));
  return found.filter((f) => Array.from(f).length >= 4);
}

/// Keeps the newest names first, at most `max`, no repeats.
export function rememberNames(kept: string[], text: string, max = 6): string[] {
  const t = [...kept];
  for (const f of properNames(text)) {
    const at = t.findIndex((x) => x.toLowerCase() === f.toLowerCase());
    if (at >= 0) t.splice(at, 1);
    t.unshift(f);
  }
  return t.slice(0, max);
}
