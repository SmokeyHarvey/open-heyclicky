<p align="center">
  <img src="apps/mac/src-tauri/icons/128x128.png" width="96" alt="Open HeyClicky">
</p>

<h1 align="center">Open HeyClicky</h1>

<p align="center">
  Circle anything on your screen, ask a question, and watch the answer drawn over your screen: pointers, hand-drawn boards and live 3D, spoken as it builds.
</p>

<p align="center">
  <a href="https://github.com/SmokeyHarvey/open-heyclicky/actions/workflows/ci.yml"><img src="https://github.com/SmokeyHarvey/open-heyclicky/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0-blue.svg" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/macOS-on--screen%20layer-black.svg" alt="macOS">
  <img src="https://img.shields.io/badge/node-20%2B-339933.svg" alt="Node 20+">
  <img src="https://img.shields.io/badge/AI-your%20own%20subscription%20or%20key-6f42c1.svg" alt="Bring your own AI">
</p>

<p align="center">
  <img src="docs/jet-engine-on-screen.jpg" width="900" alt="A turbofan jet engine cut open in 3D over a notes window on a Mac: fan, compressor, combustor, turbine and nozzle labelled, hot air leaving as arrows.">
</p>

<p align="center"><sub>On a Mac, over a notes app: "How does a jet engine work?" The AI wrote the scene, the layer drew it, cut it open, lit up each part as it was named and said the explanation. Planned in 22 seconds, spoken in 65.</sub></p>

<p align="center">
  <img src="docs/black-hole-on-screen.jpg" width="900" alt="A star torn apart by a black hole, drawn in 3D over a notes window: the black hole, its accretion disk, the gas stream and the star labelled, with the spoken sentence as a subtitle.">
</p>

<p align="center"><sub>"What happens to a star that falls into a black hole in space?" The AI looked at a picture of its own first scene, saw the star was out of frame, and redrew it before speaking.</sub></p>

<p align="center">
  <img src="docs/jet-engine-builds.gif" width="700" alt="The jet engine explanation building up: the whole engine first, then cut open part by part as each one is named.">
</p>

## What it is

Open HeyClicky is an open-source AI explainer that lives on your screen. Hold Control and Option, circle something with the cursor, let go, and ask. It pictures only the area you circled, sends it with your question to the AI you already pay for, and draws the answer over whatever you were looking at.

The answer is not a wall of text. The AI writes a short drawing plan and the layer performs it:

- **Pointers.** Gold marks on the thing being talked about, with a pointer that glides from one to the next as the words reach it.
- **Boards.** A hand-drawn board on squared paper that builds item by item: rows of chips and arrows, flows, pairs, sketches.
- **3D.** A model from a free library, or a scene the AI writes itself, that turns, comes apart and lights up each part as it is named. The AI looks at a picture of its own scene once and redraws it if it falls short. Click a part to ask about just that part.

