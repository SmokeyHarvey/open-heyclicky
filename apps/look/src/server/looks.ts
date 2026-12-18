import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

/// The last explanations, kept on this computer (`~/.heyclicky/looks`):
/// the question, the plan, where it was drawn, the circled picture and the
/// frozen screen it was circled on, so a follow-up still works after the
/// page is reloaded. As Smart Jelly kept each look beside its chat.

/// A picture as JPEG base64, with its size in pixels.
export interface KeptPicture {
  jpegBase64: string;
  width: number;
  height: number;
}

export interface KeptLook {
  id?: string;
  at?: number;
  question: string;
  /// The engine's `Explained`, as it came (plan, region, app, scene code).
  explained: Record<string, unknown>;
  /// The circled area's picture.
  picture?: KeptPicture;
  /// The whole picture it was circled on (the frozen screen or the photo),
  /// and the circled area in its pixels, so it can be drawn again on a
  /// window of another size.
  screen?: KeptPicture;
  area?: [number, number, number, number];
}

/// How many are kept; older ones are removed.
export const KEEP = 20;
const MAX_PICTURE = 12 * 1024 * 1024;

function isId(id: string): boolean {
  return /^[0-9a-f-]{36}$/.test(id);
}

function picture(p: unknown): KeptPicture | undefined {
  const v = (p ?? {}) as Record<string, unknown>;
  if (typeof v.jpegBase64 !== "string" || typeof v.width !== "number" || typeof v.height !== "number") return undefined;
  if (v.jpegBase64.length > MAX_PICTURE) return undefined;
  return { jpegBase64: v.jpegBase64, width: v.width, height: v.height };
}

/// Keeps one look; returns its id.
export function saveLook(dir: string, body: unknown, now = Date.now()): string {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!b.explained || typeof b.explained !== "object") throw new Error("nothing to keep");
  const id = randomUUID();
  const pic = picture(b.picture);
  const screen = picture(b.screen);
  const area = Array.isArray(b.area) && b.area.length === 4 && b.area.every((n) => typeof n === "number") ? (b.area as [number, number, number, number]) : undefined;
  // The pictures go in their own files; the record says only their size.
  const explained = { ...(b.explained as Record<string, unknown>) };
  delete explained.picture;
  if (pic) writeFileSync(join(dir, `${id}-area.jpg`), Buffer.from(pic.jpegBase64, "base64"), { mode: 0o600 });
  if (screen) writeFileSync(join(dir, `${id}-screen.jpg`), Buffer.from(screen.jpegBase64, "base64"), { mode: 0o600 });
  const record = {
    id,
    at: now,
    question: typeof b.question === "string" ? b.question.slice(0, 2_000) : "",
    explained,
    picture: pic ? { width: pic.width, height: pic.height } : undefined,
    screen: screen ? { width: screen.width, height: screen.height } : undefined,
    area,
  };
  writeFileSync(join(dir, `${id}.json`), JSON.stringify(record), { mode: 0o600 });
  prune(dir);
  return id;
}

/// Only the newest `KEEP` stay.
function prune(dir: string) {
  const records = readdirSync(dir)
    .filter((n) => n.endsWith(".json") && isId(n.slice(0, -5)))
    .map((n) => ({ id: n.slice(0, -5), at: statSync(join(dir, n)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const old of records.slice(KEEP)) {
    for (const suffix of [".json", "-area.jpg", "-screen.jpg"]) {
      try {
        unlinkSync(join(dir, `${old.id}${suffix}`));
      } catch {
        /* not there */
      }
    }
  }
}

/// One kept look with its pictures, or null.
export function readLook(dir: string, id: string): KeptLook | null {
  if (!isId(id)) return null;
  try {
    const r = JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8")) as KeptLook & { picture?: { width: number; height: number }; screen?: { width: number; height: number } };
    const read = (suffix: string, size?: { width: number; height: number }): KeptPicture | undefined => {
      if (!size) return undefined;
      try {
        return { jpegBase64: readFileSync(join(dir, `${id}${suffix}`)).toString("base64"), width: size.width, height: size.height };
      } catch {
        return undefined;
      }
    };
    const pic = read("-area.jpg", r.picture);
    const explained = { ...r.explained, ...(pic ? { picture: pic } : {}) };
    return { ...r, explained, picture: pic, screen: read("-screen.jpg", r.screen) };
  } catch {
    return null;
  }
}

/// The newest kept look, or null.
export function lastLook(dir: string): KeptLook | null {
  let best: { id: string; at: number } | null = null;
  for (const n of readdirSync(dir)) {
    if (!n.endsWith(".json") || !isId(n.slice(0, -5))) continue;
    try {
      const at = (JSON.parse(readFileSync(join(dir, n), "utf8")) as { at?: number }).at ?? 0;
      if (!best || at > best.at) best = { id: n.slice(0, -5), at };
    } catch {
      /* a broken record is skipped */
    }
  }
  return best ? readLook(dir, best.id) : null;
}
