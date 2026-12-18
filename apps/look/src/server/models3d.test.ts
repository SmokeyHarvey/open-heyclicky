import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { modelKey } from "@heyclicky/look-engine";
import { cacheFile, diskModelCache, libraryModel, madeModel } from "./models3d";

const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

describe("real 3D models", () => {
  it("are kept under the SHA-256 of the description, however it was spaced or cased", async () => {
    const key = await modelKey("  An Astronaut   in a white spacesuit ");
    const hex = createHash("sha256").update("an astronaut in a white spacesuit").digest("hex");
    expect(key).toBe(`models3d/${hex}.glb`);
    expect(await modelKey("an astronaut in a WHITE spacesuit")).toBe(key);
    expect(cacheFile("/c", key)).toBe(join("/c", `${hex}.glb`));
    expect(cacheFile("/c", "models3d/../../etc/passwd")).toBeNull();
    expect(cacheFile("/c", "other/abc.glb")).toBeNull();
  });

  it("are made once and then come from the disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jl-models-"));
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      if (url.endsWith("/task")) return new Response(JSON.stringify({ data: { task_id: "t1" } }));
      if (url.endsWith("/task/t1")) return new Response(JSON.stringify({ data: { status: "success", output: { pbr_model: "https://files.example/m.glb" } } }));
      return new Response(GLB);
    }) as unknown as typeof fetch;
    // The poll waits two seconds between asks; one ask is enough here.
    const first = await madeModel("a red car", { apiKey: "tripo-key", cacheDir: dir, fetch: f });
    expect(first.cache).toBe("miss");
    expect(calls.filter((u) => u.includes("tripo3d.ai")).length).toBe(2);
    const file = cacheFile(dir, await modelKey("a red car"))!;
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file.replace(/\.glb$/, ".json"), "utf8")).prompt).toBe("a red car");
    const again = await madeModel("A red  car", { apiKey: "tripo-key", cacheDir: dir, fetch: f });
    expect(again.cache).toBe("hit");
    expect(calls.length).toBe(3);
  }, 10_000);

  it("never keep or hand out something that isn't a model", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jl-models-"));
    const cache = diskModelCache(dir);
    const key = await modelKey("x");
    await cache.put(key, new Uint8Array([1, 2, 3]), { prompt: "x" });
    expect(await cache.get(key)).toBeNull();
    const models = mkdtempSync(join(tmpdir(), "jl-lib-"));
    writeFileSync(join(models, "dog.glb"), GLB);
    expect(libraryModel(models, "dog")).toEqual(GLB);
    expect(libraryModel(models, "../dog")).toBeNull();
    expect(libraryModel(models, "unicorn")).toBeNull();
  });
});
