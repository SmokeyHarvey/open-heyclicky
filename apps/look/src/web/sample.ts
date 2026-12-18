import type { ModelCaller } from "@heyclicky/look-engine";

/// Ready answers for trying the page without an AI key (?sample=board or
/// ?sample=3d): they go through the same explain flow and the same layer
/// as a real answer, and nothing is sent anywhere.

const BOARD = {
  title: "How a model learns",
  segments: [
    { say: "Here the model gets an input and the answer it should give.", marks: [], show: ["r1"] },
    { say: "It guesses, compares its guess with the answer, and adjusts.", marks: [], show: ["f1"] },
    { say: "After many rounds, its guesses match the answers.", marks: [], show: ["p1"] },
  ],
  card: {
    title: "Learning from examples",
    subtitle: "Training",
    items: [
      { id: "r1", kind: "row", n: 1, label: "One example", parts: [{ chips: ["18"], tone: "in" }, { arrow: true }, { icon: "network" }, { arrow: true }, { box: "47", tone: "out" }] },
      { id: "f1", kind: "flow", steps: ["Guess", "Compare", "Adjust"] },
      { id: "p1", kind: "pair", left_label: "Input", left: "[18]", right_label: "Learned answer", right: "47", caption: "The same input now gives the right answer." },
    ],
  },
};

const SCENE = `
kit.view([0.2, 1, 0.6]);
const face = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.08, 96), kit.mat("enamel", "#15191c"));
kit.part("face", face);
const ring = kit.ring(1.08, 1, 0.14, kit.mat("steel"));
kit.add(ring);
const ticks = kit.dial({ radius: 0.98, ticks: 60, majorEvery: 5, numerals: true });
ticks.position.y = 0.045;
kit.add(ticks);
const hour = kit.hand({ length: 0.5, width: 0.06, shape: "baton" });
hour.position.y = 0.06;
kit.part("hour", hour);
const minute = kit.hand({ length: 0.78, width: 0.045, shape: "baton" });
minute.position.y = 0.07;
kit.part("minute", minute);
const second = kit.hand({ length: 0.85, width: 0.015, shape: "needle", color: "#d1440f" });
second.position.y = 0.08;
kit.part("second", second);
kit.clockwise(hour, 300);
kit.clockwise(minute, 60);
kit.onFrame(function (f) {
  kit.clockwise(second, Math.floor(f.t) * 6);
  kit.clockwise(minute, 60 + f.t * 0.1);
});
`;

const MODEL = {
  title: "How a watch shows time",
  segments: [
    { say: "This is the dial, with a mark for every second.", show: ["face"] },
    { say: "The hour and minute hands turn slowly from the centre.", show: ["hour", "minute"] },
    { say: "The second hand ticks once every second.", show: ["second"], moves: [{ part: "second", kind: "tick" }] },
  ],
  model: {
    title: "Watch dial",
    view: [0.2, 1, 0.6],
    parts: [
      { id: "face", name: "Dial", shape: "cylinder", size: [1, 0.08], pos: [0, 0, 0] },
      { id: "hour", name: "Hour hand", shape: "arm", size: [0.5, 0.06, 0.02], pos: [0, 0.06, 0], axis: "y", angle: 300 },
      { id: "minute", name: "Minute hand", shape: "arm", size: [0.78, 0.045, 0.02], pos: [0, 0.07, 0], axis: "y", angle: 60 },
      { id: "second", name: "Second hand", shape: "arm", size: [0.85, 0.015, 0.01], pos: [0, 0.08, 0], axis: "y", color: "#d1440f" },
    ],
  },
  scene: SCENE,
};

export function sampleCaller(kind: string): ModelCaller | null {
  const plan = kind === "3d" ? MODEL : kind === "board" ? BOARD : null;
  if (!plan) return null;
  return {
    // The planner gets the plan; the review is told the scene looks right.
    json: async (system) => (system.startsWith("You are Jelly") ? JSON.stringify(plan) : '{"good": true}'),
    text: async () => SCENE,
  };
}
