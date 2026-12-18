import { spawn as nodeSpawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { Readable, Writable } from "node:stream";

/// Thinking with an AI plan the person already has, through that
/// company's own command-line app, already installed and signed in on this
/// computer: Claude (`claude`, Claude Code) or ChatGPT (`codex`, Codex).
///
/// Ported from Smart Jelly's own_engine.rs, the minimal path: finding the
/// app, starting it for one request with the picture, reading its answer,
/// and taking the JSON out of it. Open HeyClicky only finds what is there and
/// uses it. It installs nothing, signs nobody in or out, never reads or
/// handles that app's sign-in, and calls no provider address itself here:
/// the app does its own talking.

export type Engine = "claude" | "codex";
export const ENGINES: readonly Engine[] = ["claude", "codex"];

/// What the person calls it: their plan, not the tool.
export const ENGINE_SAYS: Record<Engine, string> = { claude: "Claude", codex: "ChatGPT" };
/// The tool's own name, for the log.
export const ENGINE_TOOL: Record<Engine, string> = { claude: "Claude Code", codex: "Codex" };

/// A plain sentence for the log; the page says its own words.
export class EngineError extends Error {
  constructor(message: string, public kind: "missing" | "start" | "limit" | "late" | "silent" | "form" | "stopped") {
    super(message);
    this.name = "EngineError";
  }
}

// ---- finding the app -----------------------------------------------------------------

export interface FindOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  isFile?: (path: string) => boolean;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/// Where command-line tools are installed, beyond PATH: a terminal started
/// some other way may have a bare PATH, without Homebrew, npm or cargo.
export function binDirs(o: FindOptions = {}): string[] {
  const env = o.env ?? process.env;
  const platform = o.platform ?? process.platform;
  const h = o.home ?? homedir();
  const path = (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : ":").filter(Boolean);
  if (platform === "win32") {
    const appData = env.APPDATA ?? join(h, "AppData", "Roaming");
    const local = env.LOCALAPPDATA ?? join(h, "AppData", "Local");
    return [...path, join(h, ".local", "bin"), join(appData, "npm"), join(local, "Programs", "claude"), join(h, ".bun", "bin"), join(h, ".cargo", "bin"), join(h, ".volta", "bin")];
  }
  return [
    ...path,
    join(h, ".local/bin"),
    join(h, ".claude/local"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(h, ".npm-global/bin"),
    join(h, ".bun/bin"),
    join(h, ".cargo/bin"),
    join(h, ".volta/bin"),
    "/usr/bin",
    "/bin",
    // Codex as the ChatGPT app ships it on a Mac; last, so one they
    // installed wins.
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin",
    join(h, "Applications/ChatGPT.app/Contents/Resources/codex-cli/bin"),
  ];
}

/// The app's command on this computer, when it is installed.
export function findEngine(engine: Engine, o: FindOptions = {}): string | null {
  const platform = o.platform ?? process.platform;
  const test = o.isFile ?? isFile;
  const names = platform === "win32" ? [".exe", ".cmd", ".bat", ""].map((ext) => `${engine}${ext}`) : [engine];
  for (const dir of binDirs(o)) for (const name of names) {
    const p = join(dir, name);
    if (test(p)) return p;
  }
  return null;
}

// ---- which model -----------------------------------------------------------------------

/// Every Look call (the plan, the scene, its review, the pins) is a
/// flagship purpose, as it was in Smart Jelly: Claude is asked for its
/// flagship default; Codex chooses its own.
export function modelArg(engine: Engine, chosen?: string | null): string | null {
  const c = chosen?.trim();
  if (engine === "claude") return !c ? "sonnet" : c === "default" ? null : c;
  return c && c !== "default" ? c : null;
}

// ---- the arguments --------------------------------------------------------------------

/// Claude Code's arguments for one answer: no tools, no session kept, no
/// project settings or servers, the instructions in a private file and the
/// prompt (with the picture, as one message) on its input.
export function claudeArgs(systemFile: string, model: string | null, effort: string | null, picture: boolean): string[] {
  const args = ["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--max-turns", "1", "--tools", "", "--strict-mcp-config", "--setting-sources", "project"];
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  args.push("--system-prompt-file", systemFile);
  if (picture) args.push("--input-format", "stream-json");
  return args;
}

/// Claude Code's input: the prompt as it is, or one user message holding
/// the prompt and the picture.
export function claudeInput(prompt: string, jpeg?: Buffer | null, mime = "image/jpeg"): string {
  if (!jpeg) return prompt;
  const message = {
    type: "user",
    message: {
      role: "user",
      content: [
        { type: "text", text: prompt },
        { type: "image", source: { type: "base64", media_type: mime, data: jpeg.toString("base64") } },
      ],
    },
  };
  return `${JSON.stringify(message)}\n`;
}

/// Codex's arguments for one answer: read-only, no repository needed, no
/// session kept, the picture as a file, the prompt read from its input.
export function codexArgs(pictureFile: string | null, model: string | null, effort: string | null): string[] {
  const args = ["exec"];
  if (pictureFile) args.push("-i", pictureFile);
  args.push("--json", "-s", "read-only", "--skip-git-repo-check", "--ephemeral");
  if (model) args.push("-m", model);
  if (effort) args.push("-c", `model_reasoning_effort="${effort}"`);
  args.push("-");
  return args;
}

/// The surroundings the app runs with, with these taken out: a stray key
/// must never be billed in place of the person's sign-in, and a session
/// this app was itself started from must not leak into the new one.
export function scrubbedEnv(engine: Engine, env: NodeJS.ProcessEnv, extraPath: string[] = []): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  const fixed = engine === "claude" ? ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDECODE"] : ["OPENAI_API_KEY", "CODEX_API_KEY"];
  for (const k of fixed) delete out[k];
  if (engine === "claude") for (const k of Object.keys(out)) if (k.startsWith("CLAUDE_CODE_")) delete out[k];
  // Keys of the other services are never this app's business either.
  for (const k of ["DEEPGRAM_API_KEY", "ELEVENLABS_API_KEY", "FISH_API_KEY", "TRIPO_API_KEY"]) delete out[k];
  // The app may need node and the tools beside it.
  const pathKey = Object.keys(out).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  out[pathKey] = [...extraPath, out[pathKey] ?? ""].filter(Boolean).join(delimiter);
  return out;
}

// ---- reading what the app printed -------------------------------------------------------

export interface Reading {
  result?: string;
  failed?: string;
  limited: boolean;
}

/// One line of Claude Code's output: its single result object, or one
/// event of its stream.
export function readClaude(r: Reading, line: string) {
  let v: unknown;
  try {
    v = JSON.parse(line.trim());
  } catch {
    return;
  }
  // Asked for one object, it may still print the whole exchange as a list.
  if (Array.isArray(v)) v.forEach((item) => readClaudeEvent(r, item));
  else readClaudeEvent(r, v);
}

function readClaudeEvent(r: Reading, v: unknown) {
  if (!v || typeof v !== "object") return;
  const o = v as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" ? x : undefined);
  switch (o.type) {
    case "rate_limit_event":
      r.limited ||= s((o.rate_limit_info as Record<string, unknown> | undefined)?.status) === "rejected";
      break;
    case "assistant":
      r.limited ||= o.error === "rate_limit";
      break;
    case "result": {
      const text = (s(o.result) ?? "").trim();
      const isError = o.is_error === true;
      const subtype = s(o.subtype) ?? "";
      if (o.api_error_status === 429) r.limited = true;
      if (isError || !(subtype === "" || subtype === "success")) {
        const low = text.toLowerCase();
        if (low.includes("usage limit") || low.includes("rate limit") || low.includes("hit your limit")) r.limited = true;
        r.failed = `${subtype}: ${text.slice(0, 200)}`;
      } else {
        r.result = text;
      }
      break;
    }
  }
}

/// One line of Codex's `exec --json` output: the events its documentation
/// names (`item.completed`, `turn.failed`, `error`) and the shape older
/// versions print.
export function readCodex(r: Reading, line: string) {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(line.trim());
  } catch {
    return;
  }
  if (!v || typeof v !== "object") return;
  const msg = (v.msg && typeof v.msg === "object" ? v.msg : v) as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" ? x : undefined);
  const item = (msg.item ?? {}) as Record<string, unknown>;
  let said: string | undefined;
  switch (msg.type) {
    case "agent_message":
      said = s(msg.message);
      break;
    case "task_complete":
      said = s(msg.last_agent_message);
      break;
    case "item.completed":
      if (item.type === "agent_message" || item.type === "assistant_message") said = s(item.text);
      break;
    case "error":
      r.failed = (s(msg.message) ?? "error").slice(0, 200);
      break;
    case "turn.failed":
      r.failed = (s((msg.error as Record<string, unknown> | undefined)?.message) ?? "failed").slice(0, 200);
      break;
  }
  if (r.failed) r.limited ||= r.failed.toLowerCase().includes("usage limit");
  const t = said?.trim();
  if (t) r.result = t;
}

