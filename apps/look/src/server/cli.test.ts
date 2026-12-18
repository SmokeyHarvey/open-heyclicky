import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { doctorLines, parseArgs } from "./cli";
import { readConfig, writeConfig, emptyConfig } from "./config";
import { imageInfo } from "./images";
import { runSetup, type Prompter } from "./setup";

/// Answers the setup's questions from a list, and keeps what it said.
function scripted(answers: string[]): Prompter & { said: string[]; asked: string[] } {
  const said: string[] = [];
  const asked: string[] = [];
  const next = async (q: string) => (asked.push(q), answers.shift() ?? "");
  return { ask: next, secret: next, say: (l) => said.push(l), close: () => {}, said, asked };
}

describe("the terminal", () => {
  it("reads its commands and options", () => {
    expect(parseArgs([])).toMatchObject({ command: "start", open: true });
    expect(parseArgs(["--lan", "--no-open", "--port", "5000"])).toMatchObject({ command: "start", lan: true, open: false, port: 5000 });
    expect(parseArgs(["ask", "How", "does", "a", "watch", "work?", "--image", "a.png", "--text"])).toMatchObject({ command: "ask", question: "How does a watch work?", image: "a.png", text: true });
    expect(parseArgs(["ask", "--image=b.jpg", "what is this"])).toMatchObject({ question: "what is this", image: "b.jpg" });
    expect(parseArgs(["doctor"]).command).toBe("doctor");
    expect(parseArgs(["setup"]).command).toBe("setup");
    expect(parseArgs(["--help"]).command).toBe("help");
    expect(parseArgs(["--port", "nope"]).port).toBeUndefined();
  });

  it("says what can be used without ever printing a key", () => {
    const home = mkdtempSync(join(tmpdir(), "jl-doc-"));
    writeConfig(home, { ...emptyConfig(), keys: { tripo: "tripo-secret-1" } });
    const lines = doctorLines(home, { OPENAI_API_KEY: "sk-secret-1" }, (e) => (e === "claude" ? "/usr/local/bin/claude" : null)).join("\n");
    expect(lines).not.toContain("secret");
    expect(lines).toContain("OpenAI key: set (from OPENAI_API_KEY)");
    expect(lines).toContain("3D model key (Tripo): saved");
    expect(lines).toContain("Claude subscription (Claude Code): found at /usr/local/bin/claude");
    expect(lines).toContain("ChatGPT subscription (Codex): not found");
    expect(lines).toContain("Thinks with: the OpenAI key");
  });

  it("sets up keys and choices in the terminal, saved for their owner only", async () => {
    const home = mkdtempSync(join(tmpdir(), "jl-setup-"));
    const saved = { ...process.env };
    for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DEEPGRAM_API_KEY", "ELEVENLABS_API_KEY", "FISH_API_KEY", "TRIPO_API_KEY"]) delete process.env[k];
    try {
      // Think: OpenAI key; key; no Anthropic key; voice: ElevenLabs; its key; no Tripo key; phones: yes.
      const p = scripted(["2", "sk-openai-test-1", "", "4", "xi-test-key-1", "", "y"]);
      expect(await runSetup(home, p)).toBe(0);
      const c = readConfig(home);
      expect(c).toMatchObject({ think: "openai", voice: "elevenlabs", lan: true, keys: { openai: "sk-openai-test-1", elevenlabs: "xi-test-key-1" } });
      if (process.platform !== "win32") expect(statSync(join(home, "config.json")).mode & 0o777).toBe(0o600);
      expect(p.said.join("\n")).not.toContain("sk-openai-test-1");
      // Again: Enter keeps everything, a dash forgets a key.
      const again = scripted(["", "-", "", "", "", "", ""]);
      expect(await runSetup(home, again)).toBe(0);
      expect(readConfig(home).keys).toEqual({ elevenlabs: "xi-test-key-1" });
    } finally {
      process.env = saved;
    }
  });

  it("reads a picture's kind and size from its own header", () => {
    const png = Buffer.alloc(32);
    png[0] = 0x89;
    png.write("PNG", 1, "ascii");
    png.writeUInt32BE(640, 16);
    png.writeUInt32BE(480, 20);
    expect(imageInfo(png)).toEqual({ mime: "image/png", width: 640, height: 480 });
    // SOI, an APP0 segment, then SOF0 with height 300 and width 400.
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0x90, 0x03, 0, 0, 0, 0, 0, 0]);
    expect(imageInfo(jpeg)).toEqual({ mime: "image/jpeg", width: 400, height: 300 });
    expect(imageInfo(Buffer.from("hello world, not a picture"))).toBeNull();
  });
});
