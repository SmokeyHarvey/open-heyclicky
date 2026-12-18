import { describe, expect, it } from "vitest";
import { LookController, type LookEventName, type LookEvents } from "./events";
import { bytesToBase64, locatePins, LookSession, resolveAssets, reviewScene, type LookSessionOptions } from "./explain";
import { sceneSystem, PIN_SYSTEM, TALK_ANSWERED_SYSTEM, PICTURE_BRIEF_SYSTEM } from "./prompts";
import type { ModelCaller } from "./providers/types";

type Seen = { name: LookEventName; payload: LookEvents[LookEventName] };

/// A model that answers from a script: by which system prompt it got.
function fakeModel(answer: (system: string, user: string, image?: { jpegBase64: string }) => string | Promise<string>) {
  const calls: { system: string; user: string; image?: { jpegBase64: string }; kind: "json" | "text" }[] = [];
  const model: ModelCaller = {
    json: async (system, user, image) => {
      calls.push({ system, user, image, kind: "json" });
      return answer(system, user, image);
    },
    text: async (system, user) => {
      calls.push({ system, user, kind: "text" });
      return answer(system, user);
    },
  };
  return { model, calls };
}

function session(model: ModelCaller, extra: Partial<LookSessionOptions> = {}) {
  const controller = new LookController();
  const seen: Seen[] = [];
  for (const name of ["mode", "render", "seg", "scene", "picture", "refs", "stage", "stagePicture"] as const) controller.on(name, (payload) => seen.push({ name, payload }));
  const said: string[] = [];
  const s = new LookSession({ model, emit: controller.emit, say: async (t) => (said.push(t), true), review: false, ...extra });
  return { s, seen, said, controller };
}

const BOARD = JSON.stringify({
  segments: [
    { say: "Each input is a question.", marks: [{ kind: "circle", box: [10, 20, 30, 12] }], show: ["a1"] },
    { say: "The next number is its answer.", show: ["t1"] },
  ],
  card: { title: "Tensors", items: [{ id: "a1", kind: "pair", left: "[18]", right: "47" }, { id: "t1", kind: "text", text: "Input to target" }] },
  title: "Tensors and targets",
});

const SCENE = "const d = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.1), kit.mat('steel'));\nkit.part('dial', d);\n" + "// detail\n".repeat(30);

const MODEL_PLAN = (scene?: string, assets?: unknown[]) =>
  JSON.stringify({
    segments: [{ say: "This is the dial.", show: ["dial"] }],
    model: { title: "Watch", parts: [{ id: "dial", name: "Dial", shape: "cylinder" }] },
    ...(scene ? { scene } : {}),
    ...(assets ? { assets } : {}),
    title: "How a watch works",
  });

