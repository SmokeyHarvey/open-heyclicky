import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import type { Alias } from "vite";

/// three.js's single-file build, as text for the sandboxed scene frame.
/// three's package exports do not list build/three.cjs, so it is found by
/// path. Used by this package's build and by any Vite app that builds the
/// engine from source (the demo).
export function threeSourceAlias(fromDir: string): Alias {
  const require = createRequire(resolve(fromDir, "package.json"));
  const three = resolve(dirname(require.resolve("three")), "three.cjs");
  return { find: /^three\/build\/three\.cjs\?raw$/, replacement: `${three}?raw` };
}
