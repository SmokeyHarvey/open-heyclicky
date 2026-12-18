import { useState } from "react";
import { postJson, type Status } from "./api";

/// Settings: how it thinks, the voice, the 3D model key, and whether
/// phones and tablets on the same Wi-Fi may open it. Keys are sent once to
/// this computer's own server and never come back: the page only learns
/// whether one is saved. The services are named here because the person
/// picks one.

type KeyName = keyof Status["keys"];

function KeyField({ name, label, status, onSaved }: { name: KeyName; label: string; status: Status; onSaved: (s: Status) => void }) {
  const [value, setValue] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const k = status.keys[name];
  const save = async (key: string | null) => {
    setBusy(true);
    setNote(null);
    try {
      onSaved(await postJson<Status>("/api/settings", { keys: { [name]: key } }));
      setValue("");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  if (k.fromEnv) {
    return (
      <div className="set-key">
        <span className="demo-label">{label}</span>
        <p className="demo-hint">Set in your terminal when Open HeyClicky started.</p>
      </div>
    );
  }
  return (
    <div className="set-key">
      <label className="demo-label" htmlFor={`key-${name}`}>{label}</label>
      {k.set ? (
        <div className="demo-row">
          <span className="set-saved">Saved</span>
          <button type="button" className="demo-button is-quiet" disabled={busy} onClick={() => void save(null)}>Forget key</button>
        </div>
      ) : (
        <div className="demo-row">
          <input
            id={`key-${name}`}
            className="demo-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste the key"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && value.trim() && void save(value.trim())}
          />
          <button type="button" className="demo-button" disabled={busy || !value.trim()} onClick={() => void save(value.trim())}>Save</button>
        </div>
      )}
      {note && <p className="demo-note">{note}</p>}
    </div>
  );
}

function Choice<T extends string>({ name, value, current, label, hint, disabled, onPick }: { name: string; value: T; current: T; label: string; hint?: string; disabled?: boolean; onPick: (v: T) => void }) {
  return (
    <label className={`set-choice${disabled ? " is-off" : ""}`}>
      <input type="radio" name={name} checked={current === value} disabled={disabled} onChange={() => onPick(value)} />
      <span>
        <b>{label}</b>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

export function Settings({ status, local, onChange, onClose }: { status: Status; local: boolean; onChange: (s: Status) => void; onClose: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const patch = async (p: Record<string, unknown>) => {
    setNote(null);
    try {
      onChange(await postJson<Status>("/api/settings", p));
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That didn't save. Try again.");
    }
  };
  const thinking = status.thinks
    ? { openai: "Thinking with your OpenAI key.", anthropic: "Thinking with your Anthropic key.", claude: "Thinking with your Claude subscription.", codex: "Thinking with your ChatGPT subscription." }[status.thinks]
    : "Nothing can think yet. Add a key, or install Claude Code or Codex and sign in.";
  const voiceKey: Partial<Record<Status["voice"], { name: KeyName; label: string }>> = {
    deepgram: { name: "deepgram", label: "Deepgram key" },
    elevenlabs: { name: "elevenlabs", label: "ElevenLabs key" },
    fish: { name: "fish", label: "Fish Audio key" },
  };
  const vk = voiceKey[status.voice];

  return (
    <div className="demo">
      <header className="demo-top set-top">
        <div>
          <h1>Settings</h1>
          <p>Your keys stay on this computer.</p>
        </div>
        <button type="button" className="demo-button is-quiet" onClick={onClose}>Done</button>
      </header>
      {note && <p className="demo-note">{note}</p>}

      <section className="demo-card">
        <span className="demo-label">How it thinks</span>
        <p className="demo-hint">{thinking}</p>
        <div className="set-choices">
          <Choice name="think" value="auto" current={status.think} label="Whatever is ready" hint="An AI key first, then a subscription on this computer." onPick={(v) => void patch({ think: v })} />
          <Choice name="think" value="openai" current={status.think} label="My OpenAI key" onPick={(v) => void patch({ think: v })} />
          <Choice name="think" value="anthropic" current={status.think} label="My Anthropic key" onPick={(v) => void patch({ think: v })} />
          <Choice name="think" value="claude" current={status.think} label="My Claude subscription" hint={status.can.claude ? "Claude Code is on this computer." : "Install Claude Code and sign in to use this."} disabled={!status.can.claude && status.think !== "claude"} onPick={(v) => void patch({ think: v })} />
          <Choice name="think" value="codex" current={status.think} label="My ChatGPT subscription" hint={status.can.codex ? "Codex is on this computer." : "Install Codex and sign in to use this."} disabled={!status.can.codex && status.think !== "codex"} onPick={(v) => void patch({ think: v })} />
        </div>
        <KeyField name="openai" label="OpenAI key" status={status} onSaved={onChange} />
        <KeyField name="anthropic" label="Anthropic key" status={status} onSaved={onChange} />
        <p className="demo-hint">Pictures of what things look like need the OpenAI key.</p>
      </section>

      <section className="demo-card">
        <span className="demo-label">Voice</span>
        <p className="demo-hint">With a voice, you can ask out loud and hear the answer. Without one, you type and read captions.</p>
        <div className="set-choices">
          <Choice name="voice" value="off" current={status.voice} label="No voice" onPick={(v) => void patch({ voice: v })} />
          <Choice name="voice" value="openai" current={status.voice} label="Same as my OpenAI key" onPick={(v) => void patch({ voice: v })} />
          <Choice name="voice" value="deepgram" current={status.voice} label="Deepgram" onPick={(v) => void patch({ voice: v })} />
          <Choice name="voice" value="elevenlabs" current={status.voice} label="ElevenLabs" onPick={(v) => void patch({ voice: v })} />
          <Choice name="voice" value="fish" current={status.voice} label="Fish Audio" onPick={(v) => void patch({ voice: v })} />
        </div>
        {status.voice === "openai" && !status.keys.openai.set && <p className="demo-hint">Add your OpenAI key above to use it for the voice.</p>}
        {vk && <KeyField name={vk.name} label={vk.label} status={status} onSaved={onChange} />}
      </section>

      <section className="demo-card">
        <span className="demo-label">3D models</span>
        <p className="demo-hint">Free models are always there. Real models made from a description need a Tripo key.</p>
        <KeyField name="tripo" label="Tripo key" status={status} onSaved={onChange} />
      </section>

      <section className="demo-card">
        <div className="set-switch-row">
          <span>
            <span className="demo-label">Phones and tablets</span>
            <p className="demo-hint">Let a phone or tablet on the same Wi-Fi open Open HeyClicky. It types a code first.</p>
          </span>
          <button type="button" role="switch" aria-checked={status.lan} aria-label="Phones and tablets" className={`set-switch${status.lan ? " is-on" : ""}`} disabled={!local} onClick={() => void patch({ lan: !status.lan })}>
            <span />
          </button>
        </div>
        {status.lan && status.pairCode && (
          <div className="set-pair">
            {status.lanUrls?.length ? <p>On the phone or tablet, open <b>{status.lanUrls.join(" or ")}</b></p> : <p>No Wi-Fi address was found on this computer.</p>}
            <p>Then type this code: <b className="set-code">{status.pairCode}</b></p>
            <p className="demo-hint">Over Wi-Fi the browser keeps the microphone off, so type your questions there.</p>
          </div>
        )}
      </section>
    </div>
  );
}