It was built as the Look feature of [Smart Jelly](https://smartjelly.ai) and is published here whole, under the AGPL, so anyone can run it, read it and improve it.

## Quick start

You need Node 20 or later. For the on-screen layer you need a Mac and Rust ([rustup.rs](https://rustup.rs)).

```sh
git clone https://github.com/SmokeyHarvey/open-heyclicky.git
cd open-heyclicky
npm install
npm start
```

The first `npm start` builds the layer (a few minutes), then opens it: a clear window over the whole screen that ignores the mouse until you hold the key.

1. Hold **Control + Option** and move the cursor around the thing you want explained.
2. Let go. A small box appears under the circle.
3. Type the question and press Enter, or say it while holding when a voice is set up.

Press Escape to put an explanation away. Tap Control + Option on its own to do the same.

macOS asks once for Accessibility (to see the key being held while you are in another app), once for Screen Recording (to picture the circled area), and, with a voice, once for the microphone.

### Without a Mac

```sh
npm start -- --web
```

opens the same engine in your browser, on any OS. Drop in a screenshot or ask a question with no picture.

```sh
npx heyclicky ask "How does a bicycle derailleur move the chain?"
```

answers in the terminal, as text.

## Which AI it uses

Nothing is hosted. The AI is yours:

| You have | Set | What happens |
|---|---|---|
| A Claude subscription with Claude Code installed | nothing | Used first when found. No key, no extra bill. |
| A ChatGPT subscription with Codex installed | nothing | Used when Claude Code is not found. |
| An OpenAI API key | `heyclicky setup` | Thinking, plus pictures of what things look like. |
| An Anthropic API key | `heyclicky setup` | Thinking. |

Optional:

| For | Keys that work |
|---|---|
| A voice that speaks the explanation and hears your question | OpenAI, Deepgram, ElevenLabs, Fish Audio |
| 3D models made from a description | Tripo |

Without a Tripo key, 3D comes from the free library in `models/` (16 public-domain and CC0 models) and from scenes the AI writes in three.js.

`heyclicky setup` walks through the keys. They are kept in `~/.heyclicky`, never in the repository, and are sent only to the service each one belongs to.

## How it works

```
hold the key, circle, let go
        │
        ▼
picture of the circled area  ──►  your AI  ──►  a drawing plan (JSON)
                                                 what to say, in segments
                                                 where to point
                                                 one board or one 3D scene
        ┌────────────────────────────────────────────┘
        ▼
the layer draws the plan in time with the words
pointer glides · board builds · model turns and lights up
        │
        ▼
a picture of the 3D scene goes back to the AI once; it redraws if it is wrong
```

Everything the AI writes runs in a sandboxed frame with no network. The page talks to it only through messages.

## The three parts

| Part | What it is |
|---|---|
| [`packages/look-engine`](packages/look-engine) | The engine: prompts, the drawing plan and its parser, model callers, the explain flow, the model library and the React renderers. Runs in a browser, in Node and in a native webview. |
| [`apps/look`](apps/look) | The `heyclicky` command: a local server that holds your keys and talks to Claude Code, Codex, OpenAI or Anthropic, plus the browser page and the page the Mac layer shows. |
| [`apps/mac`](apps/mac) | The on-screen layer for macOS. A small Rust app: the clear window, the key, the circle and the picture of the screen. |

## Use the engine in your own app

```ts
import { LookController, LookSession, openaiCaller, tripoModelMaker } from "@heyclicky/look-engine";
import { LookLayer } from "@heyclicky/look-engine/react";
import "@heyclicky/look-engine/look.css";

const controller = new LookController();
const session = new LookSession({
  model: openaiCaller({ apiKey }),                   // or anthropicCaller({ apiKey })
  emit: controller.emit,                             // the layer hears what to draw
  library: { baseUrl: "/models/" },                  // where you serve models/
  makeModel: tripoModelMaker({ apiKey: tripoKey }),  // optional, not from a web page
  say: async (text) => speak(text),                  // optional: resolve true once it was said
});

<LookLayer
  controller={controller}
  dracoPath="/draco/"
  onClose={() => session.close()}
  onAskPart={(part, model) => session.askPart(part, model)}
  onSceneStatus={(ok, why) => session.sceneStatus(ok, why)}
  onSnapshot={(data, code) => session.sceneSnapshot(data, code)}
/>;

await session.explain({
  question: "How does this work?",
  picture: { jpegBase64, width, height },   // optional
  region: { x, y, w, h },                   // where that area is on the layer
});
```

One explanation at a time: a new question stops the one before it, the same question again joins the one being worked out, and `close()` stops everything. Every step is exported on its own too (`planOf`, `writeScene`, `reviewScene`, `locatePins`, `pictureBrief`, `resolveAssets`).

Serve two folders next to your page: `models/` from this repository as `library.baseUrl`, and `packages/look-engine/draco/` as `dracoPath`.

## Develop

```sh
npm test            # the engine's and the server's tests
npm run typecheck
npm run build       # the engine to packages/look-engine/dist, then the page and the server
```

A self-test for the Mac layer: put `look-demo.txt` in `~/.heyclicky` (first line `topic`, or `x,y,w,h` of a screen area in points, or `sample 3d` or `sample board` for a ready-made answer with no AI; second line the question) and run `npm start`. Eight seconds after launch the explanation runs on the screen, with a picture of the screen every 1.5 seconds in `~/.heyclicky/look-demo/` and the app's log in `~/.heyclicky/layer.log`.

Sign the layer with a certificate of yours so macOS keeps its grants across rebuilds: `HEYCLICKY_SIGN_IDENTITY="<name>" npm start`.

## Status

Works today: the Mac layer, the browser page, the terminal, the three kinds of drawing, Claude Code, Codex, OpenAI and Anthropic, voices, the free model library and Tripo.

Not yet:

- An on-screen layer for Windows and Linux (the engine, server and page already run there).
- A menu bar icon and a quit item for the Mac layer.
- A signed download; today you build it with Rust.
- Long plans wait at most 90 seconds for the AI.

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Open HeyClicky is licensed under the [GNU Affero General Public License v3.0](LICENSE). The 3D models in `models/` keep their own licences, listed in [`models/CREDITS.md`](models/CREDITS.md). three.js and the Draco decoder are under their own MIT and Apache 2.0 licences.
