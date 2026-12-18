// The server and the terminal commands, bundled with the engine into one
// file (dist/cli.js) that needs only Node, and the free models copied
// beside it so a published package carries them.
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, "..");
const engine = resolve(app, "../../packages/look-engine/src/index.ts");

await build({
  entryPoints: [resolve(app, "src/server/main.ts")],
  outfile: resolve(app, "dist/cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: true,
  alias: { "@heyclicky/look-engine": engine },
  logLevel: "warning",
});

const models = resolve(app, "../../models");
const to = resolve(app, "dist/models");
mkdirSync(to, { recursive: true });
for (const name of readdirSync(models)) if (name.endsWith(".glb") || name === "CREDITS.md") copyFileSync(resolve(models, name), resolve(to, name));
// When it was built, for the launcher's "is it up to date" check.
writeFileSync(resolve(app, "dist/.built"), new Date().toISOString());
