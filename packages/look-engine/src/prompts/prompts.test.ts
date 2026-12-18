import { describe, expect, it } from "vitest";
import { LIBRARY } from "../models/library";
import {
  DESIGN_SKILL,
  explainPrompt,
  libraryBlock,
  libraryText,
  LOOK_SYSTEM,
  lookSystem,
  MODEL_LIBRARY,
  PICTURE_BRIEF_SYSTEM,
  PIN_SYSTEM,
  REVIEW_INTRO,
  reviewPrompt,
  reviewSystem,
  SCENE_CODE_ONLY,
  SCENE_GUIDE,
  SCENE_IN_PLAN,
  SCENE_INTRO,
  scenePrompt,
  sceneSystem,
  TALK_ANSWERED_SYSTEM,
} from ".";

const ALL = { DESIGN_SKILL, LOOK_SYSTEM, MODEL_LIBRARY, SCENE_IN_PLAN, SCENE_INTRO, SCENE_GUIDE, SCENE_CODE_ONLY, REVIEW_INTRO, PIN_SYSTEM, PICTURE_BRIEF_SYSTEM, TALK_ANSWERED_SYSTEM };

describe("the prompts", () => {
  it("are plain text with no wrappers and no long dashes", () => {
    for (const [name, text] of Object.entries(ALL)) {
      expect(text.length, name).toBeGreaterThan(20);
      expect(text, name).not.toMatch(/<<\/?jelly/);
      expect(text, name).not.toMatch(/[–—]/);
    }
  });

  it("compose as the planner, the scene writer and the review", () => {
    const sys = lookSystem();
    expect(sys.startsWith(LOOK_SYSTEM)).toBe(true);
    expect(sys.endsWith(DESIGN_SKILL)).toBe(true);
    expect(sys).toContain(`${SCENE_IN_PLAN}\n\n${SCENE_GUIDE}`);
    expect(lookSystem()).toBe(sys);
    expect(sceneSystem()).toBe(`${SCENE_INTRO}\n\n${SCENE_GUIDE}\n\n${SCENE_CODE_ONLY}\n\n${DESIGN_SKILL}`);
    expect(reviewSystem()).toBe(`${SCENE_INTRO}\n\n${SCENE_GUIDE}\n\n${REVIEW_INTRO}\n\n${DESIGN_SKILL}`);
  });

  it("lists the free models by name for the planner", () => {
    expect(libraryBlock("dog (a dog)")).toContain('instead of a "prompt"');
    expect(libraryBlock("dog (a dog)")).toContain("dog (a dog).");
    expect(libraryBlock("x")).not.toContain("{list}");
    const text = libraryText();
    expect(text.startsWith("\n\n")).toBe(true);
    for (const m of LIBRARY) expect(text).toContain(`${m.name} (${m.description})`);
    expect(libraryText([])).toBe("");
    expect(lookSystem([])).not.toContain("MODEL LIBRARY");
  });

  it("asks about the circled area, or teaches a topic, with the board on screen", () => {
    const circled = explainPrompt({ question: "", topic: false, app: "Safari", imgW: 800, imgH: 600 });
    expect(circled).toBe("THEIR QUESTION: What is this?\nTHE APP: Safari\nTHE PICTURE: 800 x 600 pixels.");
    const topic = explainPrompt({ question: "How does a watch work?", topic: true, allow3d: false, previousBoard: "Watch: It ticks.", previousScene: { title: "Watch", parts: 'dial "Dial"' } });
    expect(topic).toContain("NO PICTURE");
    expect(topic).toContain("3D IS OFF");
    expect(topic).toContain("YOUR BOARD ON SCREEN");
    expect(topic).toContain('YOUR 3D SCENE ON SCREEN: "Watch", parts: dial "Dial"');
    expect(explainPrompt({ question: "x", topic: true })).not.toContain("YOUR BOARD");
  });

  it("gives the scene writer and the review what the plan says", () => {
    const plan = {
      segments: [{ say: "The dial.", show: ["dial"], view: [0, 1, 0] }, { say: "It ticks.", moves: [{ part: "hand", kind: "tick" as const }] }],
      model: { title: "Watch", parts: [{ id: "dial", name: "Dial", shape: "cylinder", pos: [0, 0, 0] }] },
      looks_like: { picture: "a steel watch" },
    };
    const sp = scenePrompt("How does it tick?", plan);
    expect(sp).toContain('- dial "Dial" (cylinder at [0,0,0])');
    expect(sp).toContain('0. says "The dial."; lights up ["dial"]; view [0,1,0]');
    expect(sp).toContain('1. says "It ticks."; lights up []; moves [{"part":"hand","kind":"tick"}]');
    const rp = reviewPrompt("How does it tick?", plan, "kit.part('dial', d);", ["astronaut"]);
    expect(rp).toContain("WHAT IT REALLY LOOKS LIKE: a steel watch");
    expect(rp).toContain("PART IDS (keep every one, with kit.part): dial");
    expect(rp).toContain("ASSETS AVAILABLE (kit.asset): astronaut");
  });
});
