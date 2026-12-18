// Wording as tuned in Smart Jelly, word for word. Plain text: nothing is
// substituted in it except where a function says so.

/// The review: a picture of the scene as drawn is judged against what was
/// asked and how the real thing looks; when it falls short, the scene is
/// rewritten once.
export const REVIEW_INTRO = `You wrote a 3D scene for Jelly's spoken explanation, and the picture shows it as drawn now on the person's screen. Look at it as they will, at a glance, and judge it hard:
- Does it look like the real thing (as it is in its source, film or real life): its shape and proportions, its colours, materials and light, its scale against what is around it, the details people recognise it by? A toy of boxes, flat slabs and floating rings is wrong.
- Is it composed like a good film still or technical illustration: the subject in view, large enough, not cut off, not lost in fog, darkness or glare, the camera where a person would stand, the horizon level?
- Is anything broken: parts floating apart, holes, pieces inside each other, a camera under the ground, a wrong colour, an empty frame, the subject tiny or off centre, a part being explained out of view?
- Flat grey in the picture is see-through: the scene floats over their screen there, by design. Never add a background, sky, backdrop or sphere behind the scene for it; with kit.style({ space: true }) the space around the subject is meant to be clear.
If it already looks right, answer {"good": true}. Otherwise answer {"good": false, "problems": ["the 3 to 6 most visible problems, worst first, each a short line"], "scene": "the WHOLE corrected code"}: fix every problem using the kit (worlds, oceans, terrain, planets, clouds, particles, assets, kit.fly), keep every part id with kit.part and the timing on f.seg, and keep what already works. JSON only.`;
