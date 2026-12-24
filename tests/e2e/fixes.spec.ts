import { address, networks, Transaction } from "bitcoinjs-lib";
import { expect, test } from "@playwright/test";
import { installMockWallet, ORD, PAY } from "./wallet";

/** End-to-end test of the one-click fixes with a mock Leather wallet that really signs (see wallet.ts). */

function outputs(hex: string) {
  return Transaction.fromHex(hex).outs.map((o) => ({
    address: address.fromOutputScript(o.script, networks.bitcoin),
    value: Number(o.value),
  }));
}

test.describe("one-click fixes", () => {
  test("moves an inscription and Runes out of the payment address", async ({ page }) => {
    const { broadcasts } = await installMockWallet(page);
    await page.goto(`/wallet?o=${ORD}&p=${PAY}`);
    const panel = page.locator(".fix-panel");
    const move = panel.locator(".fix-move");
    await expect(move).toContainText("Move 1 inscription and Runes on 1 coin to your Ordinals address");
    await move.getByRole("button", { name: "Review the move" }).click();

    const dialog = page.getByRole("dialog", { name: "Connect a Bitcoin wallet" });
    await dialog.getByRole("button", { name: /Leather/ }).click({ timeout: 15_000 });

    const spent = panel.locator("table").first().locator("tbody tr");
    await expect(spent).toHaveCount(3);
    // The Runes-only coin goes first, so its Runes stay off the inscription.
    await expect(spent.nth(0)).toContainText("DOG•GO•TO•THE•MOON");
    await expect(spent.nth(1)).toContainText("1 inscription");
    await expect(spent.nth(2)).toContainText("pays the fee");
    const created = panel.locator("table").nth(1).locator("tbody tr");
    await expect(created.nth(0)).toContainText("Your Ordinals address");
    await expect(created.nth(2)).toContainText("Your payment address");

    const signButton = panel.getByRole("button", { name: "Sign in your wallet" });
    await expect(signButton).toBeDisabled();
    await panel.getByText("No rush").click();
    await panel.getByRole("checkbox").check();
    await signButton.click();
    await expect(panel.getByText("Signed, and it matches what you reviewed")).toBeVisible();
    expect(broadcasts).toHaveLength(0); // nothing is sent before the second click
    await panel.getByRole("button", { name: "Send to the network" }).click();
    await expect(panel.getByText("Sent to the network")).toBeVisible();

    expect(broadcasts).toHaveLength(1);
    const outs = outputs(broadcasts[0]!);
    expect(outs.slice(0, 2)).toEqual([
      { address: ORD, value: 546 },
      { address: ORD, value: 546 },
    ]);
    expect(outs[2]!.address).toBe(PAY);
    const txid = Transaction.fromHex(broadcasts[0]!).getId();
    await expect(panel.getByRole("link", { name: "Track it on mempool.space" })).toHaveAttribute(
      "href",
      `https://mempool.space/tx/${txid}`,
    );
  });

  test("merges plain coins and leaves inscriptions alone", async ({ page }) => {
    const { broadcasts } = await installMockWallet(page);
    await page.goto(`/address/${PAY}`);
    const panel = page.locator(".fix-panel");
    await panel.locator(".fix-merge").getByRole("button", { name: "Review the merge" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Leather/ })
      .click({ timeout: 15_000 });
    await expect(panel.locator("table").first().locator("tbody tr")).toHaveCount(6);
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: "Sign in your wallet" }).click();
    await panel.getByRole("button", { name: "Send to the network" }).click();
    await expect(panel.getByText("Sent to the network")).toBeVisible();
    const outs = outputs(broadcasts[0]!);
    expect(outs).toHaveLength(1);
    expect(outs[0]!.address).toBe(PAY);
    const tx = Transaction.fromHex(broadcasts[0]!);
    expect(tx.ins).toHaveLength(6);
  });

  test("refuses a wallet that doesn't own the address", async ({ page }) => {
    await installMockWallet(page);
    await page.goto("/address/bc1q80z72mugw2g52utqgd5y9audpae4ghp8atmthm");
    const panel = page.locator(".fix-panel");
    await panel.locator(".fix-merge").getByRole("button", { name: "Review the merge" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Leather/ })
      .click({ timeout: 15_000 });
    await expect(panel.getByRole("alert")).toContainText("Connect the wallet that owns");
  });

  test("offers no fixes when the Ordinals index didn't answer", async ({ page }) => {
    await page.goto("/address/1MVP92Tsqt6ceXzwPAT5vaiQgQToxCwH93");
    await expect(page.getByText("Fixes need the Ordinals index")).toBeVisible();
  });
});
