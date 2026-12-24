import { payments } from "bitcoinjs-lib";
import { initEccLib } from "bitcoinjs-lib";
import ecc from "@bitcoinerlab/secp256k1";
import type { UnisatInscriptionUtxo, UnisatRuneBalance, UnisatRuneUtxo } from "@/lib/unisat";

initEccLib(ecc);

/** A different valid Taproot address for each number. */
export function taproot(n: number): string {
  // Any x-only key on the curve will do: tweak the generator's x coordinate.
  const G = Buffer.from("79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798", "hex");
  const tweak = Buffer.alloc(32);
  tweak.writeUInt32BE(n, 28);
  return payments.p2tr({ pubkey: ecc.xOnlyPointAddTweak(G, tweak)!.xOnlyPubkey }).address!;
}

export const txid = (n: number) => n.toString(16).padStart(64, "0");

export function utxo(n: number, value: number, height = 974_000) {
  return {
    txid: txid(n),
    vout: 0,
    value,
    status: { confirmed: true, block_height: height, block_time: 1_793_000_000 },
  };
}

export function inscriptionCoin(n: number): UnisatInscriptionUtxo {
  return {
    txid: txid(n),
    vout: 0,
    satoshi: 546,
    inscriptions: [{ inscriptionId: `${txid(n)}i0`, inscriptionNumber: n }],
  };
}

export function runeBalance(id: string): UnisatRuneBalance {
  return { amount: "100", runeid: id, rune: `RUNE${id}`, spacedRune: `RUNE•${id}`, symbol: "R", divisibility: 0 };
}

export function runeCoin(n: number, id: string): UnisatRuneUtxo {
  return { txid: txid(n), vout: 0, satoshi: 546, runes: [runeBalance(id)] };
}

interface Rule {
  match: string;
  status: number;
  body: string;
  once: boolean;
}

/** Stands in for mempool.space, blockstream.info, CoinGecko and UniSat. */
export class FakeUpstream {
  tip = 974_802;
  utxos: Record<string, ReturnType<typeof utxo>[]> = {};
  inscriptions: Record<string, { total?: number; utxo: Partial<UnisatInscriptionUtxo>[] }> = {};
  balances: Record<string, { total?: number; detail: UnisatRuneBalance[] }> = {};
  runes: Record<string, { total?: number; utxo: UnisatRuneUtxo[] }> = {};
  mempoolFees: unknown = { fastestFee: 12, halfHourFee: 8, hourFee: 5, economyFee: 2, minimumFee: 1 };
  estimates: unknown = { "1": 10, "3": 8, "6": 6, "144": 2, "1008": 1 };
  times: { url: string; at: number }[] = [];
  private rules: Rule[] = [];
  private held: { match: string; until: Promise<void> }[] = [];

  get calls(): string[] {
    return this.times.map((t) => t.url);
  }

  /** Every URL containing `match` gets this answer. */
  fail(match: string, status: number, body = "") {
    this.rules.push({ match, status, body, once: false });
  }

  failOnce(match: string, status: number) {
    this.rules.push({ match, status, body: "", once: true });
  }

  recover() {
    this.rules = [];
  }

  /** URLs ending in `match` wait for the promise. */
  hold(match: string, until: Promise<void>) {
    this.held.push({ match, until });
  }

  fetch = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    this.times.push({ url, at: performance.now() });
    for (const h of this.held) if (url.endsWith(h.match)) await h.until;
    const rule = this.rules.find((r) => url.includes(r.match));
    if (rule) {
      if (rule.once) this.rules = this.rules.filter((r) => r !== rule);
      return new Response(rule.body, { status: rule.status });
    }
    return this.answer(new URL(url));
  };

  private answer(u: URL): Response {
    const json = (v: unknown) => Response.json(v);
    const p = u.pathname;
    if (u.host === "open-api.unisat.io") {
      const ok = (data: unknown) => json({ code: 0, msg: "ok", data });
      const address = p.split("/")[4]!;
      if (p.endsWith("/inscription-utxo-data")) {
        const list = this.inscriptions[address] ?? { total: 0, utxo: [] };
        const from = Number(u.searchParams.get("cursor"));
        return ok({ total: list.total, utxo: list.utxo.slice(from, from + Number(u.searchParams.get("size"))) });
      }
      if (p.endsWith("/balance-list")) return ok(this.balances[address] ?? { total: 0, detail: [] });
      return ok(this.runes[`${address}/${decodeURIComponent(p.split("/")[6]!)}`] ?? { total: 0, utxo: [] });
    }
    if (p.endsWith("/fees/recommended")) return json(this.mempoolFees);
    if (p.endsWith("/fee-estimates")) return json(this.estimates);
    if (p.endsWith("/v1/prices")) return json({ USD: 96_000 });
    if (p.endsWith("/tip/height")) return new Response(String(this.tip));
    const address = /\/address\/([^/]+)/.exec(p)?.[1];
    if (address && p.endsWith("/utxo")) return json(this.utxos[address] ?? []);
    if (address) {
      const sum = (this.utxos[address] ?? []).reduce((s, c) => s + c.value, 0);
      const none = { funded_txo_sum: 0, spent_txo_sum: 0, tx_count: 0 };
      return json({ chain_stats: { funded_txo_sum: sum, spent_txo_sum: 0, tx_count: 3 }, mempool_stats: none });
    }
    return new Response("", { status: 404 });
  }
}
