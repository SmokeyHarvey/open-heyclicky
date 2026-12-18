import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import type { ChildLike, SpawnLike } from "./engines";
import { startServer, type Running } from "./server";
import { wavOfPcm } from "./voice";

const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const MARK = { "x-heyclicky": "1", "content-type": "application/json" };

/// The services, answered here: what was asked of each is kept.
function services() {
  const calls: { url: string; init: RequestInit }[] = [];
  let status = 200;
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (status !== 200) return new Response(JSON.stringify({ error: { message: "bad key" } }), { status });
    if (url.endsWith("/chat/completions")) return new Response(JSON.stringify({ choices: [{ message: { content: '{"segments":[]}' } }] }));
    if (url.endsWith("/images/generations")) return new Response(JSON.stringify({ data: [{ b64_json: "SlBH" }] }));
    if (url.endsWith("/audio/speech")) return new Response(new Uint8Array([1, 2, 3, 4]));
    if (url.endsWith("/audio/transcriptions")) return new Response(JSON.stringify({ text: "how does it work" }));
    return new Response("not here", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls, fail: (s: number) => (status = s) };
}

/// Claude Code, answered here.
function fakeClaude(result: string) {
  const runs: { args: string[]; stdin: string }[] = [];
  const spawn: SpawnLike = (_cmd, args) => {
    const ee = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const run = { args, stdin: "" };
    runs.push(run);
    stdin.on("data", (c) => (run.stdin += c));
    stdin.on("end", () => {
      stdout.end(JSON.stringify({ type: "result", subtype: "success", is_error: false, result }) + "\n");
      setTimeout(() => ee.emit("close", 0), 5);
    });
    return { pid: 1, stdin, stdout, stderr: new PassThrough(), on: (ev: string, fn: () => void) => ee.on(ev, fn), kill: () => true } as unknown as ChildLike;
  };
  return { spawn, runs };
}

let running: Running | null = null;
afterEach(async () => {
  await running?.close();
  running = null;
});

