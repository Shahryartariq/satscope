import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LeftOutNote } from "@/components/report/FixPanel";
import { ReportView } from "@/components/report/ReportView";
import { buildReport } from "@/lib/analyze";
import type { FixPlan } from "@/lib/fix";
import { SAMPLE_MARKET, SAMPLE_PAYMENT, SAMPLE_SNAPSHOTS } from "@/lib/sample";
import type { AddressSnapshot, MarketData } from "@/lib/types";
import { txid } from "./upstream";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const PAY: AddressSnapshot = { ...SAMPLE_SNAPSHOTS[SAMPLE_PAYMENT]!, role: "payment" };
const render = (snap: AddressSnapshot, market: MarketData = SAMPLE_MARKET) =>
  renderToStaticMarkup(createElement(ReportView, { report: buildReport([snap], market) }));

/** Links to a coin that has no row to land on. */
function deadLinks(html: string): string[] {
  const ids = new Set([...html.matchAll(/ id="(coin-[^"]+)"/g)].map((m) => m[1]));
  return [...html.matchAll(/href="#(coin-[^"]+)"/g)].map((m) => m[1]!).filter((id) => !ids.has(id));
}

describe("the report when no fee source answers", () => {
  const html = render(PAY, { ...SAMPLE_MARKET, feesUnknown: true });

  it("says so instead of showing made-up rates", () => {
    expect(html).toContain("The fee sources aren");
    expect(html).not.toContain("sat/vB");
  });

  it("keeps fixes switched off", () => {
    expect(html).toContain("Fixes are switched off");
    expect(html).not.toContain("Review the");
  });
});

describe("the report of a wallet with more coins than the table shows", () => {
  const plain = PAY.coins.find((c) => !c.inscriptions.length && !c.runes.length)!;
  const many = Array.from({ length: 700 }, (_, i) => ({ ...plain, txid: txid(i + 1), value: 50_000 + i }));
  const html = render({ ...PAY, coins: [...PAY.coins, ...many] });

  it("keeps a row for every coin with an inscription or Runes", () => {
    for (const c of PAY.coins.filter((c) => c.inscriptions.length || c.runes.length)) {
      expect(html).toContain(`id="coin-${c.txid}-${c.vout}"`);
    }
    expect(html.match(/<tr id="coin-/g)).toHaveLength(500);
  });

  it("has no link to a row that isn't there", () => {
    expect(html).toMatch(/href="#coin-/);
    expect(deadLinks(html)).toEqual([]);
  });
});

describe("the note about coins a fix leaves out", () => {
  const plan = (leftOut: FixPlan["leftOut"]) =>
    ({ inputs: [{ purpose: "move" }, { purpose: "move" }, { purpose: "fee" }], leftOut }) as unknown as FixPlan;
  const note = (leftOut: FixPlan["leftOut"]) =>
    renderToStaticMarkup(createElement(LeftOutNote, { plan: plan(leftOut) }));

  it("stays away when everything is covered", () => {
    expect(note({ overLimit: 0, tooSmall: 0 })).toBe("");
  });

  it("counts the coins that need another fix and the ones too small to move", () => {
    expect(note({ overLimit: 3, tooSmall: 0 })).toContain("takes 2 coins at most, so 3 more stay");
    expect(note({ overLimit: 0, tooSmall: 1 })).toContain("1 coin is too small");
  });
});
