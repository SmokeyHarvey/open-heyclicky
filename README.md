# Open HeyClicky

Circle part of your screen, ask a question, and get the answer explained over it.

Open HeyClicky pictures only the area you circled and sends it, with your question, to a vision model. The model answers with a drawing plan: what to say, one short segment at a time; where to point on the picture; and one visual that teaches it best. A clear layer then draws that plan in time with the words:

- gold marks on what is being talked about, and a pointer that glides from one thing to the next;
- a hand-drawn board on squared paper that builds item by item (rows of chips and arrows, flows, pairs, and sketches of the real thing);
- or a live 3D model, either built from named parts or written as a three.js scene, that turns, moves, comes apart and lights up each part as it is named. A drawn scene is checked once: a picture of it goes back to the model, which redraws it when it falls short.

Real 3D models come from a free library of 16 public-domain and CC0 models in `models/`, or are made from a description with Tripo on your own Tripo key.

Open HeyClicky was extracted from Smart Jelly.

## The three parts

| Part | What it is |
|---|---|
| `packages/look-engine` | The engine: the prompts, the drawing plan and its parser, model callers, the explain flow, the model library and the React renderers. Works in a browser, in Node and in a native webview. |
| `apps/demo` | A web page: paste your AI key, ask a question, drop in a picture, and watch the explanation. |
| `apps/mac` | The on-screen layer for macOS: a small app that covers the screen with a clear window. Hold ⌃⌥, circle, let go, ask. `npm start` builds and opens it on a Mac. |

## On your screen (macOS)

```sh
npm install
npm start
```

On a Mac with Rust installed (rustup.rs), `npm start` builds the on-screen layer the first time (a few minutes), starts the server, and opens the layer: a clear window over the whole screen that ignores the mouse. Hold ⌃⌥ (Control and Option together) and move the cursor around something, let go, and a box appears under it: type the question and press Enter, or say it while holding when a voice is set up. The explanation is drawn and spoken over the screen, the same way it is in Smart Jelly. Esc or the × puts it away.

- macOS asks once for Accessibility (to see Control and Option being held while you are in another app), once for Screen Recording (to picture the circled area) and, with a voice, the microphone. The grant is kept across rebuilds when the bundle is signed with a certificate of yours: `HEYCLICKY_SIGN_IDENTITY="<its name>" npm start`. Unsigned, macOS treats every rebuild as a new app and asks again.
- `npm start -- --web` uses the browser instead of the layer.
- A self-test for developers: put `look-demo.txt` in `~/.heyclicky` (first line `topic`, or `x,y,w,h` of a screen area in points; second line the question) and start. Eight seconds after launch the explanation runs on the screen, with pictures of the screen every 1.5 seconds in `~/.heyclicky/look-demo/`, and the app's log in `~/.heyclicky/layer.log`.

## Run the demo

You need Node 20 or later.

```sh
npm install
npm run demo
```

Open the address it prints. Paste your AI key (an OpenAI key, or an Anthropic key starting with `sk-ant-`). The key is kept in that browser's local storage and sent only to the service it belongs to. Then ask a question, with or without a picture.

To see it work without a key, open `/?sample=board` or `/?sample=3d`: a ready-made answer goes through the same flow and the same layer, and nothing is sent anywhere.

Notes on the demo:

- Pictures of what something looks like, and the photo "stage", are made with OpenAI's image model, so they appear only with an OpenAI key.
- Tripo does not accept calls from a web page, so the demo uses only the free library models. Real models from a description need a host that holds the Tripo key: Node, a small server of your own, or the Mac app, which calls Tripo from Rust.

`npm run build` builds the engine and the demo; `apps/demo/dist` is a static site with `models/` and `draco/` copied in.

## Use the engine

```ts
import { LookController, LookSession, openaiCaller, tripoModelMaker } from "@heyclicky/look-engine";
import { LookLayer } from "@heyclicky/look-engine/react";
import "@heyclicky/look-engine/look.css";

const controller = new LookController();
const session = new LookSession({
  model: openaiCaller({ apiKey }),          // or anthropicCaller({ apiKey })
  emit: controller.emit,                    // the layer hears what to draw
  library: { baseUrl: "/models/" },         // where you serve models/
  makeModel: tripoModelMaker({ apiKey: tripoKey }), // optional, not from a web page
  say: async (text) => speak(text),         // optional: resolve true once it was said
});

// Somewhere in your React tree: the layer fills its window.
<LookLayer
  controller={controller}
  dracoPath="/draco/"
  onClose={() => session.close()}
  onAskPart={(part, model) => session.askPart(part, model)}
  onSceneStatus={(ok, why) => session.sceneStatus(ok, why)}
  onSnapshot={(data, code) => session.sceneSnapshot(data, code)}
/>;

// Explain a circled area (JPEG, base64) or a plain question.
await session.explain({
  question: "How does this work?",
  picture: { jpegBase64, width, height },
  region: { x, y, w, h },                   // where that area is on the layer
});
```

The flow is one explanation at a time: a new question stops the one before it, the same question again joins the one being worked out, and `close()` stops everything. Every step is also exported on its own (`planOf`, `writeScene`, `reviewScene`, `locatePins`, `pictureBrief`, `resolveAssets`, the prompt builders), and the layer's events are plain data, so a host can run the engine in one place and draw in another.

Serve two folders next to your page:

- `models/` from this repository, given as `library.baseUrl` (each model is `<name>.glb`);
- `packages/look-engine/draco/` (the Draco decoder some library models need), passed as `dracoPath`.

The scene frame runs model-written code in a sandboxed `srcdoc` iframe with no network: its own content security policy allows only its inline scripts, and it talks to the page only through `postMessage`. three.js and the scene kit (`src/render/kit.js`) are inlined into it.

## Develop

```sh
npm test            # the engine's tests (vitest)
npm run typecheck   # the engine and the demo
npm run build       # the engine to packages/look-engine/dist, then the demo
```

## Licence

Open HeyClicky is licensed under the GNU Affero General Public License v3.0; see `LICENSE`. The 3D models in `models/` keep their own licences, listed in `models/CREDITS.md`. three.js and the Draco decoder are under their own MIT and Apache 2.0 licences.
