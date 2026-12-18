import { describe, expect, it } from "vitest";
import { bankingUrl, neverReadApp, neverReadShare, neverReadUrl } from "./guard";
import { addressOk, findReferences, licenceWords, pageImages, parseOpenverse } from "./refs";

const JPEG = new Uint8Array(30_000);
JPEG[0] = 0xff;
JPEG[1] = 0xd8;

describe("real references, with no key", () => {
  it("credit each Openverse picture as its licence asks", () => {
    const got = parseOpenverse({
      results: [
        { url: "https://live.staticflickr.com/a.jpg", title: "Saturn V", creator: "NASA", license: "pdm", license_version: "", width: 1200, height: 800, foreign_landing_url: "https://flickr.com/p/1" },
        { url: "http://192.168.1.2/x.jpg", title: "near" },
      ],
    });
    expect(got).toEqual([{ url: "https://live.staticflickr.com/a.jpg", credit: '"Saturn V" by NASA, public domain', width: 1200, height: 800, page: "https://flickr.com/p/1" }]);
    expect(licenceWords("by-sa", "2.0")).toBe("CC BY-SA 2.0");
    expect(licenceWords("cc0", "1.0")).toBe("CC0");
    expect(parseOpenverse({})).toEqual([]);
  });

  it("take a page's share picture first, then its own images, never drawings", () => {
    const html = `<meta property="og:image" content="https://upload.example.org/full.jpg">
      <img src="/small.png" srcset="/a.jpg 320w, /b.jpg 1024w"><img src="icon.svg"><img data-src="//cdn.example.org/c.jpg">`;
    expect(pageImages(html, "https://en.wikipedia.org/wiki/Saturn_V")).toEqual(["https://upload.example.org/full.jpg", "https://en.wikipedia.org/b.jpg", "https://cdn.example.org/c.jpg"]);
  });

  it("fetch only the open web, never this computer, the home network or sites Jelly never reads", () => {
    for (const ok of ["https://upload.wikimedia.org/a.jpg", "http://example.org/x"]) expect(addressOk(ok)).toBe(true);
    for (const no of ["file:///etc/passwd", "http://localhost/x", "http://127.0.0.1/", "http://10.0.0.2/", "http://[::1]/", "http://printer.local/", "http://intranet/", "https://www.chase.com/", "https://app.metamask.io/", "https://uidai.gov.in/"]) expect(addressOk(no)).toBe(false);
    expect(bankingUrl("https://netbanking.hdfcbank.com/")).toBe(true);
    expect(neverReadUrl("https://en.wikipedia.org/")).toBe(false);
  });

  it("finds pictures from the search and the page, and leaves out icons", async () => {
    const asked: string[] = [];
    const f = (async (url: string) => {
      asked.push(url);
      if (url.startsWith("https://api.openverse.org/")) return new Response(JSON.stringify({ results: [{ url: "https://img.example.org/big.jpg", title: "Rocket", creator: "A", license: "by", license_version: "4.0" }, { url: "https://img.example.org/tiny.jpg", width: 100, height: 80 }] }));
      if (url === "https://en.wikipedia.org/wiki/Saturn_V") return new Response('<meta property="og:image" content="https://upload.example.org/logo.jpg">');
      if (url === "https://upload.example.org/logo.jpg") return new Response(new Uint8Array([0xff, 0xd8, 1, 2]), { headers: { "content-type": "image/jpeg" } });
      return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const refs = await findReferences("Saturn V rocket", "https://en.wikipedia.org/wiki/Saturn_V", 3, f);
    expect(refs.length).toBe(1);
    expect(refs[0].credit).toBe('"Rocket" by A, CC BY 4.0');
    expect(refs[0].src.startsWith("data:image/jpeg;base64,/9")).toBe(true);
    expect(asked.some((u) => u.includes("q=Saturn%20V%20rocket"))).toBe(true);
    expect(asked).not.toContain("https://img.example.org/tiny.jpg");
  });

  it("never pictures a password manager or a wallet that was shared", () => {
    for (const app of ["1Password", "1password 8", "Keychain Access", "Ledger Live", "metamask", "My Wallet"]) expect(neverReadApp(app)).toBe(true);
    for (const app of ["Safari", "Google Chrome", "Preview", ""]) expect(neverReadApp(app)).toBe(false);
    expect(neverReadShare("Bitwarden - My Vault")).toBe("Bitwarden");
    expect(neverReadShare("Saturn V - Wikipedia")).toBeNull();
  });
});
