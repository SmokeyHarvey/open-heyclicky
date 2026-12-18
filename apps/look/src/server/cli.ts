import { spawn } from "node:child_process";
import { ensureBuilt as ensureLayerBuilt, launch as launchLayer, macDir, stop as stopLayer } from "./mac";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LookController, LookSession } from "@heyclicky/look-engine";
import { DEFAULT_PORT, homeDir, keyOf, readConfig, subDir, voiceKey, voiceOf, KEY_ENV } from "./config";
import { ENGINE_SAYS, ENGINE_TOOL, findEngine } from "./engines";
import { imageInfo } from "./images";
import { runSetup } from "./setup";
import { lanAddresses, startServer, type Running } from "./server";
import { callerFor, pickThinker, thinkerName } from "./think";
import { VOICE_NAMES } from "./voice";

/// The terminal: `heyclicky` starts the app, `setup` asks for keys,
/// `ask` explains from the terminal, `doctor` says what can be used.

const HELP = `Open HeyClicky: circle part of your screen or a photo, ask, and see it explained.

Usage:
  heyclicky                      Start the app and open it in your browser
  heyclicky setup                Choose how it thinks and add your keys
  heyclicky ask "question"       Explain something, drawn in your browser
       --image <file>             ...about a picture
       --text                     Print the explanation only, no browser
  heyclicky doctor               See which keys and subscriptions can be used

Options for starting:
  --port <n>     Use another port (default ${DEFAULT_PORT})
  --lan          Let phones and tablets on the same Wi-Fi open it (they type a code)
  --no-open      Don't open the browser
  --web          On a Mac, use the browser instead of the on-screen layer
`;

export interface Args {
  command: "start" | "setup" | "ask" | "doctor" | "help";
  question: string;
  image?: string;
  text: boolean;
  port?: number;
  lan?: boolean;
  open: boolean;
  /// The browser, not the on-screen layer (macOS).
  web: boolean;
}

/// The words after `heyclicky`.
export function parseArgs(argv: string[]): Args {
  const a: Args = { command: "start", question: "", text: false, open: true, web: false };
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const w = argv[i];
    if (w === "--help" || w === "-h") a.command = "help";
    else if (w === "--text") a.text = true;
    else if (w === "--lan") a.lan = true;
    else if (w === "--no-lan") a.lan = false;
    else if (w === "--no-open") a.open = false;
    else if (w === "--web") a.web = true;
    else if (w === "--port") a.port = Number(argv[++i]);
    else if (w.startsWith("--port=")) a.port = Number(w.slice(7));
    else if (w === "--image") a.image = argv[++i];
    else if (w.startsWith("--image=")) a.image = w.slice(8);
    else rest.push(w);
  }
  if (a.command !== "help" && rest.length) {
    const first = rest[0];
    if (first === "setup" || first === "ask" || first === "doctor" || first === "start" || first === "help") {
      a.command = first;
      rest.shift();
    }
  }
  a.question = rest.join(" ").trim();
  if (a.port !== undefined && !(Number.isInteger(a.port) && a.port > 0 && a.port < 65536)) a.port = undefined;
  return a;
}

/// Where the built app is, next to this file.
function distDir(): string {
  return dirname(fileURLToPath(import.meta.url));
}

/// Opens an address in the person's browser.
export function openBrowser(url: string) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", () => console.log(`Open ${url} in your browser.`));
    child.unref();
  } catch {
    console.log(`Open ${url} in your browser.`);
  }
}

/// A Open HeyClicky server already answering on this port.
async function running(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/hello`, { signal: AbortSignal.timeout(1_500) });
    return res.ok && typeof ((await res.json()) as { paired?: unknown }).paired === "boolean";
  } catch {
    return false;
  }
}

function serverDeps(home: string) {
  const dist = distDir();
  return { home, webDir: join(dist, "web"), modelsDir: join(dist, "models") };
}

function thinkingLine(home: string): string {
  const t = pickThinker(readConfig(home));
  return t ? `Thinking with ${thinkerName(t)}.` : "Nothing to think with yet. Open Settings in the page, or run: heyclicky setup";
}

function lanLines(r: Running) {
  const hosts = lanAddresses();
  if (!hosts.length) {
    console.log("Phones and tablets: no Wi-Fi address was found on this computer.");
    return;
  }
  console.log(`Phones and tablets on the same Wi-Fi: open ${hosts.map((h) => `http://${h}:${r.port}`).join(" or ")}`);
  console.log(`and type this code: ${r.pairing.code}`);
}

async function start(args: Args, home: string, opts: { quiet?: boolean } = {}): Promise<Running | null> {
  const want = args.port ?? readConfig(home).port ?? DEFAULT_PORT;
  if (await running(want)) {
    if (!opts.quiet) console.log(`Open HeyClicky is already running at http://localhost:${want}`);
    return null;
  }
  let r: Running | null = null;
  for (let port = want; port < want + 10 && !r; port++) {
    try {
      r = await startServer({
        ...serverDeps(home),
        port,
        lan: args.lan,
        onPairCode: (code) => console.log(`The pairing code changed after wrong tries. The new code is: ${code}`),
        onLanChange: (on, run) => (on ? lanLines(run) : console.log("Phones and tablets can no longer open it.")),
      });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
    }
  }
  if (!r) throw new Error(`Ports ${want} to ${want + 9} are all in use. Start with --port and another number.`);
  if (!opts.quiet) {
    console.log(`Open HeyClicky is running at ${r.url}`);
    console.log(thinkingLine(home));
    if (r.host === "0.0.0.0") lanLines(r);
    console.log("Press Ctrl+C to stop.");
  }
  return r;
}

