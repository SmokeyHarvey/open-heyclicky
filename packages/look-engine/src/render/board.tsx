import { Component, type ReactNode } from "react";
import type { LookRegion, Rect } from "../events";
import type { Card, Item, Mark, Part, PlanJson, Segment } from "../plan";

/// The pure drawing parts of the layer: marks on the picture, the board's
/// hand-drawn items, and the helpers that place them. No state, no host.

/// A box in the picture's pixels, on the screen.
export function onScreen(r: LookRegion, b: [number, number, number, number]): Rect {
  const sx = r.w / (r.img_w || r.w);
  const sy = r.h / (r.img_h || r.h);
  return { x: r.x + b[0] * sx, y: r.y + b[1] * sy, w: b[2] * sx, h: b[3] * sy };
}

/// A card for a plan that came without one: each part's words, as said.
export function cardOf(plan: PlanJson): Card {
  if (plan.card && plan.card.items?.length) return plan.card;
  return {
    title: plan.card?.title || plan.title || "Here's what this is",
    subtitle: plan.card?.subtitle,
    items: plan.segments.map((s, i) => ({ id: `s${i}`, kind: "text" as const, text: s.say })),
  };
}
export function segmentsOf(plan: PlanJson): Segment[] {
  if (plan.model?.parts?.length) return plan.segments;
  if (plan.card && plan.card.items?.length) return plan.segments;
  return plan.segments.map((s, i) => ({ ...s, show: [...(s.show ?? []), `s${i}`] }));
}

