import { describe, expect, it } from "vitest";
import { jsonIn, plainDashes, planOf, properNames, quotedIn, rememberNames, sameWords, unfence } from "./plan";
import { DESIGN_SKILL, LOOK_SYSTEM, lookSystem } from "./prompts";

describe("the drawing plan", () => {
  /// Space behind the subject only from their own words.
  it("takes a backdrop only from their words", () => {
    expect(quotedIn("with the stars behind it", "Show me a black hole with the stars behind it.")).toBe(true);
    expect(quotedIn("in space", "Show me a black hole")).toBe(false);
    expect(quotedIn("", "Show me a black hole")).toBe(false);
    expect(quotedIn("pace", "Show me a black hole in space")).toBe(false);
  });

  /// Heard as "the scoop" and "a stellar movie" right after drawing them
  /// (live 2026-11-04): the names drawn become words a listener expects.
  it("keeps the names just drawn for the listener", () => {
    const t = rememberNames([], "Show me Cooper Station from Interstellar movie Cooper Station, inside");
    expect(t).toContain("Cooper Station");
    expect(t).toContain("Interstellar");
    expect(t).not.toContain("Show");
    expect(t).not.toContain("movie");
    expect(properNames("a Big thing")).toEqual([]);
  });

  it("brings the scene with the plan, travelling on its own", () => {
    const p = planOf(`{"segments":[{"say":"This is the dial.","show":["dial"]}],"model":{"title":"Watch","parts":[{"id":"dial","name":"Dial","shape":"cylinder"}]},"scene":"kit.part('dial', new THREE.Mesh());","title":"Watch"}`)!;
    expect(p.scene).toBe("kit.part('dial', new THREE.Mesh());");
    expect(p.json.scene).toBeUndefined();
    const k = planOf(`{"segments":[{"say":"Deeper.","show":["dial"]}],"model":{"title":"Watch","parts":[{"id":"dial","name":"Dial","shape":"cylinder"}]},"scene":"keep","title":"Watch"}`)!;
    expect(k.scene).toBe("keep");
    expect(sameWords("Show me the watch in 3D!", "show me the  watch in 3D")).toBe(true);
    expect(sameWords("show me the watch", "show me the piano")).toBe(false);
    expect(lookSystem()).toContain("THE 3D SCENE");
    expect(lookSystem()).toContain("kit.gear");
  });

  it("needs words and keeps its card", () => {
    const p = planOf(`{"segments":[{"say":"Each input is a question.","marks":[{"kind":"circle","box":[10,20,30,12]}],"show":["a1"]},{"say":"The next number is its answer.","marks":[],"show":["f1"]}],"card":{"title":"Tensors and targets","items":[{"id":"a1","kind":"pair","left":"[18]","right":"47"}]},"title":"Tensors and targets"}`)!;
    expect(p.segments).toBe(2);
    expect(p.card).toBe(true);
    expect(p.say).toBe("Each input is a question. The next number is its answer.");
    expect(planOf(`{"segments":[{"say":""}]}`)).toBeNull();
    expect(planOf("not json")).toBeNull();
    expect(planOf("[1, 2]")).toBeNull();
    expect(LOOK_SYSTEM).toContain("PICTURE's pixels");
    expect(LOOK_SYSTEM).toContain("JSON only");
    expect(lookSystem()).toContain("DESIGN SKILL");
    expect(DESIGN_SKILL).not.toContain("\u2014");
  });

  it("can bring a 3D model instead of a card", () => {
    const p = planOf(`{"segments":[{"say":"Air comes in through the fan.","show":["fan"]}],"model":{"title":"Turbofan engine","parts":[{"id":"fan","name":"Fan","shape":"blades","size":[2,0.4,0.3],"pos":[0,0,0],"axis":"x","count":24,"spin":true}]},"title":"How a jet engine works"}`)!;
    expect(p.model && !p.card).toBe(true);
    const empty = planOf(`{"segments":[{"say":"Hi."}],"model":{"title":"x","parts":[]}}`)!;
    expect(empty.model).toBe(false);
  });

  it("asks for library models by name and made ones by description, three at most", () => {
    const p = planOf(
      `{"segments":[{"say":"Here."}],"assets":[{"id":"a","model":"astronaut"},{"id":"b","model":"unicorn","prompt":"a unicorn"},{"id":"c","prompt":" "},{"id":"d","prompt":"a ship"},{"id":"e","prompt":"a car"}]}`,
    )!;
    expect(p.assets).toEqual([
      { id: "a", library: "astronaut" },
      { id: "b", prompt: "a unicorn" },
      { id: "d", prompt: "a ship" },
    ]);
    expect(p.json.assets).toBeUndefined();
  });

  it("is a stage only with a real picture brief, and reads fenced answers", () => {
    const p = planOf("```json\n" + `{"segments":[{"say":"The harbour."}],"stage":{"pictures":[{"id":"p1","picture":"an old stone harbour wall at low tide, seen from the hill"}]}}` + "\n```")!;
    expect(p.stage).toBe(true);
    expect(p.title).toBe("Explained on your screen");
    expect(planOf(`{"segments":[{"say":"x"}],"stage":{"pictures":[{"picture":"short"}]}}`)!.stage).toBe(false);
  });

  it("turns dashes into commas, hyphens or nothing", () => {
    expect(plainDashes("Same as before \u2014 it's on screen.")).toBe("Same as before, it's on screen.");
    expect(plainDashes("Ready\u2014finally")).toBe("Ready, finally");
    expect(plainDashes("Pages 10\u201312 and 3 \u2013 4")).toBe("Pages 10-12 and 3, 4");
    expect(plainDashes("Note: \u2014 the rest")).toBe("Note: the rest");
    expect(plainDashes("\u2014 leading and trailing \u2014")).toBe("leading and trailing");
    expect(plainDashes("kal 11 am")).toBe("kal 11 am");
    expect(planOf(`{"segments":[{"say":"It ticks \u2014 once a second."}]}`)!.say).toBe("It ticks, once a second.");
  });

  it("finds the JSON in an answer and takes fences off code", () => {
    expect(jsonIn('Sure: {"good": true} done')).toEqual({ good: true });
    expect(jsonIn("nothing")).toBeNull();
    expect(unfence("```js\nkit.part('a', x);\n```")).toBe("kit.part('a', x);");
  });
});
