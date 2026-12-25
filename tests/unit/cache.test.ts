import { describe, expect, it, vi } from "vitest";
import { cached } from "@/lib/cache";

describe("cached", () => {
  it("shares one load between callers and keeps the answer", async () => {
    const load = vi.fn(async () => 7);
    expect(await Promise.all([cached("t:a", 60, load), cached("t:a", 60, load)])).toEqual([7, 7]);
    expect(await cached("t:a", 60, load)).toBe(7);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("doesn't keep a failure", async () => {
    await expect(cached("t:b", 60, async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await cached("t:b", 60, async () => "up")).toBe("up");
  });

  it("loads again when a cached answer doesn't fit", async () => {
    await cached("t:c", 60, async () => ["a"]);
    expect(
      await cached(
        "t:c",
        60,
        async () => ["a", "b"],
        (v) => v.includes("b"),
      ),
    ).toEqual(["a", "b"]);
  });

  it("never hands a caller a shared answer that doesn't cover what it asked for", async () => {
    let finish = (_: string[]) => {};
    const first = cached("t:d", 60, () => new Promise<string[]>((r) => (finish = r)));
    await new Promise((r) => setTimeout(r, 10));
    const second = cached(
      "t:d",
      60,
      async () => ["old", "new"],
      (v) => v.includes("new"),
    );
    await new Promise((r) => setTimeout(r, 10));
    finish(["old"]);
    expect(await first).toEqual(["old"]);
    expect(await second).toEqual(["old", "new"]);
  });
});
