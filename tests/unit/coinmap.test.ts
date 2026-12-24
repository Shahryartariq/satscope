import { describe, expect, it } from "vitest";
import { packCoins, radiusFor, tableCoins, type MapCoin } from "@/lib/coinmap";

const coins = (n: number, kind: MapCoin["kind"], value: (i: number) => number): MapCoin[] =>
  Array.from({ length: n }, (_, i) => ({ key: `${kind}-${i}`, kind, value: value(i) }));

describe("packCoins", () => {
  it("keeps every coin inside the picture without overlaps", () => {
    const { placed, height, hidden } = packCoins(
      [...coins(60, "clean", (i) => 10 ** (i % 9)), ...coins(20, "inscribed", () => 546)],
      600,
    );
    expect(placed).toHaveLength(80);
    expect(hidden).toBe(0);
    for (const c of placed) {
      expect(c.cx - c.r).toBeGreaterThanOrEqual(0);
      expect(c.cx + c.r).toBeLessThanOrEqual(600);
      expect(c.cy - c.r).toBeGreaterThanOrEqual(0);
      expect(c.cy + c.r).toBeLessThanOrEqual(height);
    }
    placed.forEach((a, i) =>
      placed.slice(i + 1).forEach((b) => expect(Math.hypot(a.cx - b.cx, a.cy - b.cy)).toBeGreaterThan(a.r + b.r)),
    );
  });

  it("draws at-risk coins first and says how many it left out", () => {
    const { placed, hidden } = packCoins([...coins(450, "clean", () => 1e6), ...coins(5, "inscribed", () => 330)], 960);
    expect(placed).toHaveLength(400);
    expect(hidden).toBe(55);
    expect(placed.filter((c) => c.kind === "inscribed")).toHaveLength(5);
  });

  it("copes with no coins and with extreme values", () => {
    expect(packCoins([], 960)).toMatchObject({ placed: [], hidden: 0 });
    expect(radiusFor(0)).toBeGreaterThan(0);
    expect(radiusFor(21e14)).toBeLessThanOrEqual(44);
  });
});

describe("tableCoins", () => {
  it("shows every coin, largest first, when they fit", () => {
    const all = [...coins(3, "clean", (i) => 1000 * (i + 1)), ...coins(1, "inscribed", () => 546)];
    expect(tableCoins(all, 500).map((c) => c.value)).toEqual([3000, 2000, 1000, 546]);
  });

  it("keeps inscriptions and Runes when the table is cut, although they are the smallest", () => {
    const all = [
      ...coins(700, "clean", (i) => 100_000 + i),
      ...coins(12, "inscribed", () => 330),
      ...coins(3, "runic", () => 546),
    ];
    const shown = tableCoins(all, 500);
    expect(shown).toHaveLength(500);
    expect(shown.filter((c) => c.kind === "inscribed")).toHaveLength(12);
    expect(shown.filter((c) => c.kind === "runic")).toHaveLength(3);
    // Still sorted by value, and the plain coins kept are the largest ones.
    expect(shown.map((c) => c.value)).toEqual(shown.map((c) => c.value).toSorted((a, b) => b - a));
    expect(shown[0]!.value).toBe(100_699);
  });

  it("has a row for every coin the map draws", () => {
    const all = [...coins(900, "clean", (i) => 5_000 + i), ...coins(120, "inscribed", () => 330)];
    const rows = new Set(tableCoins(all, 500).map((c) => c.key));
    expect(packCoins(all, 960).placed.every((c) => rows.has(c.key))).toBe(true);
  });
});
