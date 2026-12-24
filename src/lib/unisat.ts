import "server-only";
import { cached } from "./cache";
import { fetchJson, UpstreamError } from "./http";
import { spendUnits } from "./budget";
import { createPacer } from "./pace";
import type { InscriptionRef, RuneAmount, RuneBalance } from "./types";

/**
 * Ordinals and Runes data from the UniSat Open API (https://open-api.unisat.io).
 * Needs UNISAT_API_KEY; the free plan allows 30,000 calls a month and 5 a second.
 */

const BASE = "https://open-api.unisat.io";
const PAGE = 100;
const MAX_PAGES = 5;
const MAX_RUNES_PER_ADDRESS = 12;
/** 5 calls a second, with a little room for clocks that disagree. */
const pacer = createPacer(5, 1100, 10_000);

export function resetPaceForTests(): void {
  pacer.reset();
}

interface Envelope<T> {
  code: number;
  msg: string;
  data: T | null;
}

export interface UnisatInscriptionUtxo {
  txid: string;
  vout: number;
  satoshi: number;
  inscriptions: {
    inscriptionId: string;
    inscriptionNumber?: number;
    isBRC20?: boolean;
    moved?: boolean;
    offset?: number;
  }[];
}

export interface UnisatRuneBalance {
  amount: string;
  runeid: string;
  rune: string;
  spacedRune: string;
  symbol: string;
  divisibility: number;
}

export interface UnisatRuneUtxo {
  txid: string;
  vout: number;
  satoshi: number;
  runes: UnisatRuneBalance[];
}

export function hasUnisatKey(): boolean {
  return Boolean(process.env.UNISAT_API_KEY);
}

/** One UniSat call. When UniSat answers "slow down", it waits its turn and tries once more. */
async function call<T>(path: string, visitor?: string, retry = true): Promise<T> {
  const key = process.env.UNISAT_API_KEY;
  if (!key) throw new UpstreamError("UniSat API key not set");
  if (!spendUnits(1, visitor)) throw new UpstreamError("Daily UniSat budget used up");
  if (!(await pacer.turn())) throw new UpstreamError("Too many UniSat calls waiting");
  let body: Envelope<T>;
  try {
    body = await fetchJson<Envelope<T>>(`${BASE}${path}`, {
      headers: { Authorization: `Bearer ${key}` },
      timeoutMs: 10_000,
    });
  } catch (err) {
    if (!retry || !(err instanceof UpstreamError) || err.status !== 429) throw err;
    await new Promise((r) => setTimeout(r, 1100));
    return call(path, visitor, false);
  }
  if (body.code !== 0 || body.data == null) throw new UpstreamError(`UniSat: ${body.msg || "no data"}`);
  return body.data;
}

export function mapRune(r: UnisatRuneBalance): RuneAmount {
  return {
    id: r.runeid,
    name: r.spacedRune || r.rune,
    amount: r.amount,
    divisibility: r.divisibility ?? 0,
    symbol: r.symbol || "",
  };
}

export function mapInscriptions(u: UnisatInscriptionUtxo): InscriptionRef[] {
  // Ids end up in ordinals.com URLs in the browser, so only well-formed ones are kept.
  return (u.inscriptions ?? [])
    .filter((i) => VALID_INSCRIPTION_ID.test(i.inscriptionId))
    .map((i) => ({ id: i.inscriptionId, number: i.inscriptionNumber }));
}

/** A list from UniSat, and whether it holds every entry or was cut off at our page limit. */
interface Listing<T> {
  items: T[];
  complete: boolean;
}

const VALID_INSCRIPTION_ID = /^[0-9a-f]{64}i\d+$/;

/**
 * Whether the last page finished the list. Without a total, only a page that
 * came back less than full can be trusted to be the end.
 */
function isWhole(count: number, total: number | undefined, lastPage: number): boolean {
  return typeof total === "number" ? count >= total : lastPage < PAGE;
}

async function inscriptionUtxos(address: string, visitor?: string): Promise<Listing<UnisatInscriptionUtxo>> {
  const all: UnisatInscriptionUtxo[] = [];
  let complete = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await call<{ total?: number; utxo?: UnisatInscriptionUtxo[] }>(
      `/v1/indexer/address/${address}/inscription-utxo-data?cursor=${page * PAGE}&size=${PAGE}`,
      visitor,
    );
    const items = data.utxo ?? [];
    all.push(...items);
    complete = isWhole(all.length, data.total, items.length);
    if (complete || items.length < PAGE) break;
  }
  return { items: all, complete };
}

