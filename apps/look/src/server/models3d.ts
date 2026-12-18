import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inLibrary, isGlb, libraryKey, MODEL_PREFIX, tripoModel, type ModelCache } from "@heyclicky/look-engine";

/// Real 3D models for the scene: the free library in models/, and models
/// made from a description by Tripo on the person's own key, kept on disk
/// under the SHA-256 of the description (spacing and case ignored), so the
/// second "astronaut in a white spacesuit" is instant and costs nothing.

/// Where a kept model's file is: `<dir>/<sha256>.glb`. Only keys the
/// engine makes (`models3d/<64 hex>.glb`) map to a file.
export function cacheFile(dir: string, key: string): string | null {
  if (!key.startsWith(MODEL_PREFIX)) return null;
  const name = key.slice(MODEL_PREFIX.length);
  return /^[0-9a-f]{64}\.glb$/.test(name) ? join(dir, name) : null;
}

/// The engine's `ModelCache` on a folder.
export function diskModelCache(dir: string): ModelCache {
  return {
    async get(key) {
      const file = cacheFile(dir, key);
      if (!file) return null;
      try {
        const bytes = new Uint8Array(readFileSync(file));
        return isGlb(bytes) ? bytes : null;
      } catch {
        return null;
      }
    },
    async put(key, bytes, meta) {
      const file = cacheFile(dir, key);
      if (!file || !isGlb(bytes)) return;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // Written whole, then moved into place: never half a model.
      writeFileSync(`${file}.tmp`, bytes, { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
      writeFileSync(file.replace(/\.glb$/, ".json"), JSON.stringify({ prompt: meta.prompt }), { mode: 0o600 });
    },
  };
}

/// One library model's bytes from the models folder, or null.
export function libraryModel(modelsDir: string, name: unknown): Uint8Array | null {
  if (!libraryKey(name) || !inLibrary(name as string)) return null;
  try {
    const bytes = new Uint8Array(readFileSync(join(modelsDir, `${name as string}.glb`)));
    return isGlb(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

/// A model for a description: kept, or made by Tripo and kept. Throws
/// the engine's `ModelError` when it cannot be made.
export async function madeModel(prompt: string, opts: { apiKey: string; cacheDir: string; fetch?: typeof fetch; signal?: AbortSignal }) {
  return tripoModel(prompt, { apiKey: opts.apiKey, cache: diskModelCache(opts.cacheDir), fetch: opts.fetch, signal: opts.signal });
}