describe("the explain flow", () => {
  it("draws a board over the picture and says it one segment at a time", async () => {
    const { model, calls } = fakeModel(() => BOARD);
    const { s, seen, said } = session(model);
    const done = await s.explain({ question: "What is this?", picture: { jpegBase64: "AAAA", width: 800, height: 600 }, region: { x: 100, y: 50, w: 400, h: 300 }, app: "Safari" });
    expect(done?.plan.card).toBe(true);
    expect(calls[0].image?.jpegBase64).toBe("AAAA");
    expect(calls[0].user).toContain("THE PICTURE: 800 x 600 pixels.");
    expect(calls[0].user).toContain("THE APP: Safari");
    const names = seen.map((e) => e.name);
    expect(names[0]).toBe("mode");
    expect(seen[0].payload).toMatchObject({ mode: "thinking", region: { x: 100, y: 50, w: 400, h: 300, topic: false } });
    const render = seen.find((e) => e.name === "render")!.payload as LookEvents["render"];
    expect(render.region).toMatchObject({ img_w: 800, img_h: 600, topic: false });
    expect(seen.filter((e) => e.name === "seg").map((e) => e.payload)).toEqual([
      { i: 0, say: "Each input is a question." },
      { i: 1, say: "The next number is its answer." },
      { i: 2, done: true },
    ]);
    expect(said).toEqual(["Each input is a question.", "The next number is its answer."]);
    expect(s.board).toBe("Tensors and targets: Each input is a question. The next number is its answer.");
    expect(s.busy).toBe(false);
  });

  it("follows up on the board still on screen, then teaches a topic once it is closed", async () => {
    const { model, calls } = fakeModel(() => BOARD);
    const { s } = session(model);
    await s.explain({ question: "What is this?", picture: { jpegBase64: "AAAA", width: 800, height: 600 } });
    await s.explain({ question: "Go deeper" });
    expect(calls[1].image?.jpegBase64).toBe("AAAA");
    expect(calls[1].user).toContain("YOUR BOARD ON SCREEN");
    s.close();
    await s.explain({ question: "How does rain form?", topic: true });
    expect(calls[2].image).toBeUndefined();
    expect(calls[2].user).toContain("NO PICTURE");
    expect(calls[2].user).not.toContain("YOUR BOARD ON SCREEN");
  });

  it("says when no plan came back", async () => {
    const { model } = fakeModel(() => "not a plan");
    const { s, seen } = session(model);
    expect(await s.explain({ question: "x" })).toBeNull();
    expect(seen.at(-1)).toEqual({ name: "mode", payload: { mode: "error", text: "I couldn't work that out just now. Try asking again." } });
  });

  it("sends the scene first, waits for it to be drawn, and keeps it for a follow-up", async () => {
    const { model } = fakeModel(() => MODEL_PLAN(SCENE));
    const { s, seen, controller } = session(model);
    // The layer: draws whatever scene it is given.
    controller.on("scene", (p) => {
      if (p.code) setTimeout(() => s.sceneStatus(true), 5);
    });
    await s.explain({ question: "How does a watch work?" });
    const names = seen.map((e) => e.name);
    expect(names.indexOf("scene")).toBeLessThan(names.indexOf("render"));
    const scene = seen.find((e) => e.name === "scene")!.payload as LookEvents["scene"];
    expect(scene).toMatchObject({ title: "Watch", code: SCENE.trim(), backdrop: false });
    // "keep": the same scene again, not written anew.
    const keep = fakeModel(() => MODEL_PLAN("keep"));
    (s as unknown as { opts: LookSessionOptions }).opts.model = keep.model;
    seen.length = 0;
    await s.explain({ question: "Tell me about the dial" });
    expect(keep.calls[0].user).toContain('YOUR 3D SCENE ON SCREEN: "Watch", parts: dial "Dial"');
    expect((seen.find((e) => e.name === "scene")!.payload as LookEvents["scene"]).code).toBe(SCENE.trim());
  });

  it("writes the scene when the plan came without one, and fetches library models", async () => {
    const { model, calls } = fakeModel((system) => (system === sceneSystem() ? "```js\n" + SCENE + "\n```" : MODEL_PLAN(undefined, [{ id: "dog", model: "dog" }])));
    const glb = new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0, 20, 0, 0, 0, 0]);
    const fetched: string[] = [];
    const f = (async (url: string) => (fetched.push(url), new Response(glb))) as unknown as typeof fetch;
    const { s, seen, controller } = session(model, { library: { baseUrl: "/models/", fetch: f } });
    controller.on("scene", (p) => {
      if (p.code) setTimeout(() => s.sceneStatus(false, "test"), 5);
    });
    await s.explain({ question: "Show me a dog by a watch" });
    expect(calls.some((c) => c.kind === "text" && c.system === sceneSystem())).toBe(true);
    expect(fetched).toEqual(["/models/dog.glb"]);
    const scene = seen.find((e) => e.name === "scene" && (e.payload as LookEvents["scene"]).code)!.payload as LookEvents["scene"];
    expect(scene.code).toBe(SCENE.trim());
    expect(scene.assets).toEqual({ dog: bytesToBase64(glb) });
    expect(seen.filter((e) => e.name === "scene" && (e.payload as LookEvents["scene"]).building !== undefined).length).toBeGreaterThan(0);
  });

  it("drops a kind that is switched off", async () => {
    const card = fakeModel(() => BOARD);
    const off = session(card.model, { allowDrawn: false });
    expect(await off.s.explain({ question: "x" })).toBeNull();
    expect(off.seen.at(-1)?.payload).toEqual({ mode: "error", text: "That one needs a drawing, and drawings are switched off." });
    expect(card.calls[0].user).toContain("DRAWN BOARDS ARE OFF");
    const model = fakeModel(() => MODEL_PLAN(SCENE));
    const no3d = session(model.model, { allow3d: false });
    const done = await no3d.s.explain({ question: "y" });
    expect(model.calls[0].user).toContain("3D IS OFF");
    expect(done?.plan.model).toBe(false);
    expect(done?.plan.json.model).toBeUndefined();
    expect(no3d.seen.some((e) => e.name === "scene")).toBe(false);
  });

  it("lets a newer question replace one being worked out, and keeps one for the same question", async () => {
    const releases: ((v: string) => void)[] = [];
    const { model, calls } = fakeModel(() => new Promise<string>((r) => releases.push(r)));
    const { s, seen } = session(model);
    const first = s.explain({ question: "Show me the watch" });
    expect(s.explain({ question: "show me the  watch!" })).toBe(first);
    const second = s.explain({ question: "Show me a piano" });
    // Replaced: it stops at once, before its plan is back.
    expect(await first).toBeNull();
    releases[0](BOARD);
    releases[1](BOARD);
    expect(await second).not.toBeNull();
    expect(calls.length).toBe(2);
    expect(seen.filter((e) => e.name === "render").length).toBe(1);
  });

  it("draws without saying it again when a voice assistant already answered", async () => {
    const { model } = fakeModel((system) => (system === TALK_ANSWERED_SYSTEM ? '{"answered": true}' : BOARD));
    const { s, said } = session(model);
    const t = Date.now();
    await s.explain({ question: "What is a tensor?", saidBefore: "A tensor is a grid of numbers with any number of axes, like a list of lists." });
    expect(said).toEqual([]);
    // Paced by the clock instead (1.6 s at least for each segment).
    expect(Date.now() - t).toBeGreaterThan(3_000);
  }, 10_000);

  it("closes: stops what is being said and puts the layer away", async () => {
    const { model } = fakeModel(() => BOARD);
    const controller = new LookController();
    const modes: string[] = [];
    controller.on("mode", (p) => modes.push(p.mode));
    let s: LookSession;
    s = new LookSession({ model, emit: controller.emit, say: async () => (s.close(), true) });
    expect(await s.explain({ question: "x" })).toBeNull();
    expect(modes.at(-1)).toBe("idle");
    expect(s.board).toBeNull();
  });

  it("builds a stage from made pictures with their parts placed", async () => {
    const plan = JSON.stringify({
      segments: [
        { say: "The harbour wall.", picture: "p1", pins: [{ label: "Harbour wall", find: "the stone causeway on the left" }] },
        { say: "And the lighthouse.", picture: "p1", pins: [{ label: "Lighthouse", find: "the white tower" }] },
      ],
      stage: { pictures: [{ id: "p1", picture: "an old stone harbour wall at low tide, seen from the hill above" }] },
      title: "The old harbour",
    });
    const { model } = fakeModel((system) => (system === PIN_SYSTEM ? '{"pins":[{"label":"Harbour wall","x":0.2,"y":0.6},{"label":"lighthouse","x":70,"y":30}]}' : system === PICTURE_BRIEF_SYSTEM ? '{"picture":""}' : plan));
    const made: string[] = [];
    const { s, seen } = session(model, { makePicture: async (p) => (made.push(p), { jpegBase64: "JPEG" }) });
    await s.explain({ question: "Show me the old harbour" });
    expect(made[0]).toContain("an old stone harbour wall at low tide");
    const stage = seen.find((e) => e.name === "stage")!.payload as LookEvents["stage"];
    expect(stage).toEqual({ title: "The old harbour", timeline: false, pictures: [{ id: "p1", era: "", caption: "" }], steps: [{ picture: "p1", pins: ["Harbour wall"] }, { picture: "p1", pins: ["Lighthouse"] }] });
    const pic = seen.find((e) => e.name === "stagePicture")!.payload as LookEvents["stagePicture"];
    expect(pic).toEqual({ id: "p1", src: "data:image/jpeg;base64,JPEG", pins: [{ label: "Harbour wall", x: 0.2, y: 0.6 }, { label: "Lighthouse", x: 0.7, y: 0.3 }] });
    const names = seen.map((e) => e.name);
    expect(names.indexOf("stagePicture")).toBeLessThan(names.indexOf("seg"));
  });
});

