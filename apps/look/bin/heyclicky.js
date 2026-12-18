#!/usr/bin/env node
// Open HeyClicky's command. From a checkout of the repository it builds itself
// first when the build is missing or older than the source, so `npm start`
// right after `npm install` just works; an installed package is already
// built.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stamp = join(app, "dist", ".built");

function newest(dir) {
  let t = 0;
  if (!existsSync(dir)) return t;
  for (const name of readdirSync(dir)) {
    // Tests change nothing that is built.
    if (name === "node_modules" || name === "dist" || name.endsWith(".test.ts")) continue;
    const p = join(dir, name);
    const s = statSync(p);
    t = Math.max(t, s.isDirectory() ? newest(p) : s.mtimeMs);
  }
  return t;
}

const [major] = process.versions.node.split(".").map(Number);
if (major < 20) {
  console.error(`Open HeyClicky needs Node 20 or later. This is Node ${process.versions.node}.`);
  process.exit(1);
}

const fromSource = existsSync(join(app, "src")) && existsSync(join(app, "../../packages/look-engine/src"));
if (fromSource) {
  const built = existsSync(stamp) ? statSync(stamp).mtimeMs : 0;
  const changed = Math.max(newest(join(app, "src")), newest(join(app, "../../packages/look-engine/src")), statSync(join(app, "index.html")).mtimeMs);
  if (changed > built) {
    console.log("Building Open HeyClicky. This takes a moment the first time.");
    const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build", "--silent"], { cwd: app, stdio: "inherit", shell: process.platform === "win32" });
    if (r.status !== 0) {
      console.error("The build didn't finish. Run npm install, then try again.");
      process.exit(1);
    }
  }
}

await import(pathToFileURL(join(app, "dist", "cli.js")).href);