/// The first JSON value in an answer, as written: any words or code fence
/// around it are dropped.
export function firstJson(text: string): string | null {
  for (let start = 0; start < text.length; start++) {
    const c = text[start];
    if (c !== "{" && c !== "[") continue;
    const end = closingAt(text, start);
    if (end < 0) continue;
    const candidate = text.slice(start, end + 1);
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      /* not a value: try the next opening */
    }
  }
  return null;
}

/// Where the bracket opened at `start` closes, minding strings; -1 when it
/// never does.
function closingAt(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// ---- starting the app -------------------------------------------------------------------

/// What `spawn` hands back, as far as this needs it (a test passes its own).
export interface ChildLike {
  pid?: number;
  stdin: Writable | null;
  stdout: Readable | null;
  stderr: Readable | null;
  on(event: "close", fn: (code: number | null) => void): unknown;
  on(event: "error", fn: (err: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}
export type SpawnLike = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; detached?: boolean; shell?: boolean; windowsHide?: boolean }) => ChildLike;

export interface EngineDeps {
  spawn?: SpawnLike;
  find?: (engine: Engine) => string | null;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /// An app-owned folder with nothing in it, so the app picks up no
  /// project's instructions, hooks or servers.
  workDir: string;
  /// Where private files for one request go.
  tmpDir: string;
  limitMs?: number;
  log?: (line: string) => void;
}

const JSON_ONLY = "Reply with one JSON value only. No words before or after it and no code fence.";
/// How long one answer may take. The explain flow gives up on a plan a
/// little sooner on its own.
export const ENGINE_LIMIT_MS = 180_000;

/// A file only this person can read, removed afterwards. Long text and
/// pictures go to the app this way, never on its command line.
function privateFile(dir: string, name: string, bytes: Buffer | string): string {
  const path = join(dir, `${randomUUID()}-${name}`);
  writeFileSync(path, bytes, { mode: 0o600, flag: "wx" });
  return path;
}

function remove(path: string | null) {
  if (!path) return;
  try {
    unlinkSync(path);
  } catch {
    /* already gone */
  }
}

/// An argument as Windows' command shell reads it (the npm shims are .cmd
/// files and need it).
export function winQuote(arg: string): string {
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

function end(child: ChildLike, platform: NodeJS.Platform, spawnFn: SpawnLike) {
  try {
    if (platform === "win32" && child.pid) {
      spawnFn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { cwd: process.cwd(), env: process.env, windowsHide: true });
    } else if (child.pid && spawnFn === (nodeSpawn as unknown as SpawnLike)) {
      // Its own group, so ending it ends what it started too.
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    /* already gone */
  }
  try {
    child.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}

interface Ran {
  exitOk: boolean;
  timedOut: boolean;
  stopped: boolean;
  stderr: string;
}

/// Runs the app to its end, handing each line it prints to `onLine`.
/// Ended at the time limit and when the signal says so.
function run(spawnFn: SpawnLike, platform: NodeJS.Platform, bin: string, args: string[], stdin: string, env: NodeJS.ProcessEnv, cwd: string, limitMs: number, signal: AbortSignal | undefined, onLine: (line: string) => void): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const shim = platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    let child: ChildLike;
    try {
      child = shim
        ? spawnFn(winQuote(bin), args.map(winQuote), { cwd, env, shell: true, windowsHide: true })
        : spawnFn(bin, args, { cwd, env, detached: platform !== "win32", windowsHide: true });
    } catch (e) {
      reject(e);
      return;
    }
    const ran: Ran = { exitOk: false, timedOut: false, stopped: false, stderr: "" };
    let buf = "";
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (buf.trim()) onLine(buf);
      buf = "";
      resolve(ran);
    };
    const timer = setTimeout(() => {
      ran.timedOut = true;
      end(child, platform, spawnFn);
      finish();
    }, limitMs);
    const onAbort = () => {
      ran.stopped = true;
      end(child, platform, spawnFn);
      finish();
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(e);
    });
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        onLine(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      if (ran.stderr.length < 4_000) ran.stderr += chunk;
    });
    child.on("close", (code) => {
      ran.exitOk = code === 0;
      finish();
    });
    child.stdin?.on("error", () => {
      /* it closed its input early: what it printed still counts */
    });
    child.stdin?.end(stdin);
  });
}

