import { afterEach, describe, expect, it, vi } from "vitest";
import { broadcast, BroadcastError } from "@/lib/psbt";

const TXID = "ab".repeat(32);
type Answer = Response | Error;

/** mempool.space answers first, blockstream.info second. */
function network(...answers: Answer[]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const a = answers.shift();
    if (!a) throw new Error("unexpected call");
    if (a instanceof Error) throw a;
    return a;
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const refused = (text: string) => new Response(text, { status: 400 });
const failure = async () => {
  try {
    await broadcast("00", TXID);
  } catch (e) {
    return e as BroadcastError;
  }
  throw new Error("it was sent");
};

afterEach(() => vi.unstubAllGlobals());

describe("broadcast", () => {
  it("returns the txid from the first server", async () => {
    const fetch = network(new Response(TXID));
    expect(await broadcast("00", TXID)).toBe(TXID);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uses the backup when the first server is down", async () => {
    network(new Response("bad gateway", { status: 502 }), new Response(TXID));
    expect(await broadcast("00", TXID)).toBe(TXID);
  });

  it.each([
    'sendrawtransaction RPC error: {"code":-27,"message":"Transaction already in block chain"}',
    'sendrawtransaction RPC error: {"code":-27,"message":"Transaction outputs already in utxo set"}',
    "txn-already-in-mempool",
    "txn-already-known",
  ])("counts %s as sent", async (text) => {
    network(new TypeError("Failed to fetch"), refused(text));
    expect(await broadcast("00", TXID)).toBe(TXID);
  });

  it("reports a rejection once, without asking the backup", async () => {
    const fetch = network(refused("min relay fee not met"));
    const e = await failure();
    expect(e.message).toContain("rejected the transaction: min relay fee not met");
    expect(e.uncertain).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("says the result is unknown when nobody answers", async () => {
    network(new TypeError("Failed to fetch"), new TypeError("Failed to fetch"));
    const e = await failure();
    expect(e).toBeInstanceOf(BroadcastError);
    expect(e.uncertain).toBe(true);
    expect(e.message).not.toContain("rejected");
  });

  it("stays unsure when the first reply was lost and the backup sees the coins as spent", async () => {
    network(new TypeError("Failed to fetch"), refused("bad-txns-inputs-missingorspent"));
    expect((await failure()).uncertain).toBe(true);
  });

  it("gives up on a silent server", async () => {
    const fetch = network(new Response(TXID));
    await broadcast("00", TXID);
    expect(fetch.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);
  });
});
