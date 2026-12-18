import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/// The on-screen layer for macOS (apps/mac): a small Tauri app that holds
/// the see-through window, the ⌃⌥ hold, the circling and the picture of
/// the screen, and shows this server's layer page in it. From a checkout
/// it is built with cargo when missing or older than its source, put in a
/// bundle of its own (macOS keys Screen Recording and the microphone to
/// the app that asks, so it cannot run as a bare binary from a terminal),
/// and opened with the server's address. An installed package has no
/// apps/mac, and the browser is used instead.

const APP_NAME = "Open HeyClicky";

/// apps/mac, when this is a checkout of the repository on a Mac.
export function macDir(distDir: string): string | null {
  if (process.platform !== "darwin") return null;
  const mac = resolve(distDir, "../../mac");
  return existsSync(join(mac, "src-tauri", "Cargo.toml")) ? mac : null;
}

function bundle(mac: string): string {
  return join(mac, "dist", `${APP_NAME}.app`);
}

function exe(mac: string): string {
  return join(bundle(mac), "Contents", "MacOS", APP_NAME);
}

function binary(mac: string): string {
  return join(mac, "src-tauri", "target", "release", "heyclicky-mac");
}

function newest(dir: string): number {
  let t = 0;
  if (!existsSync(dir)) return t;
  for (const name of readdirSync(dir)) {
    if (name === "target" || name === "gen") continue;
    const p = join(dir, name);
    const s = statSync(p);
    t = Math.max(t, s.isDirectory() ? newest(p) : s.mtimeMs);
  }
  return t;
}

/// Builds the app when its binary is missing or older than its source,
/// then (re)assembles the bundle. False when it cannot be built here.
export function ensureBuilt(mac: string, log: (line: string) => void = console.log): boolean {
  const bin = binary(mac);
  const src = join(mac, "src-tauri");
  const built = existsSync(bin) ? statSync(bin).mtimeMs : 0;
  if (newest(src) > built) {
    if ((spawnSync("cargo", ["--version"], { stdio: "ignore" }).status ?? 1) !== 0) {
      log("The on-screen layer needs Rust (cargo) to build. Install it from rustup.rs, or use the browser: heyclicky --web");
      return false;
    }
    log("Building the on-screen layer. This takes a few minutes the first time.");
    const r = spawnSync("cargo", ["build", "--release"], { cwd: src, stdio: "inherit" });
    if (r.status !== 0 || !existsSync(bin)) {
      log("The layer didn't build. The browser is used instead.");
      return false;
    }
  }
  const app = bundle(mac);
  const out = exe(mac);
  if (!existsSync(out) || statSync(out).mtimeMs < statSync(bin).mtimeMs) {
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    mkdirSync(join(app, "Contents", "Resources"), { recursive: true });
    // Removed first, never overwritten in place: macOS caches a binary's
    // code signature by file, and new code in the same file is killed at
    // launch.
    rmSync(out, { force: true });
    copyFileSync(bin, out);
    chmodSync(out, 0o755);
    copyFileSync(join(mac, "Info.plist"), join(app, "Contents", "Info.plist"));
    copyFileSync(join(mac, "src-tauri", "icons", "icon.icns"), join(app, "Contents", "Resources", "icon.icns"));
    // Signed with the person's own identity when they name one (then the
    // permission grants survive rebuilds), ad hoc otherwise.
    const identity = process.env.HEYCLICKY_SIGN_IDENTITY?.trim() || "-";
    spawnSync("codesign", ["--force", "--sign", identity, app], { stdio: "ignore" });
  }
  return true;
}

/// Opens the layer app, told where the server is and where its home is.
export function launch(mac: string, url: string, home: string): boolean {
  stop(mac);
  const r = spawnSync("open", ["-n", "--env", `HEYCLICKY_URL=${url}`, "--env", `HEYCLICKY_HOME=${home}`, bundle(mac)], { stdio: "ignore" });
  return r.status === 0;
}

/// Stops the layer app this checkout built, and no other.
export function stop(mac: string): void {
  spawnSync("pkill", ["-f", `^${exe(mac).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`], { stdio: "ignore" });
}