export interface AskRequest {
  system: string;
  prompt: string;
  jpeg?: Buffer | null;
  /// The picture's kind when it is not a JPEG.
  mime?: string;
  json: boolean;
  signal?: AbortSignal;
}

/// Asks the app once: text, or the first JSON value of its answer. The
/// error is one plain sentence (for the log; the page says its own).
export async function askEngine(engine: Engine, req: AskRequest, deps: EngineDeps): Promise<string> {
  const name = ENGINE_SAYS[engine];
  const tool = ENGINE_TOOL[engine];
  const log = deps.log ?? (() => {});
  const platform = deps.platform ?? process.platform;
  const spawnFn = deps.spawn ?? (nodeSpawn as unknown as SpawnLike);
  const bin = (deps.find ?? ((e) => findEngine(e, { env: deps.env, platform })))(engine);
  if (!bin) throw new EngineError(`${name}'s command-line app isn't on this computer.`, "missing");
  const system = req.json ? `${req.system}\n\n${JSON_ONLY}` : req.system;
  const model = modelArg(engine);
  const env = scrubbedEnv(engine, deps.env ?? process.env, platform === "win32" ? [] : binDirs({ env: {}, platform }));
  const reading: Reading = { limited: false };
  const onLine = (line: string) => (engine === "claude" ? readClaude(reading, line) : readCodex(reading, line));
  const started = Date.now();
  let files: (string | null)[] = [];
  let ran: Ran;
  try {
    if (engine === "claude") {
      const systemFile = privateFile(deps.tmpDir, "instructions.txt", system);
      files = [systemFile];
      ran = await run(spawnFn, platform, bin, claudeArgs(systemFile, model, null, !!req.jpeg), claudeInput(req.prompt, req.jpeg, req.mime), env, deps.workDir, deps.limitMs ?? ENGINE_LIMIT_MS, req.signal, onLine);
    } else {
      const picture = req.jpeg ? privateFile(deps.tmpDir, req.mime === "image/png" ? "picture.png" : "picture.jpg", req.jpeg) : null;
      files = [picture];
      // The instructions ahead of the prompt, on its input.
      ran = await run(spawnFn, platform, bin, codexArgs(picture, model, null), `${system}\n\n${req.prompt}`, env, deps.workDir, deps.limitMs ?? ENGINE_LIMIT_MS, req.signal, onLine);
    }
  } catch (e) {
    log(`[think] ${tool} could not be started: ${String(e).slice(0, 200)}`);
    throw new EngineError(`${name} didn't start. Check it is installed, then try again.`, "start");
  } finally {
    files.forEach(remove);
  }
  if (ran.stopped) throw new EngineError("stopped", "stopped");
  if (reading.limited) throw new EngineError("Your AI app has reached its usage limit. Try again later.", "limit");
  const text = ran.exitOk && !reading.failed ? reading.result?.trim() : undefined;
  if (!text) {
    const why = ran.timedOut ? "timed out" : reading.failed ?? `exit ok ${ran.exitOk}, no answer; ${ran.stderr.trim().slice(0, 300)}`;
    log(`[think] ${tool} failed: ${why}`);
    if (ran.timedOut) throw new EngineError(`${name} took too long to answer. Try again.`, "late");
    throw new EngineError(`${name} didn't answer. Check that it is signed in, then try again.`, "silent");
  }
  log(`[think] ${tool} answered in ${Date.now() - started} ms`);
  if (!req.json) return text;
  const json = firstJson(text);
  if (!json) {
    log(`[think] ${tool}: the answer held no JSON`);
    throw new EngineError(`${name} didn't answer in the form Open HeyClicky asked for.`, "form");
  }
  return json;
}
