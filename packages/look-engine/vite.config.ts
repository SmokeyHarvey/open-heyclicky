import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { threeSourceAlias } from "./vite.shared";

// Library build: the core ("index") and the renderers ("react"), with the
// scene kit and three.js inlined as text for the scene frame. React and
// three stay the host's own.
export default defineConfig({
  resolve: { alias: [threeSourceAlias(__dirname)] },
  esbuild: { jsx: "automatic" },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    // Readable output: people debug into it.
    minify: false,
    target: "es2022",
    lib: {
      entry: { index: resolve(__dirname, "src/index.ts"), react: resolve(__dirname, "src/react.ts") },
      formats: ["es"],
    },
    rollupOptions: {
      external: (id) => id === "react" || id === "react-dom" || id.startsWith("react/") || id === "three" || id.startsWith("three/examples/"),
    },
  },
  plugins: [
    {
      name: "copy-look-css",
      closeBundle() {
        mkdirSync(resolve(__dirname, "dist"), { recursive: true });
        copyFileSync(resolve(__dirname, "src/render/look.css"), resolve(__dirname, "dist/look.css"));
      },
    },
  ],
});
