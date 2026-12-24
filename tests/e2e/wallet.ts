import ecc from "@bitcoinerlab/secp256k1";
import { crypto, initEccLib, networks, Psbt, toXOnly, Transaction } from "bitcoinjs-lib";
import { ECPairFactory } from "ecpair";
import type { Page, Route } from "@playwright/test";
import { stubOrdinals } from "./ordinals";

/**
 * A mock Leather wallet that really signs. Its key is the public BIP-322 test
 * key, and broadcasts are intercepted, so nothing reaches the Bitcoin network.
 */

initEccLib(ecc);
const ECPair = ECPairFactory(ecc);
const key = ECPair.fromWIF("L3VFeEujGtevx9w18HD1fhRbCH67Az2dpCymeRE1SoPK6XQtaN2k");
const tweaked = key.tweak(crypto.taggedHash("TapTweak", toXOnly(key.publicKey)));
const PUB = Buffer.from(key.publicKey).toString("hex");
export const PAY = "bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l";
export const ORD = "bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3";

function signLikeAWallet(hex: string): string {
  const psbt = Psbt.fromHex(hex, { network: networks.bitcoin });
  psbt.data.inputs.forEach((input, i) => psbt.signInput(i, input.tapInternalKey ? tweaked : key));
  return psbt.toHex(); // Leather returns it unfinalised; Satscope finalises.
}

export interface MockWalletOptions {
  /** Keep the connect prompt open until `approveConnect` is called. */
  holdConnect?: boolean;
  /** Turn down the signing request, as a person pressing Cancel would. */
  rejectSigning?: boolean;
  /** Answers POST https://mempool.space/api/tx. The default accepts and returns the txid. */
  mempool?: (route: Route, txid: string) => Promise<void>;
  /** Answers POST https://blockstream.info/api/tx, the backup. The default is unreachable. */
  backup?: (route: Route, txid: string) => Promise<void>;
}

export async function installMockWallet(
  page: Page,
  options: MockWalletOptions = {},
): Promise<{ broadcasts: string[] }> {
  const broadcasts: string[] = [];
  await stubOrdinals(page);
  await page.exposeFunction("__mockSignPsbt", signLikeAWallet);
  await page.addInitScript(
    ({ pay, ord, pub, hold, reject }) => {
      const w = window as unknown as Record<string, unknown> & {
        __mockSignPsbt: (h: string) => Promise<string>;
      };
      const approved = new Promise<void>((resolve) => {
        w.__approveConnect = resolve;
        if (!hold) resolve();
      });
      w.LeatherProvider = {
        async request(method: string, params: { hex?: string }) {
          if (method === "getAddresses") {
            w.__connectAsked = true;
            await approved;
            return {
              result: {
                addresses: [
                  { symbol: "BTC", type: "p2wpkh", address: pay, publicKey: pub },
                  { symbol: "BTC", type: "p2tr", address: ord, publicKey: pub },
                ],
              },
            };
          }
          if (method === "signPsbt") {
            if (reject) throw new Error("User rejected the request");
            return { result: { hex: await w.__mockSignPsbt(params.hex!) } };
          }
          throw new Error(`mock wallet: ${method} not supported`);
        },
      };
    },
    {
      pay: PAY,
      ord: ORD,
      pub: PUB,
      hold: options.holdConnect ?? false,
      reject: options.rejectSigning ?? false,
    },
  );
  const answer = (handler: (route: Route, txid: string) => Promise<void>) => async (route: Route) => {
    const hex = route.request().postData() ?? "";
    broadcasts.push(hex);
    await handler(route, Transaction.fromHex(hex).getId());
  };
  await page.route(
    "https://mempool.space/api/tx",
    answer(options.mempool ?? ((route, txid) => route.fulfill({ status: 200, contentType: "text/plain", body: txid }))),
  );
  await page.route("https://blockstream.info/api/tx", answer(options.backup ?? ((route) => route.abort())));
  return { broadcasts };
}

/** Resolves once the wallet has been asked to connect. */
export async function connectAsked(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __connectAsked?: boolean }).__connectAsked === true);
}

export async function approveConnect(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __approveConnect: () => void }).__approveConnect());
}

/** Opens the merge fix on the test wallet's payment address and stops at the review step. */
export async function reviewMerge(page: Page) {
  await page.goto(`/address/${PAY}`);
  const panel = page.locator(".fix-panel");
  await panel.locator(".fix-merge").getByRole("button", { name: "Review the merge" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Leather/ })
    .click({ timeout: 15_000 });
  await panel.getByRole("checkbox").waitFor();
  return panel;
}
