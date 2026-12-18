import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { ModelError, type ModelCaller } from "@heyclicky/look-engine";
import { applyPatch, ConfigError, KEY_NAMES, keyOf, readConfig, subDir, voiceKey, voiceOf, writeConfig, type Config, type KeyName } from "./config";
import { EngineError, findEngine, type Engine, type SpawnLike } from "./engines";
import { lastLook, saveLook } from "./looks";
import { libraryModel, madeModel } from "./models3d";
import { cookieToken, COOKIE, gate, isLoopback, Pairing } from "./pairing";
import { findReferences } from "./refs";
import { callerFor, pickThinker, pictureMakerFor, thinkerId, thinkerName } from "./think";
import { hear, isWav, speak, VOICE_NAMES } from "./voice";

/// The local server: the web app, the free models, and everything that
/// needs a key or a subscription (thinking, hearing, speaking, pictures,
/// real 3D models), so keys stay in this process and never reach a page.
/// It listens on this computer only, unless phones and tablets on the same
/// Wi-Fi are let in, and then only after they type the pairing code.

export interface ServerDeps {
  /// `~/.heyclicky` (settings, kept looks, the model cache).
  home: string;
  /// The built web app (index.html, assets/, models/, draco/).
  webDir: string;
  /// The free model library's GLB files.
  modelsDir: string;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  spawn?: SpawnLike;
  findEngine?: (e: Engine) => string | null;
  log?: (line: string) => void;
  /// This computer's addresses on the network.
  lanHosts?: () => string[];
  /// Called with the new code when it changes (shown in the terminal).
  onPairCode?: (code: string) => void;
}

/// What the page needs to know to offer the right controls. Never a key.
export interface Status {
  think: Config["think"];
  /// What thinks now, or null when nothing can.
  thinks: string | null;
  can: { openai: boolean; anthropic: boolean; claude: boolean; codex: boolean };
  voice: string;
  voiceReady: boolean;
  pictures: boolean;
  models: boolean;
  keys: Record<KeyName, { set: boolean; fromEnv: boolean }>;
  lan: boolean;
  /// This computer only: the code to type on a phone, and where to open.
  pairCode?: string;
  lanUrls?: string[];
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

const JSON_MAX = 30 * 1024 * 1024;
const AUDIO_MAX = 25 * 1024 * 1024;

export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) out.push(a.address);
  return out;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  if (res.headersSent) return;
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(text);
}

function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new HttpError(413, "That is too large to send."));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readBody(req, JSON_MAX);
  try {
    const v = JSON.parse(raw.toString("utf8") || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    throw new HttpError(400, "That request could not be read.");
  }
}

/// A controller aborted when the page stops waiting (a replaced or closed
/// explanation stops paying for its answer).
function untilClosed(res: ServerResponse): AbortController {
  const ctrl = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) ctrl.abort();
  });
  return ctrl;
}

const str = (v: unknown, max = 200_000) => (typeof v === "string" ? v.slice(0, max) : "");

interface Ask {
  question: string;
  image?: { jpegBase64: string; width: number; height: number };
  events: { say?: string; done?: boolean; error?: string }[];
  listeners: Set<ServerResponse>;
  taken: boolean;
}

