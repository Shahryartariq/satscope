import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetBudgetsForTests } from "@/lib/budget";
import { getMarket, parseTargets, runCheckup } from "@/lib/checkup";
import { getUsdPrice } from "@/lib/esplora";
import { resetPaceForTests } from "@/lib/unisat";
import { FakeUpstream, inscriptionCoin, runeBalance, runeCoin, taproot, txid, utxo } from "./upstream";

// Vercel's Runtime Cache, in memory and emptied between tests.
const store = vi.hoisted(() => new Map<string, { value: unknown; until: number }>());
vi.mock("@vercel/functions", () => ({
  getCache: () => ({
    get: async (key: string) => {
      const hit = store.get(key);
      return hit && hit.until > Date.now() ? hit.value : null;
    },
    set: async (key: string, value: unknown, { ttl }: { ttl: number }) => {
      store.set(key, { value, until: Date.now() + ttl * 1000 });
    },
  }),
}));

/**
 * The checkup end to end on the server, with every outside API replaced by a
 * fake.
 */

let up: FakeUpstream;
beforeEach(() => {
  store.clear();
  resetBudgetsForTests();
  resetPaceForTests();
  vi.stubEnv("UNISAT_API_KEY", "test-key");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  up = new FakeUpstream();
  vi.stubGlobal("fetch", up.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const check = (address: string) => runCheckup([{ address, role: "single" }]);
const kindOf = (r: Awaited<ReturnType<typeof check>>, n: number) => r.coins.find((c) => c.txid === txid(n))!.kind;

describe("runCheckup", () => {
  it("joins coins with inscriptions and Runes", async () => {
    const a = taproot(1);
    up.utxos[a] = [utxo(1, 546), utxo(2, 546), utxo(3, 80_000)];
    up.inscriptions[a] = { total: 1, utxo: [inscriptionCoin(1)] };
    up.balances[a] = { total: 1, detail: [runeBalance("840000:3")] };
    up.runes[`${a}/840000:3`] = { total: 1, utxo: [runeCoin(2, "840000:3")] };
    const r = await check(a);
    expect(r.indexed).toBe(true);
    expect([kindOf(r, 1), kindOf(r, 2), kindOf(r, 3)]).toEqual(["inscribed", "runic", "clean"]);
    expect(r.totals).toMatchObject({ sats: 81_092, coins: 3, inscriptions: 1, runeKinds: 1 });
  });

  it("asks for the address and its coins at the same time", async () => {
    const a = taproot(2);
    let release = () => {};
    up.hold(`/address/${a}`, new Promise<void>((r) => (release = r)));
    const running = check(a);
    await vi.waitFor(() => expect(up.calls.some((u) => u.endsWith(`/address/${a}/utxo`))).toBe(true));
    release();
    await running;
  });

  it("uses the backup when mempool.space is down", async () => {
    const a = taproot(3);
    up.utxos[a] = [utxo(1, 9_000)];
    up.fail("https://mempool.space/", 503);
    const r = await check(a);
    expect(r.totals.sats).toBe(9_000);
    expect(up.calls.some((u) => u.startsWith("https://blockstream.info/"))).toBe(true);
  });

  it("explains an outage and never logs the address", async () => {
    const a = taproot(4);
    up.fail("https://mempool.space/", 503);
    up.fail("https://blockstream.info/", 503);
    await expect(check(a)).rejects.toMatchObject({ kind: "upstream" });
    const logged = vi.mocked(console.warn).mock.calls.flat().join(" ");
    expect(logged).toContain("503");
    expect(logged).not.toContain(a);
  });

  it("treats an address with too many coins as too large, not as an outage", async () => {
    const a = taproot(5);
    up.fail(`/address/${a}/utxo`, 400, "Too many unspent transaction outputs");
    const r = await check(a);
    expect(r.scored).toBe(false);
    expect(r.addresses[0]!.tooManyCoins).toBe(true);
  });
});

describe("the Ordinals check never passes a coin it couldn't read", () => {
  it("switches off when a listed coin has only unreadable inscription ids", async () => {
    const a = taproot(10);
    up.utxos[a] = [utxo(1, 20_000)];
    up.inscriptions[a] = { total: 1, utxo: [{ ...inscriptionCoin(1), inscriptions: [{ inscriptionId: "odd-id" }] }] };
    expect((await check(a)).addresses[0]!.indexed).toBe(false);
  });

  it("switches off when a listed coin has no inscription list or no Rune details", async () => {
    const a = taproot(11);
    up.utxos[a] = [utxo(1, 20_000)];
    up.inscriptions[a] = { total: 1, utxo: [{ txid: txid(1), vout: 0, satoshi: 20_000 }] };
    expect((await check(a)).addresses[0]!.indexed).toBe(false);

    const b = taproot(12);
    up.utxos[b] = [utxo(1, 20_000)];
    up.balances[b] = { total: 1, detail: [runeBalance("840000:3")] };
    up.runes[`${b}/840000:3`] = { total: 1, utxo: [{ ...runeCoin(1, "840000:3"), runes: [] }] };
    expect((await check(b)).addresses[0]!.indexed).toBe(false);
  });

  it("switches off when a Rune has a balance but none of its coins are listed", async () => {
    const a = taproot(13);
    up.utxos[a] = [utxo(1, 20_000)];
    up.balances[a] = { total: 1, detail: [runeBalance("840000:3")] };
    up.runes[`${a}/840000:3`] = { total: 0, utxo: [] };
    expect((await check(a)).addresses[0]!.indexed).toBe(false);
  });

  it("doesn't trust a full page that comes without a total", async () => {
    const a = taproot(14);
    up.utxos[a] = [utxo(1, 20_000)];
    up.balances[a] = { total: 1, detail: [runeBalance("840000:3")] };
    up.runes[`${a}/840000:3`] = { utxo: Array.from({ length: 100 }, (_, i) => runeCoin(i + 2, "840000:3")) };
    expect((await check(a)).addresses[0]!.indexed).toBe(false);

    // Half a page without a total is clearly the end of the list.
    const b = taproot(15);
    up.utxos[b] = [utxo(1, 20_000)];
    up.inscriptions[b] = { utxo: [inscriptionCoin(1)] };
    const r = await check(b);
    expect(r.addresses[0]!.indexed).toBe(true);
    expect(kindOf(r, 1)).toBe("inscribed");
  });

  it("reads every page of a long inscription list", async () => {
    const a = taproot(16);
    const all = Array.from({ length: 150 }, (_, i) => inscriptionCoin(i + 1));
    up.utxos[a] = all.map((_, i) => utxo(i + 1, 546));
    up.inscriptions[a] = { total: 150, utxo: all };
    const r = await check(a);
    expect(r.totals.inscriptions).toBe(150);
    expect(r.indexed).toBe(true);
  });

  it("switches off when UniSat is down, and says why in the log", async () => {
    const a = taproot(17);
    up.utxos[a] = [utxo(1, 546)];
    up.fail("https://open-api.unisat.io/", 500);
    const r = await check(a);
    expect(r.indexed).toBe(false);
    expect(kindOf(r, 1)).toBe("unverified");
    expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).toContain("open-api.unisat.io answered 500");
  });

  it("looks again once a coin settles, instead of trusting an answer from before", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
    const a = taproot(18);
    // The coin has just been mined and the index hasn't caught up: it looks plain.
    up.utxos[a] = [utxo(1, 20_000, up.tip)];
    expect(kindOf(await check(a), 1)).toBe("clean");
    // One block later (coins and height are re-read after a minute) the index knows better.
    vi.setSystemTime(new Date("2026-12-24T12:02:00Z"));
    up.tip += 1;
    up.inscriptions[a] = { total: 1, utxo: [inscriptionCoin(1)] };
    expect(kindOf(await check(a), 1)).toBe("inscribed");
  });

  it("keeps using the cached answer while nothing has changed", async () => {
    const a = taproot(19);
    up.utxos[a] = [utxo(1, 20_000)];
    await check(a);
    const before = up.calls.filter((u) => u.includes("unisat")).length;
    await check(a);
    expect(up.calls.filter((u) => u.includes("unisat")).length).toBe(before);
  });

  it("tries once more when UniSat says to slow down", async () => {
    const a = taproot(20);
    up.utxos[a] = [utxo(1, 546)];
    up.inscriptions[a] = { total: 1, utxo: [inscriptionCoin(1)] };
    up.failOnce(`/address/${a}/inscription-utxo-data`, 429);
    const r = await check(a);
    expect(r.indexed).toBe(true);
    expect(kindOf(r, 1)).toBe("inscribed");
  }, 10_000);

  it("never starts more than five UniSat calls in one second", async () => {
    const a = taproot(21);
    up.utxos[a] = Array.from({ length: 9 }, (_, i) => utxo(i + 1, 546));
    const ids = Array.from({ length: 9 }, (_, i) => `840000:${i + 1}`);
    up.balances[a] = { total: 9, detail: ids.map(runeBalance) };
    ids.forEach((id, i) => (up.runes[`${a}/${id}`] = { total: 1, utxo: [runeCoin(i + 1, id)] }));
    const r = await check(a);
    expect(r.indexed).toBe(true);
    const at = up.times.filter((t) => t.url.includes("unisat")).map((t) => t.at);
    expect(at).toHaveLength(11);
    for (let i = 5; i < at.length; i++) expect(at[i]! - at[i - 5]!).toBeGreaterThanOrEqual(990);
  }, 15_000);
});

describe("fees and price", () => {
  it("reads mempool.space", async () => {
    const m = await getMarket();
    expect(m.fees.fastest).toBe(12);
    expect(m.feesUnknown).toBeFalsy();
  });

  it("uses the backup when mempool.space sends fees it can't use", async () => {
    up.mempoolFees = { fastestFee: null, halfHourFee: 2, hourFee: 1, economyFee: 1, minimumFee: 1 };
    up.estimates = { "1": 9, "3": 7, "6": 5, "144": 2, "1008": 1 };
    expect((await getMarket()).fees).toMatchObject({ fastest: 9, economy: 2 });
  });

  it("says fees are unknown instead of inventing them", async () => {
    up.mempoolFees = {};
    up.estimates = {};
    expect((await getMarket()).feesUnknown).toBe(true);
  });

  it("doesn't keep a failed price lookup", async () => {
    up.fail("/v1/prices", 500);
    up.fail("coingecko", 500);
    expect(await getUsdPrice()).toBeNull();
    up.recover();
    expect(await getUsdPrice()).toBe(96_000);
  });

  it("ignores a block height that isn't a number", async () => {
    up.fail("https://mempool.space/api/blocks/tip/height", 200, "<html>maintenance</html>");
    expect((await getMarket()).tipHeight).toBe(up.tip);
  });

  it("answers with sample data in sample mode", async () => {
    vi.stubEnv("SATSCOPE_SAMPLE_DATA", "1");
    expect((await getMarket()).usd).toBe(96_000);
    expect(up.calls).toEqual([]);
  });
});

describe("parseTargets", () => {
  const A = taproot(1);
  const B = taproot(2);
  it("names each address by the job it does", () => {
    expect(parseTargets({ ordinals: A, payment: B })).toEqual([
      { address: A, role: "ordinals" },
      { address: B, role: "payment" },
    ]);
    expect(parseTargets({ ordinals: A, payment: A })).toEqual([{ address: A, role: "single" }]);
    expect(parseTargets({ address: A })).toEqual([{ address: A, role: "single" }]);
    expect(parseTargets({})).toEqual([]);
  });

  it("treats a wallet's only address as one that is also spent from", () => {
    expect(parseTargets({ ordinals: A })).toEqual([{ address: A, role: "single" }]);
  });
});