describe("single steps", () => {
  it("places pins by exact label, by their words, or by order", async () => {
    const { model } = fakeModel(() => '{"pins":[{"label":"the fan blades","x":0.5,"y":0.5},{"label":"Z","x":200,"y":0.1}]}');
    const pins = await locatePins(model, "J", [
      { label: "Fan blades", find: "front" },
      { label: "Nozzle", find: "back" },
    ]);
    expect(pins).toEqual([{ label: "Fan blades", x: 0.5, y: 0.5 }, { label: "Nozzle" }]);
    expect(await locatePins(model, "J", [])).toEqual([]);
  });

  it("redraws a scene only with a real rewrite", async () => {
    const better = "kit.part('dial', x);\n" + "// more\n".repeat(40);
    const args = { question: "q", plan: { segments: [{ say: "a" }] }, code: "c", assetIds: [], snapshotJpegBase64: "J" };
    expect(await reviewScene(fakeModel(() => '{"good": true}').model, args)).toEqual({ good: true, problems: [], scene: null });
    expect(await reviewScene(fakeModel(() => JSON.stringify({ good: false, problems: ["tiny"], scene: better })).model, args)).toEqual({ good: false, problems: ["tiny"], scene: better.trim() });
    expect((await reviewScene(fakeModel(() => '{"good": false, "scene": "short"}').model, args))?.scene).toBeNull();
  });

  it("leaves out models it cannot get", async () => {
    const out = await resolveAssets([{ id: "a", prompt: "a ship" }, { id: "b", library: "dog" }], { makeModel: async () => new Uint8Array([1, 2, 3]) });
    expect(out).toEqual({ a: "AQID" });
  });
  it("puts a kept explanation back after a reload, so a follow-up goes deeper over the same area", async () => {
    const { model, calls } = fakeModel(() => BOARD);
    const first = session(model);
    const kept = await first.s.explain({ question: "What is this?", picture: { jpegBase64: "AAAA", width: 800, height: 600 }, region: { x: 100, y: 50, w: 400, h: 300 } });
    expect(kept).not.toBeNull();
    // A new page: a new session, given what was kept.
    const { s, seen, said } = session(model);
    s.restore(JSON.parse(JSON.stringify(kept)));
    expect(seen.map((e) => e.name)).toEqual(["render", "seg", "seg"]);
    expect(seen[2].payload).toEqual({ i: 2, done: true });
    expect(said).toEqual([]);
    expect(s.board).toBe("Tensors and targets: Each input is a question. The next number is its answer.");
    await s.explain({ question: "And this part?" });
    const last = calls[calls.length - 1];
    expect(last.image?.jpegBase64).toBe("AAAA");
    expect(last.user).toContain("YOUR BOARD ON SCREEN");
  });

  it("keeps the scene it drew with the explanation, and shows it again on restore", async () => {
    const { model } = fakeModel(() => MODEL_PLAN(SCENE));
    const first = session(model);
    first.controller.on("scene", (p) => p.code && first.s.sceneStatus(true));
    const kept = await first.s.explain({ question: "How does a watch work?", topic: true });
    expect(kept?.scene).toBe(SCENE.trim());
    const { s, seen } = session(model);
    s.restore(kept!);
    expect(seen[0]).toMatchObject({ name: "scene", payload: { title: "Watch", code: SCENE.trim() } });
  });
});
