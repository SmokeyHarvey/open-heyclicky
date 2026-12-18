import { useState } from "react";
import { postJson } from "./api";

/// A phone or tablet opening Open HeyClicky over Wi-Fi types the code the
/// computer shows. It is never shown here.
export function Pair({ onPaired }: { onPaired: () => void }) {
  const [code, setCode] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pair = async () => {
    setBusy(true);
    setNote(null);
    try {
      await postJson("/api/pair", { code: code.trim() });
      onPaired();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That didn't work. Try again.");
      setCode("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="demo">
      <header className="demo-top">
        <h1>Open HeyClicky</h1>
        <p>Type the code shown on your computer, in the terminal or in Settings.</p>
      </header>
      <section className="demo-card">
        <label className="demo-label" htmlFor="code">Code</label>
        <div className="demo-row">
          <input
            id="code"
            className="demo-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="6 digits"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && code.length === 6 && void pair()}
          />
          <button type="button" className="demo-button" disabled={busy || code.length !== 6} onClick={() => void pair()}>Pair</button>
        </div>
        {note && <p className="demo-note">{note}</p>}
      </section>
    </div>
  );
}