// ---- doctor ------------------------------------------------------------------------------

/// What can be used, in plain lines. Never a key.
export function doctorLines(home: string, env: NodeJS.ProcessEnv = process.env, find = (e: "claude" | "codex") => findEngine(e, { env })): string[] {
  const c = readConfig(home);
  const lines: string[] = [];
  const keyLine = (label: string, name: keyof typeof KEY_ENV) => {
    const { from } = keyOf(c, name, env);
    lines.push(`  ${label}: ${from === "env" ? `set (from ${KEY_ENV[name]})` : from === "file" ? "saved" : "not set"}`);
  };
  lines.push("Thinking");
  keyLine("OpenAI key", "openai");
  keyLine("Anthropic key", "anthropic");
  for (const e of ["claude", "codex"] as const) {
    const bin = find(e);
    lines.push(`  ${ENGINE_SAYS[e]} subscription (${ENGINE_TOOL[e]}): ${bin ? `found at ${bin}` : "not found"}`);
  }
  const t = pickThinker(c, env, find);
  lines.push(`  Thinks with: ${t ? thinkerName(t) : "nothing yet (run heyclicky setup)"}${c.think !== "auto" ? ` (chosen: ${c.think})` : ""}`);
  lines.push("Voice");
  const v = voiceOf(c, env);
  if (v === "off") lines.push("  Off: questions are typed and explanations are captions.");
  else lines.push(`  ${VOICE_NAMES[v]}: ${voiceKey(c, env) ? "ready" : `no ${v === "openai" ? "OpenAI" : VOICE_NAMES[v]} key yet`}`);
  for (const name of ["deepgram", "elevenlabs", "fish"] as const) keyLine(`${VOICE_NAMES[name]} key`, name);
  lines.push("Pictures and 3D");
  lines.push(`  Pictures of what things look like: ${keyOf(c, "openai", env).key ? "yes, with the OpenAI key" : "no (they need an OpenAI key)"}`);
  keyLine("3D model key (Tripo)", "tripo");
  lines.push(`  Free 3D models: ${existsSync(join(distDir(), "models")) ? "ready" : "ready once built"}`);
  lines.push("Settings");
  lines.push(`  Kept in ${join(home, "config.json")}`);
  lines.push(`  Phones and tablets on Wi-Fi: ${c.lan ? "on" : "off"}`);
  return lines;
}

// ---- ask -----------------------------------------------------------------------------------

function readImage(path: string): { base64: string; mime: string; width: number; height: number } {
  const file = resolve(path);
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch {
    throw new Error(`That picture couldn't be opened: ${file}`);
  }
  const info = imageInfo(bytes);
  if (!info) throw new Error("That file isn't a picture Open HeyClicky can read. Use a JPEG or PNG.");
  return { base64: bytes.toString("base64"), ...info };
}

