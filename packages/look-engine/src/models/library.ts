/// The free 3D model library: models made by others under CC0 or as
/// public-domain works, checked one by one (models/CREDITS.md). Name and
/// what it is, as the planner sees them. Kept in step with the files in
/// the repository's models/ folder: `<name>.glb` for each.
export interface LibraryModel {
  name: string;
  description: string;
}

export const LIBRARY: readonly LibraryModel[] = [
  { name: "astronaut", description: "an astronaut in a white spacesuit, realistic" },
  { name: "space_shuttle", description: "the Space Shuttle orbiter, realistic" },
  { name: "saturn_v", description: "the Saturn V moon rocket, realistic" },
  { name: "satellite", description: "an Earth-observation satellite with its solar panel, realistic" },
  { name: "earth", description: "the planet Earth with clouds, realistic" },
  { name: "heart", description: "a human heart, realistic anatomy" },
  { name: "person", description: "a man standing, simple low-poly" },
  { name: "car", description: "a sedan car, simple low-poly" },
  { name: "helicopter", description: "a helicopter, simple low-poly" },
  { name: "ship", description: "a cruise ship, simple low-poly" },
  { name: "dog", description: "a dog, low-poly" },
  { name: "cat", description: "a cat, blocky low-poly" },
  { name: "horse", description: "a horse, low-poly" },
  { name: "bird", description: "a bird, low-poly" },
  { name: "shark", description: "a shark, low-poly" },
  { name: "tree", description: "a tree, low-poly" },
];

const LIBRARY_NAME = /^[a-z0-9_]{2,40}$/;

/// Whether `name` is one of the library's models.
export function inLibrary(name: string, library: readonly LibraryModel[] = LIBRARY): boolean {
  return library.some((m) => m.name === name);
}

/// Where a library model is served: `<baseUrl><name>.glb`. Only plain
/// names (nothing that could walk out of the folder); null otherwise.
export function libraryUrl(baseUrl: string, name: unknown): string | null {
  if (typeof name !== "string" || !LIBRARY_NAME.test(name)) return null;
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${base}${name}.glb`;
}

/// A GLB file starts with the bytes "glTF".
export function isGlb(bytes: Uint8Array): boolean {
  return bytes.length > 12 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46;
}

export interface LibraryOptions {
  /// Where the host serves the repository's models/ folder, e.g. "/models/".
  baseUrl: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

/// One library model's GLB bytes, or null when it cannot be had.
export async function fetchLibraryModel(name: string, opts: LibraryOptions): Promise<Uint8Array | null> {
  const url = libraryUrl(opts.baseUrl, name);
  if (!url) return null;
  const f = opts.fetch ?? fetch;
  try {
    const res = await f(url, { signal: opts.signal });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    return isGlb(bytes) ? bytes : null;
  } catch {
    return null;
  }
}