/// A smooth line through the cursor's points.
export function smooth(path: [number, number][]): string {
  if (path.length < 2) return "";
  let d = `M${path[0][0]} ${path[0][1]}`;
  for (let i = 1; i < path.length - 1; i++) {
    const [x, y] = path[i];
    const [nx, ny] = path[i + 1];
    d += ` Q${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
  }
  const [lx, ly] = path[path.length - 1];
  return `${d} L${lx} ${ly}`;
}

export function MarkView({ m, r, i, old }: { m: Mark; r: LookRegion; i: number; old: boolean }) {
  const b = onScreen(r, m.box);
  const pad = 6;
  const cls = `look-mark${old ? " is-old" : ""}`;
  const style = { animationDelay: `${i * 160}ms, ${i * 160 + 2_600}ms` };
  if (m.kind === "underline") return <path className={cls} style={style} d={`M${b.x - 2} ${b.y + b.h + 4} Q ${b.x + b.w / 2} ${b.y + b.h + 9} ${b.x + b.w + 2} ${b.y + b.h + 3}`} />;
  if (m.kind === "box") return <rect className={cls} style={style} x={b.x - pad} y={b.y - pad} width={b.w + pad * 2} height={b.h + pad * 2} rx={8} />;
  if (m.kind === "arrow") {
    const x = b.x + b.w / 2;
    const y = b.y - 10;
    return <path className={cls} style={style} d={`M${x - 46} ${y - 54} Q ${x - 30} ${y - 10} ${x} ${y} M${x - 12} ${y - 4} L${x} ${y} L${x - 2} ${y - 13}`} />;
  }
  return <ellipse className={cls} style={style} cx={b.x + b.w / 2} cy={b.y + b.h / 2} rx={b.w / 2 + pad + 4} ry={b.h / 2 + pad} />;
}

/// Hand-drawn icons for the board (network, stack, check...).
export function Icon({ name }: { name: string }) {
  const node = (cx: number, cy: number) => <circle key={`${cx}-${cy}`} className="look-node" cx={cx} cy={cy} r={6} />;
  switch (name) {
    case "network":
      return (
        <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true">
          <path d="M14 12 L50 36 M14 36 L50 12 M14 12 L50 12 M14 36 L50 36" />
          {node(14, 12)}{node(14, 36)}{node(50, 12)}{node(50, 36)}
        </svg>
      );
    case "stack":
      return (
        <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true">
          <rect x="6" y="4" width="40" height="28" rx="2" /><rect x="12" y="10" width="40" height="28" rx="2" /><rect x="18" y="16" width="40" height="28" rx="2" className="look-fill" />
        </svg>
      );
    case "check":
      return <svg className="look-icon is-gold" viewBox="0 0 64 48" aria-hidden="true"><path d="M16 26 L27 36 L48 12" /></svg>;
    case "loop":
      return <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true"><path d="M48 24 A16 16 0 1 1 40 10 M40 3 L41 11 L33 13" /></svg>;
    case "doc":
      return <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true"><path d="M20 4 H40 L48 12 V44 H20 Z M26 18 H42 M26 26 H42 M26 34 H36" /></svg>;
    case "chip":
      return <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true"><rect x="18" y="10" width="28" height="28" rx="3" /><path d="M24 4 V10 M32 4 V10 M40 4 V10 M24 38 V44 M32 38 V44 M40 38 V44 M12 18 H18 M12 30 H18 M46 18 H52 M46 30 H52" /></svg>;
    case "user":
      return <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true"><circle cx="32" cy="16" r="9" /><path d="M14 44 C16 30 48 30 50 44" /></svg>;
    case "gear":
      return <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true"><circle cx="32" cy="24" r="9" /><path d="M32 6 V12 M32 36 V42 M14 24 H20 M44 24 H50 M19 11 L23 15 M41 33 L45 37 M45 11 L41 15 M23 33 L19 37" /></svg>;
    case "chart":
      return <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true"><path d="M10 6 V42 H56 M14 36 L26 26 L36 30 L52 12" /></svg>;
    default:
      return <svg className="look-icon" viewBox="0 0 64 48" aria-hidden="true"><circle cx="32" cy="24" r="12" /></svg>;
  }
}

export function PartView({ p, i }: { p: Part; i: number }) {
  const style = { animationDelay: `${i * 280}ms` };
  if ("chips" in p) return <span className="look-part look-chips" style={style}>{p.chips.map((c, k) => <span key={k} className={`look-chip is-${p.tone ?? "in"}`}>{c}</span>)}</span>;
  if ("box" in p) return <span className={`look-part look-box is-${p.tone ?? "plain"}`} style={style}>{p.box}</span>;
  if ("icon" in p) return <span className="look-part" style={style}><Icon name={p.icon} /></span>;
  if ("arrow" in p) {
    return (
      <svg className="look-part look-row-arrow" style={style} viewBox="0 0 80 16" preserveAspectRatio="none" aria-hidden="true">
        <path d="M2 8 H72 M64 2 L74 8 L64 14" style={{ animationDelay: `${i * 280}ms` }} />
      </svg>
    );
  }
  return <span className="look-part look-row-text" style={style}>{p.text}</span>;
}

const SKETCH_INK: Record<string, string> = { in: "#4d7fd0", out: "#d0604f", good: "#4a9e6b", warm: "#e08a3a", plain: "#555b61", none: "#555b61" };
const SKETCH_FILL: Record<string, string> = { in: "#dbe7fa", out: "#f8dcd6", good: "#dcefe2", warm: "#fbe6cf", plain: "#eceae5", none: "none" };

/// A teacher's line drawing (say, a jet from the side): the outline,
/// the parts, labels and arrows, each drawn on the sentence that names it.
export function SketchView({ it, seg }: { it: Extract<Item, { kind: "sketch" }>; seg: number }) {
  // Keyed by their place in the plan, so a shape drawn once never redraws.
  const shapes = (it.shapes ?? []).slice(0, 40).map((sh, n) => ({ sh, n })).filter(({ sh }) => (sh.at ?? 0) <= Math.max(0, seg));
  const pts = (p: [number, number][]) => (p ?? []).map((q) => q.join(",")).join(" ");
  return (
    <div className="look-sketch">
      {it.view && <span className="look-label">{it.view}</span>}
      <svg viewBox="-2 -2 104 64" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <defs>
          {Object.entries(SKETCH_INK).map(([k, c]) => (
            <marker key={k} id={`look-head-${k}`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 Z" fill={c} />
            </marker>
          ))}
        </defs>
        {shapes.map(({ sh, n: i }) => {
          const key = `${i}-${sh.type}`;
          const tone = ("tone" in sh && sh.tone) || "plain";
          const style = { animationDelay: `${(i % 8) * 90}ms` };
          if (sh.type === "path" && /^[MLHVCSQTAZmlhvcsqtaz0-9\s.,-]+$/.test(sh.d ?? "")) return <path key={key} data-at={sh.at ?? 0} className="look-sk look-part" style={{ ...style, stroke: SKETCH_INK[tone], fill: SKETCH_FILL[tone] }} d={sh.d} />;
          if (sh.type === "poly") return <polygon key={key} data-at={sh.at ?? 0} className="look-sk look-part" style={{ ...style, stroke: SKETCH_INK[tone], fill: SKETCH_FILL[tone] }} points={pts(sh.points)} />;
          if (sh.type === "rect") return <rect key={key} data-at={sh.at ?? 0} className="look-sk look-part" style={{ ...style, stroke: SKETCH_INK[tone], fill: SKETCH_FILL[tone] }} x={sh.x} y={sh.y} width={sh.w} height={sh.h} rx={0.6} />;
          if (sh.type === "ellipse") return <ellipse key={key} data-at={sh.at ?? 0} className="look-sk look-part" style={{ ...style, stroke: SKETCH_INK[tone], fill: SKETCH_FILL[tone] }} cx={sh.cx} cy={sh.cy} rx={sh.rx} ry={sh.ry} />;
          if (sh.type === "line") return <polyline key={key} data-at={sh.at ?? 0} className="look-sk look-part" style={{ ...style, fill: "none" }} points={pts(sh.points)} />;
          if (sh.type === "arrow") {
            const t = tone === "plain" || tone === "none" ? "plain" : tone;
            return <line key={key} data-at={sh.at ?? 0} className="look-sk is-arrow look-part" style={{ ...style, stroke: SKETCH_INK[t] }} x1={sh.from?.[0]} y1={sh.from?.[1]} x2={sh.to?.[0]} y2={sh.to?.[1]} markerEnd={`url(#look-head-${t})`} />;
          }
          if (sh.type === "label") {
            return (
              <g key={key}>
                {sh.to && <line className="look-sk-lead" x1={sh.x} y1={sh.y + 0.8} x2={sh.to[0]} y2={sh.to[1]} />}
                <text data-at={sh.at ?? 0} className="look-sk-label look-part" style={style} x={sh.x} y={sh.y} textAnchor="middle">{sh.text}</text>
              </g>
            );
          }
          return null;
        })}
      </svg>
      {it.caption && <span className="look-caption">{it.caption}</span>}
    </div>
  );
}

