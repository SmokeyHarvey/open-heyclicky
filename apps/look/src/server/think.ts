import { anthropicCaller, openaiCaller, openaiPictureMaker, type ModelCaller, type PictureMaker } from "@heyclicky/look-engine";
import { keyOf, THINK_ORDER, type Config, type ThinkChoice } from "./config";
import { askEngine, ENGINE_SAYS, ENGINE_TOOL, findEngine, type Engine, type EngineDeps } from "./engines";

/// The engine's `ModelCaller`, answered on this computer: the page's
/// `LookSession` asks for JSON (with the circled picture) or text, and this
/// answers it through whatever the person chose in Settings: their Claude
/// or ChatGPT plan through its own command-line app (engines.ts), or their
/// own AI key. Keys never reach the page.

export type Thinker =
  | { kind: "cli"; engine: Engine; bin: string }
  | { kind: "key"; service: "openai" | "anthropic"; key: string };

/// The order things are tried in: the person's choice first, then the
/// usual order.
export function thinkOrder(choice: ThinkChoice): Exclude<ThinkChoice, "auto">[] {
  const rest = THINK_ORDER.filter((c) => c !== choice);
  return choice === "auto" ? [...THINK_ORDER] : [choice, ...rest];
}

/// What thinks now: the first in that order that can be used here.
export function pickThinker(config: Config, env: NodeJS.ProcessEnv = process.env, find: (e: Engine) => string | null = (e) => findEngine(e, { env })): Thinker | null {
  for (const c of thinkOrder(config.think)) {
    if (c === "openai" || c === "anthropic") {
      const { key } = keyOf(config, c, env);
      if (key) return { kind: "key", service: c, key };
    } else {
      const bin = find(c);
      if (bin) return { kind: "cli", engine: c, bin };
    }
  }
  return null;
}

/// Which one it is, for the server log only (never the key).
export function thinkerName(t: Thinker): string {
  if (t.kind === "cli") return `the ${ENGINE_SAYS[t.engine]} subscription through ${ENGINE_TOOL[t.engine]}`;
  return t.service === "openai" ? "the OpenAI key" : "the Anthropic key";
}

/// The choice as the page shows it: "claude", "codex", "openai", "anthropic".
export function thinkerId(t: Thinker | null): Exclude<ThinkChoice, "auto"> | null {
  if (!t) return null;
  return t.kind === "cli" ? t.engine : t.service;
}

export interface ThinkDeps {
  fetch?: typeof fetch;
  engine: Omit<EngineDeps, "find">;
}

/// A `ModelCaller` for that one.
export function callerFor(t: Thinker, deps: ThinkDeps): ModelCaller {
  if (t.kind === "key") {
    return t.service === "openai" ? openaiCaller({ apiKey: t.key, fetch: deps.fetch }) : anthropicCaller({ apiKey: t.key, fetch: deps.fetch, browser: false });
  }
  const engineDeps: EngineDeps = { ...deps.engine, find: () => t.bin };
  return {
    json: (system, user, image, signal) => askEngine(t.engine, { system, prompt: user, jpeg: image ? Buffer.from(image.jpegBase64, "base64") : null, mime: image?.mime, json: true, signal }, engineDeps),
    text: (system, user, signal) => askEngine(t.engine, { system, prompt: user, json: false, signal }, engineDeps),
  };
}

/// Pictures (the stage, what it looks like) are made with an OpenAI key
/// only; without one the explanation goes on without them.
export function pictureMakerFor(config: Config, env: NodeJS.ProcessEnv = process.env, f?: typeof fetch): PictureMaker | null {
  const { key } = keyOf(config, "openai", env);
  return key ? openaiPictureMaker({ apiKey: key, fetch: f }) : null;
}
