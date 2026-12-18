import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { askEngine, claudeArgs, claudeInput, codexArgs, findEngine, firstJson, modelArg, readClaude, readCodex, scrubbedEnv, winQuote, type ChildLike, type EngineDeps, type SpawnLike } from "./engines";

/// A stand-in for the app: keeps how it was started, its input and the
/// files it was handed, then prints what the test gave it.
function fakeApp(out: string | ((call: Call) => string), opts: { code?: number; hang?: boolean } = {}) {
  const calls: Call[] = [];
  const spawn: SpawnLike = (cmd, args, o) => {
    const ee = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const call: Call = { cmd, args, cwd: o.cwd, env: o.env, stdin: "", files: {}, killed: false };
    calls.push(call);
    // What the app reads from the files it is given, while they exist.
    for (const flag of ["--system-prompt-file", "-i"]) {
      const i = args.indexOf(flag);
      if (i >= 0) call.files[flag] = readFileSync(args[i + 1]);
    }
    let input = "";
    stdin.on("data", (c) => (input += c));
    stdin.on("end", () => {
      call.stdin = input;
      if (opts.hang) return;
      setTimeout(() => {
        stdout.end(typeof out === "function" ? out(call) : out);
        stderr.end();
        setTimeout(() => ee.emit("close", opts.code ?? 0), 5);
      }, 5);
    });
    const child: ChildLike = {
      pid: 4242,
      stdin,
      stdout,
      stderr,
      on: (ev: string, fn: (...a: unknown[]) => void) => ee.on(ev, fn),
      kill: () => {
        call.killed = true;
        setTimeout(() => ee.emit("close", null), 1);
        return true;
      },
    } as ChildLike;
    return child;
  };
  return { spawn, calls };
}

interface Call {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin: string;
  files: Record<string, Buffer>;
  killed: boolean;
}

function deps(spawn: SpawnLike, extra: Partial<EngineDeps> = {}): EngineDeps {
  const dir = mkdtempSync(join(tmpdir(), "jl-engine-"));
  return { spawn, find: (e) => `/fake/bin/${e}`, env: { PATH: "/usr/bin", HOME: "/home/x", ANTHROPIC_API_KEY: "sk-ant-stray", OPENAI_API_KEY: "sk-stray", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDECODE: "1" }, workDir: dir, tmpDir: dir, platform: "darwin", ...extra };
}

const after = (argv: string[], flag: string) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
};

const READY = '{"type":"result","subtype":"success","is_error":false,"api_error_status":null,"result":"ready"}';