async function runeBalances(address: string, visitor?: string): Promise<Listing<UnisatRuneBalance>> {
  const data = await call<{ total?: number; detail?: UnisatRuneBalance[] }>(
    `/v1/indexer/address/${address}/runes/balance-list?start=0&limit=${PAGE}`,
    visitor,
  );
  const items = data.detail ?? [];
  return { items, complete: isWhole(items.length, data.total, items.length) };
}

async function runeUtxos(address: string, runeId: string, visitor?: string): Promise<Listing<UnisatRuneUtxo>> {
  const data = await call<{ total?: number; utxo?: UnisatRuneUtxo[] }>(
    `/v1/indexer/address/${address}/runes/${encodeURIComponent(runeId)}/utxo?start=0&limit=${PAGE}`,
    visitor,
  );
  const items = data.utxo ?? [];
  return { items, complete: isWhole(items.length, data.total, items.length) };
}

export interface OrdinalsOverlay {
  /** outpoint → inscriptions */
  inscriptions: Record<string, InscriptionRef[]>;
  /** outpoint → runes */
  runes: Record<string, RuneAmount[]>;
  balances: RuneBalance[];
  /**
   * False when a list was cut off (over 500 inscription coins, over 12 kinds of
   * Runes, or over 100 coins of one Rune), or when UniSat listed a coin without
   * details Satscope can read. Those coins would look like plain bitcoin, so the
   * address must not count as checked.
   */
  complete: boolean;
  /** Outpoints the address held when this data was fetched. Newer coins aren't covered by it. */
  seen: string[];
  /** The ones among `seen` that were deep enough in the chain for the index to know them (see HeldCoin). */
  settled: string[];
}

/** A coin the address holds now. */
export interface HeldCoin {
  outpoint: string;
  /** At least two confirmations. The index can lag a block, so an answer about a newer coin isn't final. */
  settled: boolean;
}

export function buildOverlay(
  insUtxos: UnisatInscriptionUtxo[],
  balances: UnisatRuneBalance[],
  runeUtxoLists: UnisatRuneUtxo[][],
  complete = true,
  held: HeldCoin[] = [],
): OrdinalsOverlay {
  const inscriptions: Record<string, InscriptionRef[]> = {};
  for (const u of insUtxos) {
    const refs = mapInscriptions(u);
    if (refs.length) inscriptions[`${u.txid}:${u.vout}`] = refs;
    else complete = false;
  }
  const runes: Record<string, RuneAmount[]> = {};
  for (const list of runeUtxoLists) {
    for (const u of list) {
      const key = `${u.txid}:${u.vout}`;
      const existing = runes[key] ?? [];
      for (const r of u.runes ?? []) if (!existing.some((e) => e.id === r.runeid)) existing.push(mapRune(r));
      if (existing.length) runes[key] = existing;
      else complete = false;
    }
  }
  return {
    inscriptions,
    runes,
    balances: balances.map(mapRune),
    complete,
    seen: held.map((c) => c.outpoint),
    settled: held.filter((c) => c.settled).map((c) => c.outpoint),
  };
}

/**
 * Inscriptions and Runes per coin for one address, cached for 10 minutes.
 * `held` are the coins the address holds now. The data is fetched again when one
 * of them is newer than the cached data, or has settled since, so a coin is
 * never reported as plain bitcoin because of an answer from before the index
 * knew about it.
 */
export async function getOrdinalsOverlay(
  address: string,
  held: HeldCoin[],
  visitor?: string,
): Promise<OrdinalsOverlay> {
  return cached(
    `ord3:${address}`,
    600,
    async () => {
      const [ins, balances] = await Promise.all([inscriptionUtxos(address, visitor), runeBalances(address, visitor)]);
      const kinds = balances.items.slice(0, MAX_RUNES_PER_ADDRESS);
      const lists = await Promise.all(kinds.map((b) => runeUtxos(address, b.runeid, visitor)));
      const complete =
        ins.complete &&
        balances.complete &&
        balances.items.length <= MAX_RUNES_PER_ADDRESS &&
        // A Rune with a balance sits on at least one coin.
        lists.every((l, i) => l.complete && (l.items.length > 0 || kinds[i]!.amount === "0"));
      return buildOverlay(
        ins.items,
        balances.items,
        lists.map((l) => l.items),
        complete,
        held,
      );
    },
    (hit) => {
      const seen = new Set(hit.seen);
      const settled = new Set(hit.settled);
      return held.every((c) => (c.settled ? settled : seen).has(c.outpoint));
    },
  );
}
