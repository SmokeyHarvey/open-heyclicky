import { LIBRARY, type LibraryModel } from "../models/library";
import type { PlanJson } from "../plan";
import { DESIGN_SKILL } from "./designSkill";
import { LOOK_SYSTEM, MODEL_LIBRARY, SCENE_IN_PLAN } from "./look";
import { REVIEW_INTRO } from "./review";
import { SCENE_CODE_ONLY, SCENE_GUIDE, SCENE_INTRO } from "./scene";

/// The library as the planner reads it, named, with the list as its value.
export function libraryBlock(list: string): string {
  return MODEL_LIBRARY.replace("{list}", list);
}

/// The library block with its leading blank line, or nothing for an empty
/// library.
export function libraryText(library: readonly LibraryModel[] = LIBRARY): string {
  if (!library.length) return "";
  const list = library.map((m) => `${m.name} (${m.description})`).join("; ");
  return `\n\n${libraryBlock(list)}`;
}

/// The whole planner system prompt: what to send, then how to draw it
/// well. The same bytes every time, so it is cached.
export function lookSystem(library: readonly LibraryModel[] = LIBRARY): string {
  return `${LOOK_SYSTEM}${libraryText(library)}\n\n${SCENE_IN_PLAN}\n\n${SCENE_GUIDE}\n\n${DESIGN_SKILL}`;
}

/// The standalone scene writer's system prompt.
export function sceneSystem(): string {
  return `${SCENE_INTRO}\n\n${SCENE_GUIDE}\n\n${SCENE_CODE_ONLY}\n\n${DESIGN_SKILL}`;
}

/// The scene review's system prompt.
export function reviewSystem(): string {
  return `${SCENE_INTRO}\n\n${SCENE_GUIDE}\n\n${REVIEW_INTRO}\n\n${DESIGN_SKILL}`;
}

// ------------------------------------------------------------ user prompts

/// A circled area: the question, where it was circled and the picture's
/// size in pixels (marks come back in those pixels).
export function questionPrompt(question: string, app: string, imgW: number, imgH: number): string {
  return `THEIR QUESTION: ${question || "What is this?"}\nTHE APP: ${app}\nTHE PICTURE: ${imgW} x ${imgH} pixels.`;
}

/// Nothing circled: a topic taught from what the model knows. A web search
/// here never came back within 8 s and only made the wait longer
/// (2026-11-01).
export function topicPrompt(question: string): string {
  return `THEIR QUESTION: ${question || "Show me how it works."}\nNO PICTURE: nothing is circled; this is not on their screen. Teach it from what you know, drawn the way that teaches it best (see CHOOSE THE VISUAL): a 3D model of the real thing in use when seeing it used or moving is what makes it clear, otherwise a board. Every segment's "marks" is [] (there is nothing on screen to mark). Their question was spoken, so a name may be slightly misheard ("Cocoa Station" for Cooper Station): teach the thing they plainly mean.`;
}

/// One kind switched off: said in the request, so the system prompt stays
/// the same for the cache.
export const NO_3D_NOTE = "\n3D IS OFF in their settings: draw a board; send no model, no scene and no assets.";
export const NO_DRAWN_NOTE = "\nDRAWN BOARDS ARE OFF in their settings: show it as a 3D model only; send no card and no stage.";

/// The board on screen: the picture may be part of it, and then they are
/// going deeper into that part. With its 3D scene, when one is up.
export function previousBoardPrompt(board: string, scene?: { title: string; parts: string } | null): string {
  let out = `\nYOUR BOARD ON SCREEN (what you just explained; the picture may show part of it, and then they are asking you to go deeper into that part): ${board}`;
  if (scene) out += `\nYOUR 3D SCENE ON SCREEN: "${scene.title}", parts: ${scene.parts}`;
  return out;
}

/// A part of the 3D model was clicked: the follow-up question, going
/// deeper from the model on the screen.
export function askPartQuestion(part: string, model: string): string {
  return `Tell me about the ${part} of the ${model}: what it is, what it does, and how it works with the parts around it. Keep the 3D model and light up this part.`;
}