describe("thinking with the person's own subscription", () => {
  it("starts Claude Code as documented, with the prompt on its input", async () => {
    const app = fakeApp(READY);
    const d = deps(app.spawn);
    expect(await askEngine("claude", { system: "You are Jelly.", prompt: "What is up?", json: false }, d)).toBe("ready");
    const c = app.calls[0];
    expect(c.cmd).toBe("/fake/bin/claude");
    expect(c.args.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    for (const flag of ["--no-session-persistence", "--strict-mcp-config"]) expect(c.args).toContain(flag);
    expect(after(c.args, "--max-turns")).toBe("1");
    expect(after(c.args, "--tools")).toBe("");
    expect(after(c.args, "--setting-sources")).toBe("project");
    expect(after(c.args, "--model")).toBe("sonnet");
    expect(c.args).not.toContain("--input-format");
    // The prompt and the instructions never ride on the command line.
    expect(c.args.some((a) => a.includes("What is up") || a.includes("You are Jelly"))).toBe(false);
    expect(c.stdin).toBe("What is up?");
    expect(c.files["--system-prompt-file"].toString()).toBe("You are Jelly.");
    expect(existsSync(after(c.args, "--system-prompt-file")!)).toBe(false);
    expect(c.cwd).toBe(d.workDir);
    // A stray key is never billed in place of the sign-in.
    expect(c.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(c.env.CLAUDECODE).toBeUndefined();
    expect(c.env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined();
    expect(c.env.HOME).toBe("/home/x");
  });

  it("sends a picture to Claude as one message on its input", async () => {
    const app = fakeApp(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "red" }) + "\n");
    expect(await askEngine("claude", { system: "s", prompt: "What colour?", jpeg: Buffer.from([0xff, 0xd8, 0xff]), json: false }, deps(app.spawn))).toBe("red");
    const c = app.calls[0];
    expect(after(c.args, "--input-format")).toBe("stream-json");
    const sent = JSON.parse(c.stdin.trim());
    expect(sent.message.content[0].text).toBe("What colour?");
    expect(sent.message.content[1].source).toEqual({ type: "base64", media_type: "image/jpeg", data: "/9j/" });
  });

  it("asks for JSON in words and takes it out of the answer", async () => {
    const out = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: 'Here it is:\n```json\n{"kind": "a", "n": [1, 2]}\n```\nDone.' });
    const app = fakeApp(out);
    expect(await askEngine("claude", { system: "Plan it.", prompt: "this", json: true }, deps(app.spawn))).toBe('{"kind": "a", "n": [1, 2]}');
    expect(app.calls[0].files["--system-prompt-file"].toString()).toMatch(/Reply with one JSON value only\./);
  });

  it("finds the first JSON value, whatever is around it", () => {
    expect(firstJson("[1] and {\"a\":2}")).toBe("[1]");
    expect(firstJson('a { b then {"a": "}"} x')).toBe('{"a": "}"}');
    expect(firstJson('{"s": "a \\" quote {"}')).toBe('{"s": "a \\" quote {"}');
    expect(firstJson("no json here")).toBeNull();
    expect(firstJson("{ broken")).toBeNull();
  });

  it("says a failure in one plain sentence", async () => {
    const plain = (e: string) => {
      expect(e).not.toMatch(/exit|is_error|http|\u2014|\u2013/);
      expect(e.endsWith(".")).toBe(true);
    };
    const signedOut = fakeApp('{"type":"result","subtype":"error_during_execution","is_error":true,"result":"Invalid API key · Please run /login"}');
    const e1 = await askEngine("claude", { system: "s", prompt: "p", json: false }, deps(signedOut.spawn)).catch((e) => e.message);
    expect(e1).toBe("Claude didn't answer. Check that it is signed in, then try again.");
    plain(e1);
    const empty = fakeApp('{"type":"result","subtype":"success","is_error":false,"result":""}');
    plain(await askEngine("claude", { system: "s", prompt: "p", json: false }, deps(empty.spawn)).catch((e) => e.message));
    const limited = fakeApp('{"type":"result","subtype":"success","is_error":true,"result":"You\'ve hit your limit"}');
    expect(await askEngine("claude", { system: "s", prompt: "p", json: false }, deps(limited.spawn)).catch((e) => e.message)).toBe("Your AI app has reached its usage limit. Try again later.");
    const missing = await askEngine("codex", { system: "s", prompt: "p", json: false }, { ...deps(empty.spawn), find: () => null }).catch((e) => e.message);
    expect(missing).toBe("ChatGPT's command-line app isn't on this computer.");
    const broken: SpawnLike = () => {
      throw new Error("ENOENT");
    };
    expect(await askEngine("codex", { system: "s", prompt: "p", json: false }, deps(broken)).catch((e) => e.message)).toBe("ChatGPT didn't start. Check it is installed, then try again.");
  });

  it("ends the app when the explanation stops waiting, and at the time limit", async () => {
    const app = fakeApp(READY, { hang: true });
    const ctrl = new AbortController();
    const p = askEngine("claude", { system: "s", prompt: "p", json: false, signal: ctrl.signal }, deps(app.spawn));
    setTimeout(() => ctrl.abort(), 30);
    expect(await p.catch((e) => e.kind)).toBe("stopped");
    expect(app.calls[0].killed).toBe(true);
    const slow = fakeApp(READY, { hang: true });
    expect(await askEngine("claude", { system: "s", prompt: "p", json: false }, deps(slow.spawn, { limitMs: 40 })).catch((e) => e.message)).toBe("Claude took too long to answer. Try again.");
    expect(slow.calls[0].killed).toBe(true);
  });

  it("starts Codex read-only with the instructions ahead of the prompt, the picture as a private file", async () => {
    const lines = [{ type: "item.completed", item: { type: "agent_message", text: "ready" } }, { type: "turn.completed", usage: { input_tokens: 5, output_tokens: 1 } }];
    const app = fakeApp(lines.map((l) => JSON.stringify(l) + "\n").join(""));
    const d = deps(app.spawn);
    expect(await askEngine("codex", { system: "Be brief.", prompt: "Say ready.", json: false }, d)).toBe("ready");
    expect(app.calls[0].args).toEqual(["exec", "--json", "-s", "read-only", "--skip-git-repo-check", "--ephemeral", "-"]);
    expect(app.calls[0].stdin).toBe("Be brief.\n\nSay ready.");
    expect(app.calls[0].env.OPENAI_API_KEY).toBeUndefined();
    expect(await askEngine("codex", { system: "s", prompt: "p", jpeg: Buffer.from([0xff, 0xd8]), json: false }, d)).toBe("ready");
    const file = after(app.calls[1].args, "-i")!;
    expect([...app.calls[1].files["-i"]]).toEqual([0xff, 0xd8]);
    expect(file.endsWith("picture.jpg")).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  it("reads both shapes of Codex's events, and its failures", () => {
    const r = { limited: false } as { result?: string; failed?: string; limited: boolean };
    readCodex(r, JSON.stringify({ id: "0", msg: { type: "agent_message", message: "older shape" } }));
    expect(r.result).toBe("older shape");
    readCodex(r, JSON.stringify({ type: "turn.failed", error: { message: "You've hit your usage limit" } }));
    expect(r.failed).toMatch(/usage limit/);
    expect(r.limited).toBe(true);
    const c = { limited: false } as { result?: string; failed?: string; limited: boolean };
    readClaude(c, JSON.stringify([{ type: "rate_limit_event", rate_limit_info: { status: "rejected" } }, { type: "result", subtype: "success", result: "x" }]));
    expect(c.limited).toBe(true);
    expect(c.result).toBe("x");
    readClaude(c, "not json");
    expect(c.result).toBe("x");
  });

  it("builds the arguments as documented", () => {
    expect(codexArgs("/p.jpg", "gpt-x", "low")).toEqual(["exec", "-i", "/p.jpg", "--json", "-s", "read-only", "--skip-git-repo-check", "--ephemeral", "-m", "gpt-x", "-c", 'model_reasoning_effort="low"', "-"]);
    const a = claudeArgs("/s.txt", "opus", "high", true);
    expect(after(a, "--model")).toBe("opus");
    expect(after(a, "--effort")).toBe("high");
    expect(after(a, "--system-prompt-file")).toBe("/s.txt");
    expect(after(a, "--input-format")).toBe("stream-json");
    expect(claudeInput("hi")).toBe("hi");
    expect(JSON.parse(claudeInput("hi", Buffer.from([1]), "image/png")).message.content[1].source.media_type).toBe("image/png");
    expect(modelArg("claude")).toBe("sonnet");
    expect(modelArg("claude", "default")).toBeNull();
    expect(modelArg("claude", "opus")).toBe("opus");
    expect(modelArg("codex")).toBeNull();
    expect(modelArg("codex", "gpt-x")).toBe("gpt-x");
  });

  it("finds the app on PATH or where installers put it, and quotes for Windows' shell", () => {
    const seen: string[] = [];
    const isFile = (p: string) => (seen.push(p), p === "/home/x/.local/bin/claude");
    expect(findEngine("claude", { env: { PATH: "/a:/b" }, platform: "darwin", home: "/home/x", isFile })).toBe("/home/x/.local/bin/claude");
    expect(seen.slice(0, 2)).toEqual(["/a/claude", "/b/claude"]);
    expect(findEngine("codex", { env: { PATH: "" }, platform: "linux", home: "/h", isFile: () => false })).toBeNull();
    const win: string[] = [];
    findEngine("claude", { env: { PATH: "C:\\tools" }, platform: "win32", home: "C:\\Users\\x", isFile: (p) => (win.push(p), false) });
    expect(win.slice(0, 2).map((p) => p.split(/[\\/]/).pop())).toEqual(["claude.exe", "claude.cmd"]);
    expect(winQuote("")).toBe('""');
    expect(winQuote('a "b"')).toBe('"a \\"b\\""');
    expect(scrubbedEnv("codex", { PATH: "/x", CODEX_API_KEY: "k", TRIPO_API_KEY: "t" }, ["/extra"]).PATH?.startsWith("/extra")).toBe(true);
    expect(scrubbedEnv("codex", { CODEX_API_KEY: "k", TRIPO_API_KEY: "t" }).CODEX_API_KEY).toBeUndefined();
  });
});