/// Explains in the terminal only: the words, as they would be said.
async function askText(question: string, image: ReturnType<typeof readImage> | null, home: string): Promise<number> {
  const config = readConfig(home);
  const t = pickThinker(config);
  if (!t) {
    console.error("Nothing to think with yet. Run: heyclicky setup");
    return 1;
  }
  if (image && !(image.mime === "image/jpeg" || image.mime === "image/png")) {
    console.error("With --text, use a JPEG or PNG picture.");
    return 1;
  }
  const engine = { env: process.env, workDir: subDir(home, "own-ai-work"), tmpDir: subDir(home, "own-ai-tmp"), log: () => {} };
  const controller = new LookController();
  let failed = "";
  let printed = 0;
  const session: LookSession = new LookSession({
    model: callerFor(t, { engine }),
    emit: controller.emit,
    // Nothing draws here: a scene is "not drawn" at once, so the words are
    // never held back waiting for it.
    review: false,
    say: async (text) => {
      console.log(text);
      printed++;
      return true;
    },
  });
  controller.on("scene", (p) => {
    if (p.code) session.sceneStatus(false, "no screen in the terminal");
  });
  controller.on("mode", (p) => {
    if (p.mode === "error") failed = p.text ?? "That couldn't be explained.";
  });
  controller.on("render", (p) => {
    const title = p.plan.title ?? p.plan.card?.title ?? p.plan.model?.title;
    if (title) console.log(`${title}\n`);
  });
  const done = await session.explain({
    question: question || (image ? "What is this?" : "Show me how it works."),
    picture: image ? { jpegBase64: image.base64, width: image.width, height: image.height, mime: image.mime } : undefined,
    app: image ? "a picture they gave" : undefined,
    topic: !image,
  });
  if (!done || !printed) {
    console.error(failed || "That couldn't be explained just now. Try again.");
    return 1;
  }
  return 0;
}

/// Explains in the browser, printing the words here as they are said.
async function askInBrowser(args: Args, image: ReturnType<typeof readImage> | null, home: string): Promise<number> {
  const port = args.port ?? readConfig(home).port ?? DEFAULT_PORT;
  let started: Running | null = null;
  let base = `http://127.0.0.1:${port}`;
  if (!(await running(port))) {
    started = await start({ ...args, open: false }, home, { quiet: true });
    if (started) base = `http://127.0.0.1:${started.port}`;
  }
  const headers = { "content-type": "application/json", "x-heyclicky": "1" };
  const res = await fetch(`${base}/api/asks`, { method: "POST", headers, body: JSON.stringify({ question: args.question, image: image ? { jpegBase64: image.base64, mime: image.mime, width: image.width, height: image.height } : undefined }) });
  if (!res.ok) throw new Error("Open HeyClicky didn't take the question. Try again.");
  const { id } = (await res.json()) as { id: string };
  const page = `${base.replace("127.0.0.1", "localhost")}/?ask=${id}`;
  if (args.open) openBrowser(page);
  console.log(`Drawing it in your browser: ${page}\n`);
  const events = await fetch(`${base}/api/asks/${id}/events`, { headers: { "x-heyclicky": "1" } });
  const reader = events.body?.getReader();
  let code = 1;
  if (reader) {
    const dec = new TextDecoder();
    let buf = "";
    outer: for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let at: number;
      while ((at = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, at).replace(/^data: /, "");
        buf = buf.slice(at + 2);
        let ev: { say?: string; done?: boolean; error?: string };
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.say) console.log(ev.say);
        if (ev.error) {
          console.error(ev.error);
          break outer;
        }
        if (ev.done) {
          code = 0;
          break outer;
        }
      }
    }
    await reader.cancel().catch(() => {});
  }
  if (started) {
    console.log("\nThe drawing stays open in your browser, and you can ask follow-ups there. Press Ctrl+C to stop.");
    await new Promise(() => {});
  }
  return code;
}

// ---- main ------------------------------------------------------------------------------------

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const args = parseArgs(argv);
  const home = homeDir();
  try {
    switch (args.command) {
      case "help":
        console.log(HELP);
        return 0;
      case "doctor":
        console.log(doctorLines(home).join("\n"));
        return 0;
      case "setup":
        return await runSetup(home);
      case "ask": {
        const image = args.image ? readImage(args.image) : null;
        if (!args.question && !image) {
          console.error('Ask something, like: heyclicky ask "How does a watch work?"');
          return 1;
        }
        return args.text ? await askText(args.question, image, home) : await askInBrowser(args, image, home);
      }
      case "start": {
        const r = await start(args, home);
        const port = r?.port ?? args.port ?? readConfig(home).port ?? DEFAULT_PORT;
        // On a Mac from a checkout, the on-screen layer (apps/mac) shows
        // the explanation over the screen; otherwise the browser does.
        const mac = args.web ? null : macDir(distDir());
        let layerUp = false;
        if (mac && ensureLayerBuilt(mac)) {
          layerUp = launchLayer(mac, `http://localhost:${port}`, home);
          if (layerUp) console.log("The layer is on your screen. Hold \u2325A and move the cursor around something, let go, then ask.");
        }
        if (!layerUp && args.open) openBrowser(`http://localhost:${port}`);
        if (!r) return 0;
        await new Promise<void>((resolveStop) => {
          const stop = () => {
            console.log("\nStopped.");
            if (mac && layerUp) stopLayer(mac);
            void r.close().then(resolveStop);
          };
          process.once("SIGINT", stop);
          process.once("SIGTERM", stop);
        });
        return 0;
      }
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}
