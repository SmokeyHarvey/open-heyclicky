import { isIP } from "node:net";
import type { Reference } from "@heyclicky/look-engine";
import { neverReadUrl } from "./guard";

/// Real reference pictures beside the drawing, with no account and no key:
/// Openverse's search of openly licensed pictures for the planner's
/// "search" words, and the pictures on the encyclopedia "page" it named.
/// Ported from Smart Jelly's no-account path (screen_look.rs,
/// `reference_images`; owner, 2026-12-13: "they should be able to do all
/// the things they can do with main app"). Each picture is credited as its
/// licence asks.

const OPENVERSE_SEARCH = "https://api.openverse.org/v1/images/";
/// What this app says it is to the free services: no one's name or address.
const AGENT = "JellyLook/0.1 (open-source app)";
/// The largest picture fetched.
const PHOTO_MAX = 15 * 1024 * 1024;

/// A picture's own first bytes: JPEG, PNG, GIF or WebP.
export function isPicture(b: Uint8Array): boolean {
  const ascii = (from: number, to: number) => Buffer.from(b.subarray(from, to)).toString("ascii");
  return (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && ascii(1, 4) === "PNG") || ascii(0, 4) === "GIF8" || (b.length > 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP");
}

/// Whether an address may be fetched: http or https, on the open web, not
/// this computer or the home network, and no site Jelly never reads.
export function addressOk(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  let near: boolean;
  const ip = isIP(host);
  if (ip === 4) {
    const [a, b] = host.split(".").map(Number);
    near = a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  } else if (ip === 6) {
    near = host === "::1" || host === "::" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  } else {
    near = !host || host === "localhost" || host.endsWith(".local") || !host.includes(".");
  }
  return !near && !neverReadUrl(url);
}

/// One GET from the open web, at most `max` bytes, with its kind.
export async function freeFetch(url: string, max: number, f: typeof fetch, signal?: AbortSignal): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!addressOk(url)) return null;
  try {
    const res = await f(url, { headers: { "user-agent": AGENT }, signal, redirect: "follow" });
    const length = Number(res.headers.get("content-length") ?? "0");
    if (!res.ok || length > max) return null;
    // A redirect may have gone somewhere it must not.
    if (res.url && res.url !== url && !addressOk(res.url)) return null;
    const mime = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0].trim();
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.length <= max ? { bytes, mime } : null;
  } catch {
    return null;
  }
}

/// A licence as a caption says it: "CC BY 2.0", "CC0", "public domain".
export function licenceWords(licence: string, version: string): string {
  const l = licence.trim().toLowerCase();
  if (!l) return "";
  if (l === "cc0") return "CC0";
  if (l === "pdm") return "public domain";
  return `CC ${l.toUpperCase()} ${version.trim()}`.trim();
}

interface Candidate {
  url: string;
  credit: string;
  width?: number;
  height?: number;
  page?: string;
}

/// Openverse's answer: each picture with its credit, licence and page.
export function parseOpenverse(body: unknown): Candidate[] {
  const results = ((body ?? {}) as { results?: unknown[] }).results;
  if (!Array.isArray(results)) return [];
  const s = (r: Record<string, unknown>, k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
  return results
    .map((x) => (x ?? {}) as Record<string, unknown>)
    .filter((r) => addressOk(s(r, "url")))
    .map((r) => {
      const [title, creator] = [s(r, "title"), s(r, "creator")];
      const who = title && creator ? `"${title}" by ${creator}` : creator ? `By ${creator}` : title;
      const licence = licenceWords(s(r, "license"), s(r, "license_version"));
      return {
        url: s(r, "url"),
        credit: [who, licence].filter(Boolean).join(", "),
        width: typeof r.width === "number" ? r.width : undefined,
        height: typeof r.height === "number" ? r.height : undefined,
        page: s(r, "foreign_landing_url"),
      };
    });
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "is").exec(tag);
  const v = m?.[1].replace(/&amp;/g, "&");
  return v && v.trim() ? v : null;
}

/// The pictures a page shows: its share picture first, then its own images
/// (the largest of each srcset). No drawings (SVG).
export function pageImages(html: string, page: string): string[] {
  const found: string[] = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gis)) {
    const tag = m[0];
    const named = (attr(tag, "property") ?? attr(tag, "name") ?? "").toLowerCase();
    if (["og:image", "og:image:url", "twitter:image"].includes(named)) {
      const c = attr(tag, "content");
      if (c) found.push(c);
    }
  }
  for (const m of html.matchAll(/<img\b[^>]*>/gis)) {
    const tag = m[0];
    const srcset = attr(tag, "srcset");
    const largest = srcset ? srcset.split(",").map((p) => p.trim().split(/\s+/)[0]).filter(Boolean).pop() : undefined;
    const src = largest ?? attr(tag, "src") ?? attr(tag, "data-src");
    if (src) found.push(src);
  }
  const out: string[] = [];
  for (const s of found) {
    if (s.startsWith("data:")) continue;
    let abs: string;
    try {
      abs = new URL(s, page).toString();
    } catch {
      continue;
    }
    if (!abs.split(/[?#]/)[0].toLowerCase().endsWith(".svg") && addressOk(abs) && !out.includes(abs)) out.push(abs);
    if (out.length >= 8) break;
  }
  return out;
}

/// Real references for "search" words and a "page": up to `max` pictures
/// as data URLs with their credits. Empty when nothing could be had.
export async function findReferences(search: string, page: string, max: number, f: typeof fetch = fetch, signal?: AbortSignal): Promise<Reference[]> {
  const candidates: Candidate[] = [];
  const p = page.trim();
  if (p) {
    const html = await freeFetch(p, 3_000_000, f, signal);
    if (html) {
      const host = new URL(p).hostname.replace(/^www\./, "");
      candidates.push(...pageImages(new TextDecoder().decode(html.bytes), p).map((url) => ({ url, credit: `From ${host}`, page: p })));
    }
  }
  const q = search.trim();
  if (q) {
    const found = await freeFetch(`${OPENVERSE_SEARCH}?q=${encodeURIComponent(q)}&page_size=20&mature=false`, 2_000_000, f, signal);
    if (found) {
      try {
        candidates.push(...parseOpenverse(JSON.parse(new TextDecoder().decode(found.bytes))));
      } catch {
        /* not JSON: no pictures from the search */
      }
    }
  }
  // Too small to be a real picture, when the size is known. Portrait art
  // is fine for a reference.
  const sized = candidates.filter((c) => c.width === undefined || c.height === undefined || c.width >= 500 || c.height >= 500);
  const out: Reference[] = [];
  for (const c of sized.slice(0, max * 3)) {
    if (out.length >= max || signal?.aborted) break;
    const got = await freeFetch(c.url, PHOTO_MAX, f, signal);
    // Icons, logos and buttons are small files.
    if (!got || !isPicture(got.bytes) || got.bytes.length < 25_000) continue;
    out.push({ src: `data:${got.mime || "image/jpeg"};base64,${Buffer.from(got.bytes).toString("base64")}`, credit: c.credit || "Found on the web" });
  }
  return out;
}