/// One board item, drawn as it appears.
export function ItemView({ it, seg = 0 }: { it: Item; seg?: number }) {
  if (it.kind === "sketch") return <SketchView it={it} seg={seg} />;
  if (it.kind === "row") {
    return (
      <div className="look-row-wrap">
        {it.label && <span className="look-label">{it.label}</span>}
        <div className="look-row">
          {it.n != null && <span className="look-n">{it.n}</span>}
          {(it.parts ?? []).map((p, i) => <PartView key={i} p={p} i={i} />)}
        </div>
        {it.loop && (
          <svg className="look-loop" viewBox="0 0 300 30" preserveAspectRatio="none" aria-hidden="true">
            <path d="M290 4 C 280 28, 30 30, 16 8 M10 16 L16 6 L24 13" />
          </svg>
        )}
        {it.caption && <span className="look-caption">{it.caption}</span>}
      </div>
    );
  }
  if (it.kind === "pair") {
    return (
      <div className="look-pair">
        <div className="look-pair-side">
          {it.left_label && <span className="look-label">{it.left_label}</span>}
          <span className="look-box is-in">{it.left}</span>
        </div>
        <svg className="look-pair-arrow" viewBox="0 0 120 16" preserveAspectRatio="none" aria-hidden="true">
          <path d="M2 8 H112 M104 2 L114 8 L104 14" />
        </svg>
        <div className="look-pair-side is-right">
          {it.right_label && <span className="look-label">{it.right_label}</span>}
          <span className="look-box is-out">{it.right}</span>
        </div>
        {it.caption && <span className="look-caption">{it.caption}</span>}
      </div>
    );
  }
  if (it.kind === "flow") {
    return (
      <div className="look-flow">
        {it.steps.map((s, i) => (
          <span key={i} className="look-flow-step" style={{ animationDelay: `${i * 450}ms` }}>
            {i > 0 && <span className="look-flow-arrow">→</span>}
            <span className="look-flow-box">{s}</span>
          </span>
        ))}
      </div>
    );
  }
  if (it.kind === "bullets") return <ul className="look-bullets">{it.items.map((s, i) => <li key={i} style={{ animationDelay: `${i * 400}ms` }}>{s}</li>)}</ul>;
  return <p className="look-text">{it.text}</p>;
}

/// A 3D model that fails to build says so in the log and shows a short
/// note, instead of blanking the whole layer.
export class Guard extends Component<{ children: ReactNode; onLog?: (text: string) => void }, { failed: string | null }> {
  state = { failed: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { failed: String(e) };
  }
  componentDidCatch(e: unknown, info: { componentStack?: string | null }) {
    this.props.onLog?.(`3D failed: ${String(e)} ${(info.componentStack ?? "").slice(0, 300)}`);
  }
  render() {
    return this.state.failed ? <div className="look-bar is-error">The 3D model could not be drawn.</div> : this.props.children;
  }
}

// A short fingerprint of a scene's code: a new scene gets a new frame. The
// frame is told to build only when it first loads, so a follow-up drawn
// into the same board never built and fell back to the parts model
// (2026-11-05).
export function codeKey(code: string): string {
  let h = 0;
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) | 0;
  return `${code.length}-${h}`;
}
