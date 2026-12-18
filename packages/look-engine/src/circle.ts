/// Circling: while the hotkey is held the cursor draws, and only a path
/// that really goes round something circles it.

/// How far round its own middle a path goes, in radians.
export function swept(path: [number, number][], cx: number, cy: number): number {
  let total = 0;
  let last: number | null = null;
  for (const [x, y] of path) {
    // Right at the middle the angle jumps about; those points say nothing.
    if (Math.hypot(x - cx, y - cy) < 3) continue;
    const a = Math.atan2(y - cy, x - cx);
    if (last !== null) {
      let d = a - last;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      total += d;
    }
    last = a;
  }
  return Math.abs(total);
}

/// A circle goes most of the way round (2026-11-02: moving the cursor to a
/// tour's Next button while holding the keys was taken as circling 487x300,
/// and Look explained over the tour). A move, an L or a U-turn sweeps half
/// to three quarters of a turn; even a sloppy circle sweeps more than this.
export const CIRCLE_SWEEP = 1.6 * Math.PI;

/// The area the cursor went round, padded and kept on the screen, as
/// [x, y, w, h]; null for a cursor that barely moved or only moved
/// somewhere without going round.
export function pathArea(path: [number, number][]): [number, number, number, number] | null {
  if (path.length < 4) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of path) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  if (x1 - x0 < 24 || y1 - y0 < 24) return null;
  if (swept(path, (x0 + x1) / 2, (y0 + y1) / 2) < CIRCLE_SWEEP) return null;
  const pad = 8;
  const x = Math.max(0, x0 - pad);
  const y = Math.max(0, y0 - pad);
  return [x, y, x1 + pad - x, y1 + pad - y];
}
