import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { threeSourceAlias } from "../../packages/look-engine/vite.shared";

const engine = resolve(__dirname, "../../packages/look-engine");
const draco = resolve(engine, "draco");
const models = resolve(__dirname, "../../models");
const types: Record<string, string> = { ".glb": "model/gltf-binary", ".js": "text/javascript", ".wasm": "application/wasm" };

/// The Draco decoder copied into the build; in development the models and
/// the decoder are served from their own folders.
function staticFolders(): Plugin {
  let outDir = "dist/web";
  return {
    name: "heyclicky-static-folders",
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    configureServer(server) {
      const folders: Record<string, string> = { "/models/": models, "/draco/": draco };
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        for (const [prefix, dir] of Object.entries(folders)) {
          if (!url.startsWith(prefix)) continue;
          const name = url.slice(prefix.length);
          const file = resolve(dir, name);
          if (!/^[\w.-]+$/.test(name) || !existsSync(file) || !statSync(file).isFile()) {
            res.statusCode = 404;
            res.end();
            return;
          }
          res.setHeader("content-type", types[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream");
          createReadStream(file).pipe(res);
          return;
        }
        next();
      });
    },
    closeBundle() {
      const to = resolve(outDir, "draco");
      mkdirSync(to, { recursive: true });
      for (const name of readdirSync(draco)) copyFileSync(resolve(draco, name), resolve(to, name));
    },
  };
}

// The web app, built from the engine's source. `npm run dev` serves it
// with hot reload and sends /api to a running `heyclicky` server.
export default defineConfig({
  plugins: [react(), staticFolders()],
  resolve: {
    alias: [
      threeSourceAlias(engine),
      { find: /^@heyclicky\/look-engine\/look\.css$/, replacement: resolve(engine, "src/render/look.css") },
      { find: /^@heyclicky\/look-engine\/react$/, replacement: resolve(engine, "src/react.ts") },
      { find: /^@heyclicky\/look-engine$/, replacement: resolve(engine, "src/index.ts") },
    ],
    dedupe: ["react", "react-dom", "three"],
  },
  server: { proxy: { "/api": { target: "http://127.0.0.1:4477", changeOrigin: false } } },
  build: {
    outDir: "dist/web",
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    // Two pages: the web app, and the layer page the Mac app shows in its
    // see-through window (apps/mac).
    rollupOptions: { input: { index: resolve(__dirname, "index.html"), layer: resolve(__dirname, "layer.html") } },
  },
});