/// The planner's whole user prompt for one explanation.
export function explainPrompt(req: {
  question: string;
  topic: boolean;
  app?: string;
  imgW?: number;
  imgH?: number;
  allow3d?: boolean;
  allowDrawn?: boolean;
  previousBoard?: string | null;
  previousScene?: { title: string; parts: string } | null;
}): string {
  let prompt = req.topic ? topicPrompt(req.question) : questionPrompt(req.question, req.app ?? "the screen", req.imgW ?? 0, req.imgH ?? 0);
  if (req.allow3d === false) prompt += NO_3D_NOTE;
  if (req.allowDrawn === false) prompt += NO_DRAWN_NOTE;
  if (req.previousBoard) prompt += previousBoardPrompt(req.previousBoard, req.previousScene);
  return prompt;
}

/// The plan's model parts, one per line, for the scene writer.
function partLines(plan: PlanJson): string[] {
  return (plan.model?.parts ?? []).map((p) => `- ${p.id ?? ""} "${p.name ?? ""}" (${p.shape ?? ""} at ${p.pos !== undefined ? JSON.stringify(p.pos) : ""})`);
}

/// The scene writer's prompt: the question, the model's parts and the
/// sentences in order with what each lights up, moves, opens and turns.
export function scenePrompt(question: string, plan: PlanJson): string {
  const segs = (plan.segments ?? []).map((sg, i) => {
    let line = `${i}. says "${sg.say ?? ""}"; lights up ${sg.show !== undefined ? JSON.stringify(sg.show) : "[]"}`;
    for (const k of ["moves", "apart", "view"] as const) {
      if (sg[k] !== undefined) line += `; ${k} ${JSON.stringify(sg[k])}`;
    }
    return line;
  });
  return `THEIR QUESTION: ${question}\nTHE MODEL: ${plan.model?.title ?? ""}\nITS PARTS (use these ids with kit.part; the positions are the planner's rough layout, improve them to the real one):\n${partLines(plan).join("\n")}\nTHE SENTENCES, in order (seg = the index):\n${segs.join("\n")}`;
}

/// The review's prompt, sent with the scene's picture of itself.
export function reviewPrompt(question: string, plan: PlanJson, code: string, assetIds: string[]): string {
  const looks = plan.looks_like?.picture ?? "";
  const say = (plan.segments ?? []).map((s, i) => `${i}: ${s.say ?? ""}`);
  const ids = (plan.model?.parts ?? []).map((p) => p.id).filter((x): x is string => typeof x === "string");
  return `WHAT THEY ASKED: ${question}\nWHAT IT REALLY LOOKS LIKE: ${looks || "(not given)"}\nWHAT JELLY SAYS WHILE IT SHOWS (f.seg, sentence):\n${say.join("\n")}\nPART IDS (keep every one, with kit.part): ${ids.join(", ")}\nASSETS AVAILABLE (kit.asset): ${assetIds.join(", ")}\n\nTHE SCENE'S CODE:\n${code}\n\nThe picture is this scene as it is drawn on their screen now.`;
}

/// The parts to find in a stage picture.
export function pinsPrompt(finds: { label: string; find: string }[]): string {
  return `PARTS TO FIND:\n${finds.map((f) => `- ${f.label}: ${f.find}`).join("\n")}`;
}

export function pictureBriefPrompt(question: string): string {
  return `WHAT THEY ASKED: ${question}`;
}

/// What a voice assistant said before handing the question over.
export function talkAnsweredPrompt(question: string, said: string): string {
  return `QUESTION: ${question}\nSAID BEFORE HANDING IT OVER: ${said}`;
}

/// Added to a stage picture's brief for the image maker.
export function stagePicturePrompt(brief: string): string {
  return `${brief}. Photorealistic, like a real photograph or a frame from the film: natural light, rich real detail, wide composition with every named part clearly visible. No text, letters, labels, arrows, logos or watermarks.`;
}

/// Added to the "what it looks like" brief for the image maker.
export function looksLikePicturePrompt(brief: string): string {
  return `${brief}. Photorealistic, like a frame from the film or a real photograph of it: cinematic light, rich real detail, wide 16:9 composition. No text, letters, logos or watermarks.`;
}
