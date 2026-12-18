import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/// The person's settings and keys: environment variables first, then
/// `~/.heyclicky/config.json`, which only its owner can read (mode 0600).
/// Keys stay on this computer, in this process: the page only ever learns
/// whether one is set, never the key.

export type KeyName = "openai" | "anthropic" | "deepgram" | "elevenlabs" | "fish" | "tripo";
export const KEY_NAMES: readonly KeyName[] = ["openai", "anthropic", "deepgram", "elevenlabs", "fish", "tripo"];

/// The variable each key can come from.
export const KEY_ENV: Record<KeyName, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  deepgram: "DEEPGRAM_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
  fish: "FISH_API_KEY",
  tripo: "TRIPO_API_KEY",
};

/// How it thinks: "auto" takes the first that can be used, in the order
/// `THINK_ORDER` gives; a named choice goes first and the rest follow.
export type ThinkChoice = "auto" | "claude" | "codex" | "openai" | "anthropic";
export const THINK_CHOICES: readonly ThinkChoice[] = ["auto", "claude", "codex", "openai", "anthropic"];
/// An AI key first (the default), then a subscription already on this
/// computer, so a computer with only Claude Code still works with no key.
export const THINK_ORDER: readonly Exclude<ThinkChoice, "auto">[] = ["openai", "anthropic", "claude", "codex"];

/// Which service hears and speaks. One service does both, end to end, as
/// in Smart Jelly (never one hearing and another speaking). "openai" uses
/// the same key as thinking.
export type VoiceChoice = "off" | "openai" | "deepgram" | "elevenlabs" | "fish";
export const VOICE_CHOICES: readonly VoiceChoice[] = ["off", "openai", "deepgram", "elevenlabs", "fish"];

export interface Config {
  think: ThinkChoice;
  /// Unset: a dedicated voice key when one is set, otherwise off (owner,
  /// 2026-12-12: the voice stays off until the person adds a key).
  voice?: VoiceChoice;
  keys: Partial<Record<KeyName, string>>;
  /// Phones and tablets on the same Wi-Fi may open it (with a pairing code).
  lan: boolean;
  port?: number;
}

export const DEFAULT_PORT = 4477;

export function emptyConfig(): Config {
  return { think: "auto", keys: {}, lan: false };
}

/// Where everything is kept. `HEYCLICKY_HOME` moves it (tests use it).
export function homeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.HEYCLICKY_HOME?.trim() || join(homedir(), ".heyclicky");
}

/// A folder under the home folder, made when missing, only for its owner.
export function subDir(home: string, name: string): string {
  const dir = join(home, name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function configFile(home: string): string {
  return join(home, "config.json");
}

function clean(raw: unknown): Config {
  const c = emptyConfig();
  const v = (raw ?? {}) as Record<string, unknown>;
  if (THINK_CHOICES.includes(v.think as ThinkChoice)) c.think = v.think as ThinkChoice;
  if (VOICE_CHOICES.includes(v.voice as VoiceChoice)) c.voice = v.voice as VoiceChoice;
  if (typeof v.lan === "boolean") c.lan = v.lan;
  if (typeof v.port === "number" && Number.isInteger(v.port) && v.port > 0 && v.port < 65536) c.port = v.port;
  const keys = (v.keys ?? {}) as Record<string, unknown>;
  for (const k of KEY_NAMES) if (typeof keys[k] === "string" && (keys[k] as string).trim()) c.keys[k] = (keys[k] as string).trim();
  return c;
}

/// The saved settings, or the defaults when there are none or the file
/// cannot be read.
export function readConfig(home: string): Config {
  try {
    return clean(JSON.parse(readFileSync(configFile(home), "utf8")));
  } catch {
    return emptyConfig();
  }
}

export class ConfigError extends Error {}

/// Saves the settings, readable by their owner only, and reads them back:
/// a write that did not land is not called saved.
export function writeConfig(home: string, config: Config): Config {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = configFile(home);
  const tmp = `${file}.${process.pid}.tmp`;
  const text = `${JSON.stringify(clean(config), null, 2)}\n`;
  writeFileSync(tmp, text, { mode: 0o600 });
  // An existing file keeps its old mode through a plain write: set it.
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  const back = readConfig(home);
  if (JSON.stringify(back) !== JSON.stringify(clean(config))) throw new ConfigError("That didn't save. Try again.");
  return back;
}

export function configExists(home: string): boolean {
  return existsSync(configFile(home));
}

/// A key and where it came from. The environment wins, so a key set for
/// one run is used without touching the file.
export function keyOf(config: Config, name: KeyName, env: NodeJS.ProcessEnv = process.env): { key: string | null; from: "env" | "file" | null } {
  const fromEnv = env[KEY_ENV[name]]?.trim();
  if (fromEnv) return { key: fromEnv, from: "env" };
  const fromFile = config.keys[name]?.trim();
  if (fromFile) return { key: fromFile, from: "file" };
  return { key: null, from: null };
}

/// The voice service in use: the person's choice, or with none made, the
/// first dedicated voice key that is set, otherwise off.
export function voiceOf(config: Config, env: NodeJS.ProcessEnv = process.env): VoiceChoice {
  if (config.voice) return config.voice;
  for (const v of ["deepgram", "elevenlabs", "fish"] as const) if (keyOf(config, v, env).key) return v;
  return "off";
}

/// The voice service with its key, or null when there is no voice.
export function voiceKey(config: Config, env: NodeJS.ProcessEnv = process.env): { service: Exclude<VoiceChoice, "off">; key: string } | null {
  const service = voiceOf(config, env);
  if (service === "off") return null;
  const { key } = keyOf(config, service, env);
  return key ? { service, key } : null;
}

/// What the Settings page may change. A key given as "" or null is
/// forgotten; a key set in the environment cannot be changed here.
export interface ConfigPatch {
  think?: ThinkChoice;
  voice?: VoiceChoice;
  lan?: boolean;
  keys?: Partial<Record<KeyName, string | null>>;
}

export function applyPatch(config: Config, patch: unknown): Config {
  const p = (patch ?? {}) as Record<string, unknown>;
  const next: Config = { ...config, keys: { ...config.keys } };
  if (p.think !== undefined) {
    if (!THINK_CHOICES.includes(p.think as ThinkChoice)) throw new ConfigError("That choice isn't one of the options.");
    next.think = p.think as ThinkChoice;
  }
  if (p.voice !== undefined) {
    if (!VOICE_CHOICES.includes(p.voice as VoiceChoice)) throw new ConfigError("That choice isn't one of the options.");
    next.voice = p.voice as VoiceChoice;
  }
  if (p.lan !== undefined) next.lan = p.lan === true;
  const keys = (p.keys ?? {}) as Record<string, unknown>;
  for (const [name, value] of Object.entries(keys)) {
    if (!KEY_NAMES.includes(name as KeyName)) continue;
    const k = name as KeyName;
    if (value === null || value === "") delete next.keys[k];
    else if (typeof value === "string") {
      const key = value.trim();
      // A key is one line of letters, digits and a few marks.
      if (!/^[\x21-\x7e]{8,400}$/.test(key)) throw new ConfigError("That key doesn't look right. Copy it again and paste it.");
      next.keys[k] = key;
    }
  }
  return next;
}
