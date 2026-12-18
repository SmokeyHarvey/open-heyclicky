import { describe, expect, it } from "vitest";
import { anthropicCaller } from "./anthropic";
import { openaiCaller, openaiPictureMaker } from "./openai";

function recorder(reply: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(reply), { status });
  }) as unknown as typeof fetch;
  return { f, calls, body: (i = 0) => JSON.parse(String(calls[i].init.body)), headers: (i = 0) => calls[i].init.headers as Record<string, string> };
}

describe("model callers", () => {
  it("asks OpenAI for JSON with the picture beside the words", async () => {
    const r = recorder({ choices: [{ message: { content: '{"segments":[]}' } }] });
    const m = openaiCaller({ apiKey: "sk-test", model: "m1", fetch: r.f });
    expect(await m.json("SYS", "USER", { jpegBase64: "QUJD" })).toBe('{"segments":[]}');
    expect(r.calls[0].url).toBe("https://api.openai.com/v1/chat/completions");
    expect(r.headers().authorization).toBe("Bearer sk-test");
    const b = r.body();
    expect(b.model).toBe("m1");
    expect(b.response_format).toEqual({ type: "json_object" });
    expect(b.messages[0]).toEqual({ role: "system", content: "SYS" });
    expect(b.messages[1].content[1].image_url.url).toBe("data:image/jpeg;base64,QUJD");
    await m.text("S", "U");
    expect(r.body(1).response_format).toBeUndefined();
    expect(r.body(1).messages[1].content).toBe("U");
  });

  it("asks Anthropic with the picture first, and reads only the text", async () => {
    const r = recorder({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "{\"a\":" }, { type: "text", text: "1}" }] });
    const m = anthropicCaller({ apiKey: "ak-test", fetch: r.f, browser: true });
    expect(await m.json("SYS", "USER", { jpegBase64: "QUJD" })).toBe('{"a":1}');
    expect(r.calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    const h = r.headers();
    expect(h["x-api-key"]).toBe("ak-test");
    expect(h["anthropic-dangerous-direct-browser-access"]).toBe("true");
    expect(h["anthropic-version"]).toBeTruthy();
    const b = r.body();
    expect(b.system).toBe("SYS");
    expect(b.messages[0].content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } });
    expect(b.messages[0].content[1]).toEqual({ type: "text", text: "USER" });
    const node = recorder({ content: [{ type: "text", text: "x" }] });
    await anthropicCaller({ apiKey: "k", fetch: node.f, browser: false, model: "other" }).text("s", "u");
    expect(node.headers()["anthropic-dangerous-direct-browser-access"]).toBeUndefined();
    expect(node.body().fallbacks).toBeUndefined();
  });

  it("fails with the status and never the key", async () => {
    const r = recorder({ error: { message: "bad" } }, 401);
    const err = await openaiCaller({ apiKey: "sk-secret", fetch: r.f }).json("s", "u").catch((e) => e);
    expect(err.status).toBe(401);
    expect(String(err.message)).not.toContain("sk-secret");
    const declined = recorder({ stop_reason: "refusal", content: [] });
    await expect(anthropicCaller({ apiKey: "k", fetch: declined.f }).json("s", "u")).rejects.toThrow(/declined/);
  });

  it("makes a wide JPEG picture", async () => {
    const r = recorder({ data: [{ b64_json: "SlBH" }] });
    expect(await openaiPictureMaker({ apiKey: "k", fetch: r.f })("a harbour")).toEqual({ jpegBase64: "SlBH", mime: "image/jpeg" });
    expect(r.body()).toMatchObject({ prompt: "a harbour", size: "1536x1024", output_format: "jpeg" });
  });
});
