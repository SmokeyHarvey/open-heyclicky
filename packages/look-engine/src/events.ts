import type { PlanJson } from "./plan";

/// The layer's moments: nothing up, the cursor circling, an area circled
/// and waiting for its question, the question asked, the explanation being
/// worked out, the area being pictured (the layer shows only its board),
/// the explanation on screen, or a short error note.
export type LookMode = "idle" | "circle" | "listening" | "asked" | "thinking" | "picturing" | "render" | "error";

export interface Rect { x: number; y: number; w: number; h: number }
/// Where the circled area is on the layer, in layer points, with the
/// picture's size in pixels (marks come in those). "topic": nothing
/// circled; the board explains something not on screen, centred.
export interface LookRegion extends Rect { img_w?: number; img_h?: number; topic?: boolean }

export interface StagePin { label: string; x?: number; y?: number }
export interface StagePicture { id: string; era?: string; caption?: string; src?: string; failed?: boolean; pins?: StagePin[] }
export interface StageStep { picture: string; pins: string[] }
export interface Stage { title: string; timeline: boolean; pictures: StagePicture[]; steps: StageStep[] }

/// A real reference picture found for what it looks like, with its credit.
export interface Reference { src: string; credit: string }

/// Everything the engine tells the layer, by name. A host that runs the
/// engine elsewhere (another window, a native process) sends these across
/// as they are; they hold only plain data.
export interface LookEvents {
  /// The layer's moment changes; "region" when it is known, "text" for an
  /// error note.
  mode: { mode: LookMode; region?: LookRegion; text?: string };
  /// The plan to draw, and where its area is.
  render: { plan: PlanJson; region: LookRegion };
  /// The segment being said now ("i", its words in "say"), or the end
  /// ("done").
  seg: { i: number; say?: string; done?: boolean };
  /// The 3D scene written as code ("title", "code"; "assets": real models
  /// as base64 GLB by id; "backdrop": space or a sky behind it), or
  /// whether it is still being written ("building").
  scene: { title?: string; code?: string; building?: boolean; assets?: Record<string, string>; backdrop?: boolean };
  /// The picture of what it looks like: being made, or ready ("src").
  picture: { making?: boolean; src?: string; caption?: string };
  /// Real references for it.
  refs: { refs: Reference[] };
  /// A stage starts: its pictures (still being made) and steps.
  stage: Stage;
  /// One stage picture is ready (or failed), with its pins placed.
  stagePicture: { id: string; src?: string; pins?: StagePin[]; failed?: boolean };
  /// A point of the circling cursor, in layer points.
  path: { x: number; y: number };
}

export type LookEventName = keyof LookEvents;
export type LookEmit = <K extends LookEventName>(name: K, payload: LookEvents[K]) => void;

/// The link between whatever drives an explanation and the layer that
/// draws it: `emit` an event, and every `on` listener for it hears it.
export class LookController {
  private listeners = new Map<LookEventName, Set<(p: never) => void>>();

  on<K extends LookEventName>(name: K, fn: (payload: LookEvents[K]) => void): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(fn as (p: never) => void);
    return () => void set!.delete(fn as (p: never) => void);
  }

  /// Bound, so it can be handed over as it is (`session = new LookSession({ emit: controller.emit })`).
  emit: LookEmit = (name, payload) => {
    for (const fn of Array.from(this.listeners.get(name) ?? [])) (fn as (p: typeof payload) => void)(payload);
  };
}
