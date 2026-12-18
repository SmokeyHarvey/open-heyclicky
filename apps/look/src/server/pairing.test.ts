import { describe, expect, it } from "vitest";
import { cookieToken, gate, isLoopback, MAX_MISSES, Pairing, type GateRequest } from "./pairing";

const req = (over: Partial<GateRequest> = {}): GateRequest => ({ method: "GET", path: "/", remote: "127.0.0.1", host: "localhost:4477", origin: undefined, marked: false, token: undefined, ...over });

describe("pairing a phone or tablet", () => {
  it("takes the right code once typed, and gives that device a session", () => {
    const p = new Pairing({ newCode: () => "123456" });
    expect(p.code).toBe("123456");
    expect(p.check("000000")).toBeNull();
    expect(p.check(" 123 456 ")).toBeTruthy();
    const token = p.check("123456")!;
    expect(p.allowed(token)).toBe(true);
    expect(p.allowed("made-up")).toBe(false);
    expect(p.allowed(undefined)).toBe(false);
    expect(p.check(123456)).toBeNull();
    expect(p.check("１２３４５６")).toBeNull();
  });

  it("changes the code after too many wrong tries, so it cannot be guessed", () => {
    let n = 0;
    const shown: string[] = [];
    const p = new Pairing({ newCode: () => String(111111 * ++n), onNewCode: (c) => shown.push(c) });
    for (let i = 0; i < MAX_MISSES; i++) expect(p.check("999999")).toBeNull();
    expect(shown).toEqual(["222222"]);
    expect(p.check("111111")).toBeNull();
    expect(p.check("222222")).toBeTruthy();
  });

  it("reads its cookie and knows this computer's own address", () => {
    expect(cookieToken("a=1; heyclicky_session=abc=; b=2")).toBe("abc=");
    expect(cookieToken(undefined)).toBeUndefined();
    expect(isLoopback("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopback("::1")).toBe(true);
    expect(isLoopback("192.168.1.4")).toBe(false);
  });

  it("lets this computer in, other devices only once paired, and no other site at all", () => {
    const pairing = new Pairing({ newCode: () => "123456" });
    const off = { lan: false, lanHosts: ["192.168.1.4"], pairing };
    const on = { ...off, lan: true };
    expect(gate(req(), off)).toBe("ok");
    expect(gate(req({ method: "POST", path: "/api/think", marked: true, origin: "http://localhost:4477" }), off)).toBe("ok");
    // Another site's page: no mark, or its own origin.
    expect(gate(req({ method: "POST", path: "/api/think" }), off)).toBe("forbidden");
    expect(gate(req({ method: "POST", path: "/api/think", marked: true, origin: "https://elsewhere.example" }), off)).toBe("forbidden");
    // A name rebound to this computer.
    expect(gate(req({ host: "evil.example:4477" }), off)).toBe("forbidden");
    // Wi-Fi devices: not at all while it is off.
    const phone = { remote: "192.168.1.9", host: "192.168.1.4:4477" };
    expect(gate(req(phone), off)).toBe("forbidden");
    expect(gate(req(phone), on)).toBe("ok");
    expect(gate(req({ ...phone, path: "/api/status" }), on)).toBe("pair");
    expect(gate(req({ ...phone, method: "POST", path: "/api/pair", marked: true }), on)).toBe("ok");
    const token = pairing.check("123456")!;
    expect(gate(req({ ...phone, path: "/api/status", token }), on)).toBe("ok");
    expect(gate(req({ ...phone, method: "POST", path: "/api/think", token }), on)).toBe("forbidden");
  });
});
