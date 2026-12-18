import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

/// Real 3D models made for a scene (people, vehicles...), turned from GLB
/// into three.js's own JSON here, so the sandboxed scene loads them with
/// the core loader alone (it has no GLB loader and no network).

const TEXTURE_KEYS = ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap"] as const;

/// Textures no larger than this on a side: a model's 2048 px maps made the
/// hand-over many megabytes for no visible gain at this size on screen.
function shrinkTextures(root: THREE.Object3D, max: number) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const rec = m as unknown as Record<string, THREE.Texture | null | undefined>;
      for (const k of TEXTURE_KEYS) {
        const t = rec[k];
        const img = t?.image as { width?: number; height?: number } | undefined;
        if (!t || !img?.width || !img?.height || (img.width <= max && img.height <= max)) continue;
        const s = max / Math.max(img.width, img.height);
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * s);
        c.height = Math.round(img.height * s);
        c.getContext("2d")?.drawImage(t.image as CanvasImageSource, 0, 0, c.width, c.height);
        t.image = c;
        t.needsUpdate = true;
      }
    }
  });
}

/// Where the Draco decoder files are served (the package's draco/ folder:
/// draco_decoder.js, draco_decoder.wasm, draco_wasm_wrapper.js). Some
/// library models are Draco-compressed.
let dracoPath = "/draco/";
export function setDracoPath(path: string) {
  const next = path.endsWith("/") ? path : `${path}/`;
  if (next !== dracoPath) {
    dracoPath = next;
    draco?.dispose();
    draco = null;
  }
}

/// Decoded with three.js's own decoder, once per window.
let draco: DRACOLoader | null = null;
function gltfLoader(): GLTFLoader {
  if (!draco) {
    draco = new DRACOLoader();
    draco.setDecoderPath(dracoPath);
  }
  return new GLTFLoader().setDRACOLoader(draco);
}

/// Base64 GLB models by id, as three.js JSON by id. A model that cannot be
/// read is left out (the scene shows a plain stand-in) and said in `onLog`.
export async function assetsToJson(models: Record<string, string> | undefined, onLog?: (text: string) => void): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [id, b64] of Object.entries(models ?? {})) {
    try {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
      const gltf = await gltfLoader().parseAsync(bin, "");
      shrinkTextures(gltf.scene, 1024);
      out[id] = gltf.scene.toJSON();
    } catch (e) {
      onLog?.(`model ${id} could not be read: ${String(e).slice(0, 200)}`);
    }
  }
  return out;
}