export function createHandler(deps: ServerDeps) {
  const env = deps.env ?? process.env;
  const log = deps.log ?? ((l: string) => console.log(l));
  const find = deps.findEngine ?? ((e: Engine) => findEngine(e, { env }));
  const lanHosts = deps.lanHosts ?? lanAddresses;
  const looksDir = subDir(deps.home, "looks");
  const engineDeps = { env, spawn: deps.spawn, workDir: subDir(deps.home, "own-ai-work"), tmpDir: subDir(deps.home, "own-ai-tmp"), log };
  const pairing = new Pairing({ onNewCode: (code) => deps.onPairCode?.(code) });
  const asks = new Map<string, Ask>();
  const state = { port: 0 };
  /// Read on every call, so a change in Settings or the file counts at once.
  const config = () => readConfig(deps.home);

  const status = (local: boolean): Status => {
    const c = config();
    const thinker = pickThinker(c, env, find);
    const keys = Object.fromEntries(KEY_NAMES.map((k) => {
      const { key, from } = keyOf(c, k, env);
      return [k, { set: !!key, fromEnv: from === "env" }];
    })) as Status["keys"];
    const s: Status = {
      think: c.think,
      thinks: thinkerId(thinker),
      can: { openai: keys.openai.set, anthropic: keys.anthropic.set, claude: !!find("claude"), codex: !!find("codex") },
      voice: voiceOf(c, env),
      voiceReady: !!voiceKey(c, env),
      pictures: keys.openai.set,
      models: keys.tripo.set,
      keys,
      lan: c.lan,
    };
    if (local && c.lan) {
      s.pairCode = pairing.code;
      s.lanUrls = lanHosts().map((h) => `http://${h}:${state.port}`);
    }
    return s;
  };

  const thinkCaller = (): { caller: ModelCaller; name: string } => {
    const t = pickThinker(config(), env, find);
    if (!t) throw new HttpError(503, "Nothing is set up to think with yet. Open Settings to add an AI key.");
    return { caller: callerFor(t, { fetch: deps.fetch, engine: engineDeps }), name: thinkerName(t) };
  };

  const routes: Record<string, (req: IncomingMessage, res: ServerResponse, url: URL, local: boolean) => Promise<void>> = {
    "GET /api/hello": async (req, res, _url, local) => {
      const token = cookieToken(req.headers.cookie);
      send(res, 200, { paired: local || pairing.allowed(token) });
    },

    "POST /api/pair": async (req, res) => {
      const body = await readJson(req);
      const token = pairing.check(body.code);
      if (!token) {
        log("[pair] a device typed a wrong code");
        throw new HttpError(403, "That code isn't right. Check the code on the computer and type it again.");
      }
      log("[pair] a device was paired");
      send(res, 200, { paired: true }, { "set-cookie": `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict` });
    },

    "GET /api/status": async (_req, res, _url, local) => send(res, 200, status(local)),

    "POST /api/settings": async (req, res, _url, local) => {
      const body = await readJson(req);
      let next: Config;
      try {
        next = writeConfig(deps.home, applyPatch(config(), body));
      } catch (e) {
        throw new HttpError(400, e instanceof ConfigError ? e.message : "That didn't save. Try again.");
      }
      const changed = Object.keys((body.keys ?? {}) as object).join(", ");
      log(`[settings] saved${changed ? ` (keys changed: ${changed})` : ""}`);
      send(res, 200, status(local));
      if (typeof body.lan === "boolean") setTimeout(() => onLan?.(next.lan), 50);
    },

    "POST /api/think": async (req, res) => {
      const body = await readJson(req);
      const system = str(body.system);
      const user = str(body.user);
      const image = str(body.image, 20_000_000);
      const asJson = body.as !== "text";
      const { caller, name } = thinkCaller();
      const ctrl = untilClosed(res);
      const started = Date.now();
      try {
        const mime = body.mime === "image/png" ? "image/png" : undefined;
        const text = asJson ? await caller.json(system, user, image ? { jpegBase64: image, mime } : undefined, ctrl.signal) : await caller.text(system, user, ctrl.signal);
        log(`[think] answered by ${name} in ${Date.now() - started} ms (${asJson ? "json" : "text"}${image ? ", with the picture" : ""})`);
        send(res, 200, { text });
      } catch (e) {
        if (ctrl.signal.aborted) return;
        const st = (e as { status?: number }).status;
        log(`[think] ${name} failed after ${Date.now() - started} ms: ${String((e as Error).message ?? e).slice(0, 300)}`);
        if (st === 401 || st === 403) throw new HttpError(401, "That AI key was not accepted. Check it in Settings.");
        if (e instanceof EngineError) throw new HttpError(502, e.message);
        throw new HttpError(502, "The AI didn't answer just now. Try again.");
      }
    },

    "POST /api/picture": async (req, res) => {
      const body = await readJson(req);
      const maker = pictureMakerFor(config(), env, deps.fetch);
      if (!maker) throw new HttpError(404, "Pictures need an AI key that can make them.");
      const prompt = str(body.prompt, 8_000).trim();
      if (!prompt) throw new HttpError(400, "A picture needs a description.");
      const ctrl = untilClosed(res);
      const started = Date.now();
      try {
        const made = await maker(prompt, ctrl.signal);
        log(`[picture] made in ${Date.now() - started} ms`);
        send(res, 200, made);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        log(`[picture] not made: ${String((e as Error).message ?? e).slice(0, 300)}`);
        throw new HttpError(502, "The picture couldn't be made just now.");
      }
    },

    "POST /api/model3d": async (req, res) => {
      const body = await readJson(req);
      const glb = (bytes: Uint8Array) => {
        res.writeHead(200, { "content-type": "model/gltf-binary", "cache-control": "no-store" });
        res.end(Buffer.from(bytes));
      };
      if (body.library !== undefined) {
        const bytes = libraryModel(deps.modelsDir, body.library);
        if (!bytes) throw new HttpError(404, "That model isn't in the library.");
        glb(bytes);
        return;
      }
      const { key } = keyOf(config(), "tripo", env);
      if (!key) throw new HttpError(404, "Real 3D models need a 3D model key.");
      const ctrl = untilClosed(res);
      const started = Date.now();
      try {
        const made = await madeModel(str(body.prompt, 2_000), { apiKey: key, cacheDir: subDir(deps.home, "models3d"), fetch: deps.fetch, signal: ctrl.signal });
        log(`[model3d] ${made.cache === "hit" ? "kept copy" : "made"} in ${Date.now() - started} ms`);
        glb(made.glb);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        log(`[model3d] not made: ${String((e as Error).message ?? e).slice(0, 300)}`);
        if (e instanceof ModelError && e.status === 400) throw new HttpError(400, "That description can't be made into a model.");
        throw new HttpError(502, "The 3D model couldn't be made just now.");
      }
    },

    "POST /api/refs": async (req, res) => {
      const body = await readJson(req);
      const ctrl = untilClosed(res);
      const max = Math.max(1, Math.min(5, Number(body.max) || 3));
      const refs = await findReferences(str(body.search, 200), str(body.page, 500), max, deps.fetch ?? fetch, ctrl.signal);
      log(`[refs] ${refs.length} real reference(s) for "${str(body.search, 80)}"`);
      send(res, 200, { refs });
    },

    "POST /api/hear": async (req, res, url) => {
      const v = voiceKey(config(), env);
      if (!v) throw new HttpError(404, "Asking by voice needs a voice key. Open Settings to add one.");
      const wav = await readBody(req, AUDIO_MAX);
      if (!isWav(wav)) throw new HttpError(400, "That recording could not be read.");
      const names = url.searchParams.getAll("name").map((n) => n.slice(0, 60));
      const ctrl = untilClosed(res);
      const started = Date.now();
      try {
        const text = await hear(v.service, v.key, wav, names, deps.fetch ?? fetch, ctrl.signal);
        log(`[voice] heard by ${VOICE_NAMES[v.service]} in ${Date.now() - started} ms`);
        send(res, 200, { text });
      } catch (e) {
        if (ctrl.signal.aborted) return;
        log(`[voice] not heard: ${String((e as Error).message ?? e).slice(0, 300)}`);
        const st = (e as { status?: number }).status;
        if (st === 401 || st === 403) throw new HttpError(401, "Your voice key was not accepted. Check it in Settings.");
        throw new HttpError(502, "Your question couldn't be heard just now. Try again, or type it.");
      }
    },

    "POST /api/speak": async (req, res) => {
      const v = voiceKey(config(), env);
      if (!v) throw new HttpError(404, "Speaking needs a voice key.");
      const body = await readJson(req);
      const text = str(body.text, 4_000).trim();
      if (!text) throw new HttpError(400, "Nothing to say.");
      const ctrl = untilClosed(res);
      try {
        const wav = await speak(v.service, v.key, text, deps.fetch ?? fetch, ctrl.signal);
        res.writeHead(200, { "content-type": "audio/wav", "cache-control": "no-store" });
        res.end(wav);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        log(`[voice] a segment was not said: ${String((e as Error).message ?? e).slice(0, 300)}`);
        throw new HttpError(502, "That couldn't be said just now.");
      }
    },

    "POST /api/looks": async (req, res) => {
      const body = await readJson(req);
      try {
        send(res, 200, { id: saveLook(looksDir, body) });
      } catch {
        throw new HttpError(400, "That explanation couldn't be kept.");
      }
    },

    "GET /api/looks/last": async (_req, res) => {
      // Nothing kept yet is an answer too: null.
      send(res, 200, lastLook(looksDir));
    },

    "POST /api/log": async (req, res) => {
      const body = await readJson(req);
      const text = str(body.text, 600).replace(/[\r\n]+/g, " ");
      if (text) log(text);
      send(res, 200, { ok: true });
    },

    // The terminal's `ask`: the question waits here for the page to take
    // it, and what the page says comes back to the terminal as it is said.
    "POST /api/asks": async (req, res) => {
      const body = await readJson(req);
      const id = randomUUID();
      const img = body.image as Ask["image"] | undefined;
      const image = img && typeof img.jpegBase64 === "string" && typeof img.width === "number" && typeof img.height === "number" ? { jpegBase64: img.jpegBase64, width: img.width, height: img.height } : undefined;
      asks.set(id, { question: str(body.question, 2_000), image, events: [], listeners: new Set(), taken: false });
      send(res, 200, { id });
    },
  };

  /// /api/asks/<id> and /api/asks/<id>/events.
  const askRoute = async (req: IncomingMessage, res: ServerResponse, path: string) => {
    const m = /^\/api\/asks\/([0-9a-f-]{36})(\/events)?$/.exec(path);
    const ask = m ? asks.get(m[1]) : undefined;
    if (!m || !ask) throw new HttpError(404, "That question isn't waiting any more.");
    if (!m[2] && req.method === "GET") {
      ask.taken = true;
      send(res, 200, { question: ask.question, image: ask.image });
      return;
    }
    if (m[2] && req.method === "POST") {
      const body = await readJson(req);
      const ev = { say: typeof body.say === "string" ? body.say : undefined, done: body.done === true || undefined, error: typeof body.error === "string" ? body.error : undefined };
      ask.events.push(ev);
      for (const l of ask.listeners) l.write(`data: ${JSON.stringify(ev)}\n\n`);
      if (ev.done || ev.error) setTimeout(() => asks.delete(m[1]), 60_000);
      send(res, 200, { ok: true });
      return;
    }
    if (m[2] && req.method === "GET") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      for (const ev of ask.events) res.write(`data: ${JSON.stringify(ev)}\n\n`);
      ask.listeners.add(res);
      res.on("close", () => ask.listeners.delete(res));
      return;
    }
    throw new HttpError(405, "Not here.");
  };

  /// The built page and its files; anything unknown is the page itself, so
  /// a reload on any address works.
  const staticFile = (res: ServerResponse, path: string, head: boolean) => {
    let rel: string;
    try {
      rel = decodeURIComponent(path);
    } catch {
      throw new HttpError(400, "Bad address.");
    }
    if (rel.includes("\0")) throw new HttpError(400, "Bad address.");
    const root = normalize(deps.webDir + sep);
    let file = normalize(join(root, rel));
    if (!file.startsWith(root)) throw new HttpError(404, "Not here.");
    const isFile = (p: string) => existsSync(p) && statSync(p).isFile();
    if (rel.startsWith("/models/")) {
      // The library's own folder, so models are never copied twice.
      const name = rel.slice("/models/".length);
      if (!/^[a-z0-9_]{2,40}\.glb$/.test(name)) throw new HttpError(404, "Not here.");
      file = join(deps.modelsDir, name);
    }
    const asset = isFile(file);
    if (!asset) {
      if (/\.[a-z0-9]+$/i.test(rel) && rel !== "/") throw new HttpError(404, "Not here.");
      file = join(root, "index.html");
      if (!isFile(file)) throw new HttpError(503, "The page isn't built yet. Run npm run build, then start again.");
    }
    const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
    const hashed = rel.startsWith("/assets/");
    res.writeHead(200, {
      "content-type": type,
      "content-length": String(statSync(file).size),
      "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
    });
    if (head) res.end();
    else createReadStream(file).pipe(res);
  };

  let onLan: ((on: boolean) => void) | undefined;

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-frame-options", "DENY");
    const c = config();
    const verdict = gate(
      { method: req.method ?? "GET", path, remote: req.socket.remoteAddress, host: req.headers.host, origin: req.headers.origin, marked: req.headers["x-heyclicky"] === "1", token: cookieToken(req.headers.cookie) },
      { lan: c.lan, lanHosts: lanHosts(), pairing },
    );
    if (verdict === "forbidden") return send(res, 403, { error: "Not allowed." });
    if (verdict === "pair") return send(res, 401, { error: "Type the pairing code first.", pair: true });
    const local = isLoopback(req.socket.remoteAddress);
    try {
      const route = routes[`${req.method} ${path}`];
      if (route) await route(req, res, url, local);
      else if (path.startsWith("/api/asks/")) await askRoute(req, res, path);
      else if (path.startsWith("/api/")) throw new HttpError(404, "Not here.");
      else if (req.method === "GET" || req.method === "HEAD") staticFile(res, path, req.method === "HEAD");
      else throw new HttpError(405, "Not here.");
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.message });
      else {
        log(`[server] ${req.method} ${path} failed: ${String(e).slice(0, 300)}`);
        send(res, 500, { error: "Something went wrong. Try again." });
      }
    }
  };

  return {
    handler,
    pairing,
    state,
    config,
    setOnLan: (fn: (on: boolean) => void) => (onLan = fn),
  };
}

