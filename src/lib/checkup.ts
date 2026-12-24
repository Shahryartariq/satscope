import "server-only";
import { normalizeAddress, parseAddress } from "./address";
import { buildReport } from "./analyze";
import { getAddressStats, getFees, getTipHeight, getUsdPrice, getUtxos, TooManyCoinsError } from "./esplora";
import { outpoint } from "./format";
import { SAMPLE_MARKET, SAMPLE_SNAPSHOTS, isSampleMode } from "./sample";
import type { AddressRole, AddressSnapshot, Coin, MarketData, Report } from "./types";
import { getOrdinalsOverlay, hasUnisatKey } from "./unisat";

export interface Target {
  address: string;
  role: AddressRole;
}

export class CheckupError extends Error {
  constructor(
    message: string,
    readonly kind: "invalid" | "upstream",
  ) {
    super(message);
  }
}

/** Says which source failed and why. Never pass an address: reports are private. */
function logFailure(what: string, err: unknown): void {
  console.warn(`[checkup] ${what}: ${err instanceof Error ? err.message : "unknown error"}`);
}

export async function getMarket(): Promise<MarketData> {
  if (isSampleMode()) return SAMPLE_MARKET;
  const [fees, usd, tipHeight] = await Promise.all([
    getFees().catch((err) => {
      logFailure("fees", err);
      return null;
    }),
    getUsdPrice(),
    getTipHeight(),
  ]);
  if (fees) return { fees, usd, tipHeight };
  return { fees: { fastest: 1, halfHour: 1, hour: 1, economy: 1, minimum: 1 }, feesUnknown: true, usd, tipHeight };
}

/**
 * Two confirmations. The Ordinals index can lag a block behind, and a coin it
 * hasn't seen yet would look like plain bitcoin. Unknown heights count as not settled.
 */
export function isSettled(coin: Pick<Coin, "confirmed" | "height">, tipHeight: number | null): boolean {
  return coin.confirmed && tipHeight != null && coin.height != null && tipHeight - coin.height >= 1;
}

async function snapshot(target: Target, tipHeight: Promise<number | null>, visitor?: string): Promise<AddressSnapshot> {
  const type = parseAddress(target.address);
  if (!type) throw new CheckupError(`"${target.address}" is not a valid Bitcoin address`, "invalid");

  if (isSampleMode()) {
    const s = SAMPLE_SNAPSHOTS[target.address];
    if (s) return { ...s, role: target.role };
    return {
      address: target.address,
      type,
      role: target.role,
      stats: { txCount: 0, receivedSats: 0, sentSats: 0, pendingTxCount: 0 },
      coins: [],
      indexed: true,
      runeBalances: [],
    };
  }

  let tooManyCoins = false;
  const [stats, listed] = await Promise.all([
    getAddressStats(target.address),
    getUtxos(target.address).catch((err) => {
      if (!(err instanceof TooManyCoinsError)) throw err;
      tooManyCoins = true;
      return [];
    }),
  ]).catch((err) => {
    logFailure("address data", err);
    throw new CheckupError("The Bitcoin data source isn't answering right now. Try again in a minute.", "upstream");
  });
  let coins: Coin[] = listed;

  let indexed = false;
  let runeBalances: AddressSnapshot["runeBalances"] = [];
  if (hasUnisatKey() && !tooManyCoins && coins.length > 0) {
    try {
      const tip = await tipHeight;
      const overlay = await getOrdinalsOverlay(
        target.address,
        coins.map((c) => ({ outpoint: outpoint(c), settled: isSettled(c, tip) })),
        visitor,
      );
      coins = coins.map((c) => {
        const key = outpoint(c);
        return { ...c, inscriptions: overlay.inscriptions[key] ?? [], runes: overlay.runes[key] ?? [] };
      });
      runeBalances = overlay.balances;
      // A cut-off list means some coins weren't checked: treat the address as not indexed.
      indexed = overlay.complete;
      if (!indexed) logFailure("Ordinals index", new Error("the list was cut off or had coins that can't be read"));
    } catch (err) {
      logFailure("Ordinals index", err);
      indexed = false;
    }
  } else if (coins.length === 0 && !tooManyCoins) {
    indexed = true; // nothing to check
  }

  return { address: target.address, type, role: target.role, stats, coins, indexed, runeBalances, tooManyCoins };
}

export function parseTargets(input: { address?: string; ordinals?: string; payment?: string }): Target[] {
  const out: Target[] = [];
  if (input.ordinals) out.push({ address: normalizeAddress(input.ordinals), role: "ordinals" });
  if (input.payment) {
    const p = normalizeAddress(input.payment);
    if (!out.some((t) => t.address === p)) out.push({ address: p, role: "payment" });
    else out[0]!.role = "single";
  }
  // A wallet with one address spends from it too, so it can't be treated as Ordinals-only.
  if (input.ordinals && !input.payment) out[0]!.role = "single";
  if (input.address) out.push({ address: normalizeAddress(input.address), role: "single" });
  return out;
}

/** `visitor` is charged for the UniSat calls this checkup makes (cached data is free). */
export async function runCheckup(targets: Target[], visitor?: string): Promise<Report> {
  if (targets.length === 0) throw new CheckupError("Enter a Bitcoin address to check.", "invalid");
  for (const t of targets) {
    if (!parseAddress(t.address))
      throw new CheckupError(`"${t.address}" is not a valid Bitcoin mainnet address.`, "invalid");
  }
  // One block height for the whole report, so the coins the index was asked about
  // as settled are exactly the ones fixes may use.
  const tip = isSampleMode() ? Promise.resolve(SAMPLE_MARKET.tipHeight) : getTipHeight();
  const [snaps, market, tipHeight] = await Promise.all([
    Promise.all(targets.map((t) => snapshot(t, tip, visitor))),
    getMarket(),
    tip,
  ]);
  return buildReport(snaps, { ...market, tipHeight });
}
