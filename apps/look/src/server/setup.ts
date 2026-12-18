import { createInterface } from "node:readline/promises";
import { join } from "node:path";
import { applyPatch, ConfigError, keyOf, KEY_ENV, readConfig, voiceOf, writeConfig, type ConfigPatch, type KeyName, type ThinkChoice, type VoiceChoice } from "./config";
import { findEngine } from "./engines";

/// `heyclicky setup`: the same choices as the Settings page, asked in
/// the terminal. Keys are typed without being shown, kept in the settings
/// file only its owner can read, and never printed.

export interface Prompter {
  ask(question: string): Promise<string>;
  secret(question: string): Promise<string>;
  say(line: string): void;
  close(): void;
}

/// Reads one line without showing what is typed.
function hiddenLine(question: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY) {
    const rl = createInterface({ input, output: process.stdout, terminal: false });
    return rl.question(question).finally(() => rl.close());
  }
  return new Promise((resolve) => {
    process.stdout.write(question);
    let typed = "";
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          input.setRawMode(false);
          input.pause();
          input.off("data", onData);
          process.stdout.write("\n");
          resolve(typed);
          return;
        }
        if (ch === "\u0003") {
          input.setRawMode(false);
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") {
          if (typed) {
            typed = typed.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        typed += ch;
        process.stdout.write("*");
      }
    };
    input.on("data", onData);
  });
}

function terminalPrompter(): Prompter {
  let rl: ReturnType<typeof createInterface> | null = null;
  const open = () => (rl ??= createInterface({ input: process.stdin, output: process.stdout }));
  return {
    ask: (q) => open().question(q),
    secret: async (q) => {
      rl?.close();
      rl = null;
      return hiddenLine(q);
    },
    say: (line) => console.log(line),
    close: () => rl?.close(),
  };
}

const THINK_OPTIONS: { id: ThinkChoice; words: string }[] = [
  { id: "auto", words: "Whatever is ready (an AI key first)" },
  { id: "openai", words: "My OpenAI key" },
  { id: "anthropic", words: "My Anthropic key" },
  { id: "claude", words: "My Claude subscription (Claude Code)" },
  { id: "codex", words: "My ChatGPT subscription (Codex)" },
];

const VOICE_OPTIONS: { id: VoiceChoice; words: string }[] = [
  { id: "off", words: "No voice: type questions, read captions" },
  { id: "openai", words: "Same as my OpenAI key" },
  { id: "deepgram", words: "Deepgram" },
  { id: "elevenlabs", words: "ElevenLabs" },
  { id: "fish", words: "Fish Audio" },
];

async function choose<T extends string>(p: Prompter, title: string, options: { id: T; words: string }[], current: T): Promise<T> {
  p.say(`\n${title}`);
  options.forEach((o, i) => p.say(`  ${i + 1}. ${o.words}${o.id === current ? " (now)" : ""}`));
  for (;;) {
    const a = (await p.ask("Choose a number, or press Enter to keep it: ")).trim();
    if (!a) return current;
    const n = Number(a);
    if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1].id;
    p.say("Type one of the numbers shown.");
  }
}

/// Asks for one key: Enter keeps it, a dash forgets it.
async function askKey(p: Prompter, home: string, name: KeyName, label: string, patch: ConfigPatch) {
  const { from } = keyOf(readConfig(home), name, process.env);
  if (from === "env") {
    p.say(`${label}: set in your terminal (${KEY_ENV[name]}), so it is used as it is.`);
    return;
  }
  const typed = (await p.secret(`${label}${from ? " (saved; Enter keeps it, - forgets it)" : " (Enter to skip)"}: `)).trim();
  if (!typed) return;
  patch.keys = { ...patch.keys, [name]: typed === "-" ? null : typed };
}

export async function runSetup(home: string, p: Prompter = terminalPrompter()): Promise<number> {
  try {
    const config = readConfig(home);
    const patch: ConfigPatch = {};
    p.say("Open HeyClicky setup. Your keys stay on this computer.");
    const found = { claude: !!findEngine("claude"), codex: !!findEngine("codex") };
    p.say(`Claude Code is ${found.claude ? "on this computer" : "not on this computer"}. Codex is ${found.codex ? "on this computer" : "not on this computer"}.`);
    patch.think = await choose(p, "How should it think?", THINK_OPTIONS, config.think);
    if (patch.think !== "claude" && patch.think !== "codex") {
      await askKey(p, home, "openai", "\nOpenAI key", patch);
      await askKey(p, home, "anthropic", "Anthropic key", patch);
    }
    patch.voice = await choose(p, "Voice: hear your questions and speak the answers?", VOICE_OPTIONS, voiceOf(config));
    if (patch.voice === "openai" && !keyOf(applyPatch(config, patch), "openai", process.env).key) await askKey(p, home, "openai", "OpenAI key", patch);
    if (patch.voice === "deepgram" || patch.voice === "elevenlabs" || patch.voice === "fish") {
      const label = { deepgram: "Deepgram key", elevenlabs: "ElevenLabs key", fish: "Fish Audio key" }[patch.voice];
      await askKey(p, home, patch.voice, label, patch);
    }
    p.say("\nReal 3D models made from a description need a Tripo key. Without one, the free models are used.");
    await askKey(p, home, "tripo", "Tripo key", patch);
    const lan = (await p.ask(`\nLet phones and tablets on the same Wi-Fi open it? They type a code first. (y/n, Enter keeps ${config.lan ? "yes" : "no"}): `)).trim().toLowerCase();
    if (lan === "y" || lan === "yes") patch.lan = true;
    if (lan === "n" || lan === "no") patch.lan = false;
    try {
      writeConfig(home, applyPatch(config, patch));
    } catch (e) {
      p.say(e instanceof ConfigError ? e.message : "That didn't save. Try again.");
      return 1;
    }
    p.say(`\nSaved in ${join(home, "config.json")}. Only you can read that file.`);
    p.say("Start Open HeyClicky with: npm start (or heyclicky)");
    return 0;
  } finally {
    p.close();
  }
}