async function serve(opts: { env?: NodeJS.ProcessEnv; claude?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), "jl-home-"));
  const web = mkdtempSync(join(tmpdir(), "jl-web-"));
  mkdirSync(join(web, "assets"));
  writeFileSync(join(web, "index.html"), "<!doctype html><title>Open HeyClicky</title>");
  writeFileSync(join(web, "assets", "app.js"), "console.log(1)");
  const models = mkdtempSync(join(tmpdir(), "jl-models-"));
  writeFileSync(join(models, "dog.glb"), GLB);
  const svc = services();
  const claude = fakeClaude('Sure: {"segments": [{"say": "Hi."}]}');
  const lines: string[] = [];
  running = await startServer({
    home,
    webDir: web,
    modelsDir: models,
    env: opts.env ?? {},
    fetch: svc.f,
    spawn: claude.spawn,
    findEngine: (e) => (opts.claude && e === "claude" ? "/fake/claude" : null),
    log: (l) => lines.push(l),
    lanHosts: () => [],
    port: 0,
    lan: false,
  });
  const base = `http://127.0.0.1:${running.port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = MARK) => fetch(base + path, { method: "POST", headers, body: typeof body === "string" || body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body) });
  return { home, base, svc, claude, lines, post };
}

describe("the local server", () => {
  it("serves the page, its files and the free models, and nothing outside them", async () => {
    const { base } = await serve();
    expect(await (await fetch(`${base}/`)).text()).toContain("<title>Open HeyClicky</title>");
    expect(await (await fetch(`${base}/some/view`)).text()).toContain("Open HeyClicky");
    const js = await fetch(`${base}/assets/app.js`);
    expect(js.headers.get("content-type")).toMatch(/javascript/);
    expect(js.headers.get("cache-control")).toMatch(/immutable/);
    const dog = await fetch(`${base}/models/dog.glb`);
    expect(dog.headers.get("content-type")).toBe("model/gltf-binary");
    expect(new Uint8Array(await dog.arrayBuffer())).toEqual(GLB);
    expect((await fetch(`${base}/models/cat.glb`)).status).toBe(404);
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
    // A walk out of the folder lands back on the page, never on the file.
    expect(await (await fetch(`${base}/%2e%2e/%2e%2e/etc/passwd`)).text()).toContain("<title>Open HeyClicky</title>");
    expect((await fetch(`${base}/..%2f..%2fetc%2fhosts.txt`)).status).toBe(404);
  });

  it("refuses calls another site's page could make", async () => {
    const { post } = await serve({ env: { OPENAI_API_KEY: "sk-test-key-1" } });
    expect((await post("/api/think", { system: "s", user: "u" }, { "content-type": "text/plain" })).status).toBe(403);
    expect((await post("/api/think", { system: "s", user: "u" }, { ...MARK, origin: "https://elsewhere.example" })).status).toBe(403);
  });

  it("says what can be used, never a key", async () => {
    const { base } = await serve({ env: { OPENAI_API_KEY: "sk-test-key-1", TRIPO_API_KEY: "tripo-secret-1" } });
    const res = await fetch(`${base}/api/status`);
    const text = await res.text();
    expect(text).not.toContain("sk-test-key-1");
    expect(text).not.toContain("tripo-secret-1");
    const s = JSON.parse(text);
    expect(s).toMatchObject({ thinks: "openai", pictures: true, models: true, voice: "off", voiceReady: false });
    expect(s.keys.openai).toEqual({ set: true, fromEnv: true });
  });

  it("thinks with the OpenAI key, as Look did, and says a refused key plainly", async () => {
    const { post, svc, lines } = await serve({ env: { OPENAI_API_KEY: "sk-test-key-1" } });
    const res = await post("/api/think", { as: "json", system: "SYS", user: "USER", image: "QUJD" });
    expect(await res.json()).toEqual({ text: '{"segments":[]}' });
    const sent = JSON.parse(String(svc.calls[0].init.body));
    expect(sent.model).toBe("gpt-6.2-sol");
    expect(sent.reasoning_effort).toBe("low");
    expect(sent.messages[1].content[1].image_url.url).toBe("data:image/jpeg;base64,QUJD");
    expect(lines.some((l) => l.includes("answered by the OpenAI key"))).toBe(true);
    expect(lines.join("\n")).not.toContain("sk-test-key-1");
    svc.fail(401);
    const refused = await post("/api/think", { as: "json", system: "s", user: "u" });
    expect(refused.status).toBe(401);
    expect((await refused.json()).error).toBe("That AI key was not accepted. Check it in Settings.");
  });

  it("thinks with the Claude subscription when that is what there is", async () => {
    const { post, claude, lines, svc } = await serve({ claude: true });
    const res = await post("/api/think", { as: "json", system: "SYS", user: "USER" });
    expect(await res.json()).toEqual({ text: '{"segments": [{"say": "Hi."}]}' });
    expect(claude.runs[0].stdin).toBe("USER");
    expect(svc.calls.length).toBe(0);
    expect(lines.some((l) => l.includes("answered by the Claude subscription through Claude Code"))).toBe(true);
  });

  it("says plainly when nothing can think yet", async () => {
    const { post } = await serve();
    const res = await post("/api/think", { system: "s", user: "u" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/Open Settings/);
  });

  it("saves Settings for its owner only and never sends a key back", async () => {
    const { post, home, base } = await serve();
    const res = await post("/api/settings", { think: "anthropic", voice: "deepgram", keys: { anthropic: "sk-ant-secret-1", deepgram: "dg-secret-12345" } });
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain("secret");
    expect(JSON.parse(text)).toMatchObject({ think: "anthropic", thinks: "anthropic", voice: "deepgram", voiceReady: true });
    const file = join(home, "config.json");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8")).keys.deepgram).toBe("dg-secret-12345");
    expect((await post("/api/settings", { think: "magic" })).status).toBe(400);
    expect((await (await fetch(`${base}/api/status`)).json()).think).toBe("anthropic");
  });

  it("hears and speaks with the voice key, and has no voice without one", async () => {
    const { post, svc } = await serve({ env: { OPENAI_API_KEY: "sk-test-key-1" } });
    expect((await post("/api/speak", { text: "Hi." })).status).toBe(404);
    await post("/api/settings", { voice: "openai" });
    const spoken = await post("/api/speak", { text: "Hi." });
    expect(spoken.headers.get("content-type")).toBe("audio/wav");
    const wav = Buffer.from(await spoken.arrayBuffer());
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect([...wav.subarray(44)]).toEqual([1, 2, 3, 4]);
    const heard = await post("/api/hear?name=Saturn%20V", wavOfPcm(new Uint8Array(3200), 16_000), { "x-heyclicky": "1", "content-type": "audio/wav" });
    expect(await heard.json()).toEqual({ text: "how does it work" });
    const form = svc.calls.find((c) => c.url.endsWith("/audio/transcriptions"))!.init.body as FormData;
    expect(form.get("prompt")).toBe("Saturn V");
    expect((await post("/api/hear", "not a recording", { "x-heyclicky": "1" })).status).toBe(400);
  });

  it("makes pictures only with the OpenAI key, and hands out library models", async () => {
    const none = await serve();
    expect((await none.post("/api/picture", { prompt: "a harbour" })).status).toBe(404);
    expect((await none.post("/api/model3d", { prompt: "a red car" })).status).toBe(404);
    const lib = await none.post("/api/model3d", { library: "dog" });
    expect(new Uint8Array(await lib.arrayBuffer())).toEqual(GLB);
    expect((await none.post("/api/model3d", { library: "../dog" })).status).toBe(404);
    await running!.close();
    const keyed = await serve({ env: { OPENAI_API_KEY: "sk-test-key-1" } });
    expect(await (await keyed.post("/api/picture", { prompt: "a harbour" })).json()).toEqual({ jpegBase64: "SlBH", mime: "image/jpeg" });
  });

  it("keeps the last explanation with its pictures, for a follow-up after a reload", async () => {
    const { post, base, home } = await serve();
    expect(await (await fetch(`${base}/api/looks/last`)).json()).toBeNull();
    const explained = { question: "What is this?", plan: { json: { segments: [] }, title: "T", say: "S" }, region: { x: 1, y: 2, w: 3, h: 4 }, picture: { jpegBase64: "QUJD", width: 10, height: 8 } };
    const saved = await post("/api/looks", { question: "What is this?", explained, picture: explained.picture, screen: { jpegBase64: "REVG", width: 100, height: 80 }, area: [5, 6, 10, 8] });
    const { id } = await saved.json();
    expect(JSON.parse(readFileSync(join(home, "looks", `${id}.json`), "utf8")).explained.picture).toBeUndefined();
    const last = await (await fetch(`${base}/api/looks/last`)).json();
    expect(last.question).toBe("What is this?");
    expect(last.explained.picture).toEqual({ jpegBase64: "QUJD", width: 10, height: 8 });
    expect(last.screen).toEqual({ jpegBase64: "REVG", width: 100, height: 80 });
    expect(last.area).toEqual([5, 6, 10, 8]);
  });

  it("hands a question from the terminal to the page and streams back what is said", async () => {
    const { post, base } = await serve();
    const { id } = await (await post("/api/asks", { question: "How does a watch work?" })).json();
    expect(await (await fetch(`${base}/api/asks/${id}`)).json()).toEqual({ question: "How does a watch work?" });
    await post(`/api/asks/${id}/events`, { say: "This is the dial." });
    const stream = await fetch(`${base}/api/asks/${id}/events`);
    await post(`/api/asks/${id}/events`, { done: true });
    const reader = stream.body!.getReader();
    let text = "";
    while (!text.includes('"done":true')) text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(text).toContain('data: {"say":"This is the dial."}');
    expect((await fetch(`${base}/api/asks/00000000-0000-0000-0000-000000000000`)).status).toBe(404);
  });
});