export interface Running {
  url: string;
  port: number;
  host: string;
  pairing: Pairing;
  close: () => Promise<void>;
}

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      const a = server.address();
      resolve(typeof a === "object" && a ? a.port : port);
    });
  });
}

/// Starts the server: on this computer only, or for the whole Wi-Fi when
/// phones and tablets are let in. Settings can let them in or out while it
/// runs: the server then listens again on the same port.
export async function startServer(deps: ServerDeps & { port: number; lan?: boolean; onLanChange?: (on: boolean, running: Running) => void }): Promise<Running> {
  const app = createHandler(deps);
  const hostFor = (lan: boolean) => (lan ? "0.0.0.0" : "127.0.0.1");
  const lan = deps.lan ?? app.config().lan;
  if (lan !== app.config().lan) writeConfig(deps.home, { ...app.config(), lan });
  let server = createServer((req, res) => void app.handler(req, res));
  let host = hostFor(lan);
  const port = await listen(server, deps.port, host);
  app.state.port = port;
  const running: Running = {
    url: `http://localhost:${port}`,
    port,
    host,
    pairing: app.pairing,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  app.setOnLan(async (on) => {
    const want = hostFor(on);
    if (want === host) return;
    // Stop listening (open connections finish on their own), then listen
    // again on the other address with a fresh server.
    const old = server;
    old.close();
    old.closeIdleConnections();
    server = createServer((req, res) => void app.handler(req, res));
    try {
      await listen(server, port, want);
      host = want;
      running.host = want;
      deps.onLanChange?.(on, running);
    } catch (e) {
      (deps.log ?? console.log)(`[server] could not listen again: ${String(e)}`);
      await listen(server, port, host).catch(() => {});
    }
  });
  return running;
}
