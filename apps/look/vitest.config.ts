import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// The engine from its source, so the tests need no engine build first.
export default defineConfig({
  resolve: { alias: [{ find: /^@heyclicky\/look-engine$/, replacement: resolve(__dirname, "../../packages/look-engine/src/index.ts") }] },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
