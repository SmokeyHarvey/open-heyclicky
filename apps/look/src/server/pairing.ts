import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/// A phone or tablet on the same Wi-Fi opens Open HeyClicky only after typing
/// the code this computer shows (owner, 2026-11-26: "same code on both
/// screens + Allow is no security; show on one, type on the other"). The
/// code is shown in the terminal and in Settings on this computer only,
/// and typed on the device. A device that typed it gets a session cookie
/// that lasts until the server stops.

/// Wrong codes in a row before the code is replaced.
export const MAX_MISSES = 5;
export const COOKIE = "heyclicky_session";

export class Pairing {
  private current: string;
  private sessions = new Set<string>();
  private misses = 0;

  constructor(private opts: { newCode?: () => string; onNewCode?: (code: string) => void } = {}) {
    this.current = this.make();
  }

  private make(): string {
    return this.opts.newCode?.() ?? String(randomInt(0, 1_000_000)).padStart(6, "0");
  }

  get code(): string {
    return this.current;
  }

  /// The typed code: a new session token when it is right, null when not.
  /// After too many wrong codes in a row the code changes, so it cannot be
  /// guessed by trying them all.
  check(typed: unknown): string | null {
    const t = typeof typed === "string" ? typed.replace(/\s+/g, "") : "";
    const a = Buffer.from(t);
    const b = Buffer.from(this.current);
    const right = a.length === b.length && timingSafeEqual(a, b);
    if (!right) {
      this.misses++;
      if (this.misses >= MAX_MISSES) {
        this.misses = 0;
        this.current = this.make();
        this.opts.onNewCode?.(this.current);
      }
      return null;
    }
    this.misses = 0;
    const token = randomBytes(24).toString("base64url");
    this.sessions.add(token);
    return token;
  }

  allowed(token: string | undefined | null): boolean {
    return !!token && this.sessions.has(token);
  }
}

/// The session token from a Cookie header.
export function cookieToken(header: string | undefined): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return undefined;
}

/// A request from this computer itself.
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.replace(/^::ffff:/, "");
  return a === "::1" || a.startsWith("127.");
}

export interface GateRequest {
  method: string;
  path: string;
  remote: string | undefined;
  host: string | undefined;
  origin: string | undefined;
  /// The page's own header on every call that does something; a page from
  /// another site cannot send it without asking first, and is refused.
  marked: boolean;
  token: string | undefined;
}

export interface GateContext {
  lan: boolean;
  /// This computer's addresses on the network, for the Host check.
  lanHosts: string[];
  pairing: Pairing;
}

/// Whether a request may go on: "ok", "pair" (a device that has not typed
/// the code yet), or "forbidden" (another site, or an address that is not
/// this server's).
export function gate(r: GateRequest, ctx: GateContext): "ok" | "pair" | "forbidden" {
  const hostName = (h: string | undefined) => {
    if (!h) return "";
    try {
      return new URL(`http://${h}`).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    } catch {
      return "";
    }
  };
  const host = hostName(r.host);
  const local = ["localhost", "127.0.0.1", "::1"].includes(host);
  // Another name pointing at this server (a page that rebinds its own
  // address to this computer) is refused.
  if (!local && !(ctx.lan && ctx.lanHosts.includes(host))) return "forbidden";
  if (r.origin && r.origin !== "null") {
    let originHost = "";
    try {
      originHost = new URL(r.origin).host.toLowerCase();
    } catch {
      return "forbidden";
    }
    if (originHost !== (r.host ?? "").toLowerCase()) return "forbidden";
  }
  const api = r.path.startsWith("/api/");
  if (api && r.method !== "GET" && r.method !== "HEAD" && !r.marked) return "forbidden";
  if (isLoopback(r.remote)) return "ok";
  if (!ctx.lan) return "forbidden";
  // The page itself and the free models load before pairing, so the code
  // can be typed; nothing that spends or changes anything does.
  if (!api || r.path === "/api/pair" || r.path === "/api/hello") return "ok";
  return ctx.pairing.allowed(r.token) ? "ok" : "pair";
}
