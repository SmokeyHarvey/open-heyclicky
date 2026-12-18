import { mkdtempSync, readFileSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyPatch, emptyConfig, homeDir, keyOf, readConfig, voiceKey, voiceOf, writeConfig } from "./config";
import { pickThinker, thinkOrder } from "./think";

const home = () => mkdtempSync(join(tmpdir(), "jl-config-"));
const posix = process.platform !== "win32";

describe("settings and keys", () => {
  it("are written for their owner only, and read back", () => {
    const h = home();
    const saved = writeConfig(h, { ...emptyConfig(), think: "claude", keys: { openai: "sk-test-123456" }, lan: true });
    expect(saved.think).toBe("claude");
    expect(readConfig(h)).toEqual(saved);
    if (posix) expect(statSync(join(h, "config.json")).mode & 0o777).toBe(0o600);
    // A file someone opened up is closed again on the next save.
    if (posix) chmodSync(join(h, "config.json"), 0o644);
    writeConfig(h, saved);
    if (posix) expect(statSync(join(h, "config.json")).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(join(h, "config.json"), "utf8")).keys.openai).toBe("sk-test-123456");
  });

  it("fall back to the defaults when the file is missing or broken, and drop what isn't a setting", () => {
    const h = home();
    expect(readConfig(h)).toEqual(emptyConfig());
    writeFileSync(join(h, "config.json"), "{ not json");
    expect(readConfig(h)).toEqual(emptyConfig());
    writeFileSync(join(h, "config.json"), JSON.stringify({ think: "magic", voice: "deepgram", keys: { openai: " sk-x ", other: "y" }, port: 99999 }));
    expect(readConfig(h)).toEqual({ think: "auto", voice: "deepgram", keys: { openai: "sk-x" }, lan: false });
  });

  it("take keys from the environment first", () => {
    const c = { ...emptyConfig(), keys: { openai: "from-file-123" } };
    expect(keyOf(c, "openai", { OPENAI_API_KEY: "from-env-123" })).toEqual({ key: "from-env-123", from: "env" });
    expect(keyOf(c, "openai", {})).toEqual({ key: "from-file-123", from: "file" });
    expect(keyOf(c, "tripo", {})).toEqual({ key: null, from: null });
    expect(homeDir({ HEYCLICKY_HOME: "/x/y" })).toBe("/x/y");
  });

  it("keep the voice off until a voice key or a choice says otherwise", () => {
    const c = emptyConfig();
    expect(voiceOf(c, { OPENAI_API_KEY: "sk-1" })).toBe("off");
    expect(voiceOf(c, { FISH_API_KEY: "f-1" })).toBe("fish");
    // "Same as my OpenAI key".
    const same = { ...c, voice: "openai" as const };
    expect(voiceKey(same, { OPENAI_API_KEY: "sk-1" })).toEqual({ service: "openai", key: "sk-1" });
    expect(voiceKey(same, {})).toBeNull();
    expect(voiceKey({ ...c, voice: "elevenlabs", keys: { elevenlabs: "xi-1234567" } }, {})).toEqual({ service: "elevenlabs", key: "xi-1234567" });
  });

  it("change only through the choices Settings offers", () => {
    const c = emptyConfig();
    const next = applyPatch(c, { think: "codex", voice: "deepgram", lan: true, keys: { deepgram: " dg-1234567890 ", nope: "x" } });
    expect(next).toEqual({ think: "codex", voice: "deepgram", lan: true, keys: { deepgram: "dg-1234567890" } });
    expect(applyPatch(next, { keys: { deepgram: null } }).keys).toEqual({});
    expect(() => applyPatch(c, { think: "magic" })).toThrow(/options/);
    expect(() => applyPatch(c, { keys: { openai: "has spaces in it" } })).toThrow(/doesn't look right/);
  });

  it("pick what thinks: the choice first, then an AI key, then a subscription on this computer", () => {
    expect(thinkOrder("auto")).toEqual(["openai", "anthropic", "claude", "codex"]);
    expect(thinkOrder("codex")).toEqual(["codex", "openai", "anthropic", "claude"]);
    const none = () => null;
    const claudeHere = (e: string) => (e === "claude" ? "/bin/claude" : null);
    expect(pickThinker(emptyConfig(), {}, none)).toBeNull();
    expect(pickThinker(emptyConfig(), {}, claudeHere)).toEqual({ kind: "cli", engine: "claude", bin: "/bin/claude" });
    expect(pickThinker(emptyConfig(), { OPENAI_API_KEY: "sk-1" }, claudeHere)).toEqual({ kind: "key", service: "openai", key: "sk-1" });
    expect(pickThinker({ ...emptyConfig(), think: "claude" }, { OPENAI_API_KEY: "sk-1" }, claudeHere)).toMatchObject({ kind: "cli", engine: "claude" });
    // Chosen but not there: the next that is.
    expect(pickThinker({ ...emptyConfig(), think: "codex" }, { ANTHROPIC_API_KEY: "ak" }, claudeHere)).toMatchObject({ kind: "key", service: "anthropic" });
  });
});
