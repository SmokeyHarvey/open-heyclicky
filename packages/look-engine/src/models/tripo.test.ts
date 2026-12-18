import { describe, expect, it } from "vitest";
import { checkModelRequest, libraryKey, makeModel, modelKey, modelUrlOf, normalizeModelPrompt, tripoModel, type ModelCache } from "./tripo";
import { fetchLibraryModel, isGlb, libraryUrl } from "./library";

describe("3D models for Open HeyClicky", () => {
  it("takes one description, trimmed, and refuses empty or long ones", () => {
    expect(checkModelRequest({ prompt: "  an astronaut   in a white suit " })).toBe("an astronaut in a white suit");
    expect(() => checkModelRequest({ prompt: "" })).toThrow();
    expect(() => checkModelRequest({})).toThrow();
    expect(() => checkModelRequest({ prompt: "x".repeat(601) })).toThrow();
  });

  it("keeps one model per description, however it is spaced or cased", async () => {
    expect(normalizeModelPrompt("An  Astronaut ")).toBe("an astronaut");
    expect(await modelKey("An  Astronaut")).toBe(await modelKey("an astronaut"));
    expect(await modelKey("an astronaut")).not.toBe(await modelKey("a spacecraft"));
    expect(await modelKey("x")).toMatch(/^models3d\/[0-9a-f]{64}\.glb$/);
  });

  it("takes the textured model first, then the plain ones", () => {
    expect(modelUrlOf({ pbr_model: "https://t/p.glb", model: "https://t/m.glb" })).toBe("https://t/p.glb");
    expect(modelUrlOf({ model: { url: "https://t/m.glb" } })).toBe("https://t/m.glb");
    expect(modelUrlOf({ base_model: "https://t/b.glb" })).toBe("https://t/b.glb");
    expect(modelUrlOf({})).toBeNull();
  });

  it("starts a task, waits for it and fetches the file", async () => {
    const calls: string[] = [];
    let polls = 0;
    const f = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "POST") return new Response(JSON.stringify({ code: 0, data: { task_id: "t1" } }));
      if (url.endsWith("/t1")) {
        polls++;
        return new Response(JSON.stringify({ data: polls < 2 ? { status: "running" } : { status: "success", output: { pbr_model: "https://cdn/m.glb" } } }));
      }
      return new Response(new Uint8Array([103, 108, 84, 70]));
    }) as unknown as typeof fetch;
    const glb = await makeModel("tsk_x", "an astronaut", f, async () => {});
    expect(Array.from(glb)).toEqual([103, 108, 84, 70]);
    expect(calls[0]).toBe("POST https://api.tripo3d.ai/v2/openapi/task");
    expect(calls.at(-1)).toBe("GET https://cdn/m.glb");
  });

  it("gives up on a failed task and on one that never finishes", async () => {
    const failed = (async (_u: string, init?: RequestInit) =>
      init?.method === "POST" ? new Response(JSON.stringify({ data: { task_id: "t" } })) : new Response(JSON.stringify({ data: { status: "failed" } }))) as unknown as typeof fetch;
    await expect(makeModel("k", "x", failed, async () => {})).rejects.toThrow(/not made/);
    const slow = (async (_u: string, init?: RequestInit) =>
      init?.method === "POST" ? new Response(JSON.stringify({ data: { task_id: "t" } })) : new Response(JSON.stringify({ data: { status: "running" } }))) as unknown as typeof fetch;
    await expect(makeModel("k", "x", slow, async () => {}, -1)).rejects.toThrow(/too long/);
  });

  it("names library models plainly, and nothing else", () => {
    expect(libraryKey("astronaut")).toBe("models3d/library/astronaut.glb");
    expect(libraryKey("fighter_jet")).toBe("models3d/library/fighter_jet.glb");
    expect(libraryKey("../secret")).toBeNull();
    expect(libraryKey("A")).toBeNull();
    expect(libraryKey(7)).toBeNull();
    expect(libraryUrl("/models", "astronaut")).toBe("/models/astronaut.glb");
    expect(libraryUrl("/models/", "../secret")).toBeNull();
  });

  it("serves a kept model without asking Tripo, and keeps a new one", async () => {
    const kept = new Map<string, Uint8Array>();
    const cache: ModelCache = { get: async (k) => kept.get(k) ?? null, put: async (k, b) => void kept.set(k, b) };
    let asked = 0;
    const f = (async (url: string, init?: RequestInit) => {
      asked++;
      if (init?.method === "POST") return new Response(JSON.stringify({ data: { task_id: "t" } }));
      if (url.endsWith("/t")) return new Response(JSON.stringify({ data: { status: "success", output: { model: "https://cdn/m.glb" } } }));
      return new Response(new Uint8Array([1, 2, 3]));
    }) as unknown as typeof fetch;
    // The real poll waits 2 s; the first call here pays it once.
    const first = await tripoModel("A dog", { apiKey: "k", cache, fetch: f });
    expect(first.cache).toBe("miss");
    const before = asked;
    const second = await tripoModel("a  dog", { apiKey: "k", cache, fetch: f });
    expect(second.cache).toBe("hit");
    expect(asked).toBe(before);
  }, 10_000);

  it("reads a library model only when it is a real GLB", async () => {
    const glb = new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0, 20, 0, 0, 0, 0]);
    const f = (async (url: string) => (url.endsWith("dog.glb") ? new Response(glb) : new Response("<html>", { status: 200 }))) as unknown as typeof fetch;
    expect(isGlb(glb)).toBe(true);
    expect(await fetchLibraryModel("dog", { baseUrl: "/models/", fetch: f })).not.toBeNull();
    expect(await fetchLibraryModel("cat", { baseUrl: "/models/", fetch: f })).toBeNull();
  });
});
