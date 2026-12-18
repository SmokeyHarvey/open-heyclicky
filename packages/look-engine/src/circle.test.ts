import { describe, expect, it } from "vitest";
import { pathArea } from "./circle";

/// Points along a line, `n` of them, from a to b.
function line(a: [number, number], b: [number, number], n: number): [number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  });
}

describe("circling", () => {
  it("circles nothing with a still cursor", () => {
    expect(pathArea([[10, 10], [11, 10], [12, 11], [12, 12]])).toBeNull();
    expect(pathArea([[100, 100], [300, 110], [310, 250], [90, 240], [100, 102]])).toEqual([82, 92, 236, 166]);
  });

  it("does not take moving the cursor somewhere as circling", () => {
    // Live 2026-11-02: across the screen to a tour's Next button.
    expect(pathArea(line([900, 300], [420, 860], 60))).toBeNull();
    const l = [...line([100, 100], [600, 100], 40), ...line([600, 100], [600, 500], 40)];
    expect(pathArea(l)).toBeNull();
    const u = [...line([100, 100], [100, 400], 30), ...line([100, 400], [400, 400], 30), ...line([400, 400], [400, 100], 30)];
    expect(pathArea(u)).toBeNull();
    // A real circle, and a sloppy oval that stops short of closing.
    const ring = (turn: number): [number, number][] =>
      Array.from({ length: 81 }, (_, i) => {
        const a = (turn * i) / 80;
        return [500 + 220 * Math.cos(a), 400 + 120 * Math.sin(a)];
      });
    expect(pathArea(ring(2 * Math.PI))).not.toBeNull();
    expect(pathArea(ring(1.75 * Math.PI))).not.toBeNull();
    expect(pathArea(ring(1.2 * Math.PI))).toBeNull();
  });
});
