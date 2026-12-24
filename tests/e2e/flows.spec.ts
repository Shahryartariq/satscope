import { expect, test } from "@playwright/test";
import { stubOrdinals } from "./ordinals";
import { approveConnect, connectAsked, installMockWallet, PAY, reviewMerge } from "./wallet";

const VECTOR = {
  a: "bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l",
  m: "Hello World",
  s: "AkcwRAIgZRfIY3p7/DoVTty6YZbWS71bc5Vct9p9Fia83eRmw2QCICK/ENGfwLtptFluMGs2KsqoNSk89pO7F29zJLUx9a/sASECx/EgAxlkQpQ9hYjgGu6EBCPMVPwVIVJqO4XCsMvViHI=",
};

/** The same build with room for two checkups per visitor (see playwright.config.ts). */
const STRICT = "http://localhost:3212";

test.describe("closing the wallet list while the wallet is asking", () => {
  test("a late approval changes nothing on a report", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await installMockWallet(page, { holdConnect: true });
    await page.goto(`/address/${PAY}`);
    const review = page.locator(".fix-merge").getByRole("button", { name: "Review the merge" });
    await review.click();
    const dialog = page.getByRole("dialog");
    const leather = dialog.getByRole("button", { name: /Leather/ });
    await leather.click({ timeout: 15_000 });
    await connectAsked(page);
    await expect(leather).toContainText("Check your wallet");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();

    await approveConnect(page);
    await page.waitForTimeout(500);
    expect(errors).toEqual([]);
    await expect(review).toBeVisible();

    // The list works again: this time the wallet answers straight away.
    await review.click();
    await expect(leather).toBeEnabled();
    await leather.click();
    await expect(page.locator(".fix-panel").getByRole("checkbox")).toBeVisible();
  });

  test("a late approval doesn't move you off the home page", async ({ page }) => {
    await installMockWallet(page, { holdConnect: true });
    await page.goto("/");
    await page.getByRole("button", { name: /Connect wallet/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /Leather/ }).click({ timeout: 15_000 });
    await connectAsked(page);
    await dialog.getByRole("button", { name: "Close" }).click();
    await approveConnect(page);
    await page.waitForTimeout(1000);
    expect(new URL(page.url()).pathname).toBe("/");
    await expect(page.getByRole("button", { name: "Check wallet" })).toBeEnabled();
  });
});

test("connecting on the home page opens the report for both addresses", async ({ page }) => {
  await installMockWallet(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Connect wallet/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Leather/ })
    .click({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/wallet\?o=bc1p.*&p=bc1q/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Wallet checkup");
});

test("the fix list says which assets aren't checked", async ({ page }) => {
  await stubOrdinals(page);
  await page.goto(`/address/${PAY}`);
  await expect(page.locator(".fix-panel")).toContainText("such as Alkanes or Atomicals");
});

test.describe("sending a fix", () => {
  test("changing the fee speed asks you to check the coins again", async ({ page }) => {
    await installMockWallet(page);
    const panel = await reviewMerge(page);
    await panel.getByRole("checkbox").check();
    await panel.getByText("Next block").click();
    await expect(panel.getByRole("checkbox")).not.toBeChecked();
    await expect(panel.getByRole("button", { name: "Sign in your wallet" })).toBeDisabled();
  });

  test("turning the request down in the wallet goes back to the review", async ({ page }) => {
    const { broadcasts } = await installMockWallet(page, { rejectSigning: true });
    const panel = await reviewMerge(page);
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: "Sign in your wallet" }).click();
    await expect(panel.getByRole("alert")).toContainText("cancelled in your wallet");
    await expect(panel.getByRole("button", { name: "Sign in your wallet" })).toBeEnabled();
    expect(broadcasts).toHaveLength(0);
  });

  test("says it is sending while the network answers", async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await installMockWallet(page, {
      mempool: async (route, txid) => {
        await held;
        await route.fulfill({ status: 200, contentType: "text/plain", body: txid });
      },
    });
    const panel = await reviewMerge(page);
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: "Sign in your wallet" }).click();
    await expect(panel.getByText("Nothing has been sent yet")).toBeVisible();
    await panel.getByRole("button", { name: "Send to the network" }).click();
    await expect(panel.getByRole("button", { name: "Sending…" })).toBeDisabled();
    await expect(panel.getByText("Nothing has been sent yet")).toBeHidden();
    release();
    await expect(panel.getByText("Sent to the network")).toBeVisible();
  });

  test("a lost reply still counts as sent when the backup already knows the transaction", async ({ page }) => {
    await installMockWallet(page, {
      mempool: (route) => route.abort(),
      backup: (route) =>
        route.fulfill({
          status: 400,
          contentType: "text/plain",
          body: 'sendrawtransaction RPC error: {"code":-27,"message":"Transaction already in block chain"}',
        }),
    });
    const panel = await reviewMerge(page);
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: "Sign in your wallet" }).click();
    await panel.getByRole("button", { name: "Send to the network" }).click();
    await expect(panel.getByText("Sent to the network")).toBeVisible();
  });

  test("no answer at all links to the transaction and lets you send again", async ({ page }) => {
    await installMockWallet(page, { mempool: (route) => route.abort() });
    const panel = await reviewMerge(page);
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: "Sign in your wallet" }).click();
    await panel.getByRole("button", { name: "Send to the network" }).click();
    await expect(panel.getByRole("alert")).toContainText("may have gone through");
    await expect(panel.getByRole("link", { name: "Look it up" })).toHaveAttribute(
      "href",
      /^https:\/\/mempool\.space\/tx\/[0-9a-f]{64}$/,
    );
    await expect(panel.getByRole("button", { name: "Send to the network" })).toBeEnabled();
  });

  test("a real rejection is shown as one", async ({ page }) => {
    await installMockWallet(page, {
      mempool: (route) => route.fulfill({ status: 400, contentType: "text/plain", body: "min relay fee not met" }),
    });
    const panel = await reviewMerge(page);
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: "Sign in your wallet" }).click();
    await panel.getByRole("button", { name: "Send to the network" }).click();
    await expect(panel.getByRole("alert")).toContainText("rejected the transaction: min relay fee not met");
    await expect(panel.getByRole("link", { name: "Look it up" })).toHaveCount(0);
  });
});

test.describe("verify form", () => {
  test("keeps what you typed and names the field that is wrong", async ({ page }) => {
    await page.goto("/verify");
    await page.getByLabel("Bitcoin address").fill(VECTOR.a);
    await page.getByLabel("Message, exactly as signed").fill(VECTOR.m);
    await page.getByLabel("Signature").fill("not a signature!");
    await page.getByRole("button", { name: "Verify signature" }).click();
    await expect(page.locator(".form-error")).toContainText("signature");
    const colour = (selector: string) => page.locator(selector).evaluate((el) => getComputedStyle(el).color);
    expect(await colour(".form-error")).not.toBe(await colour(".lede"));
    await expect(page.getByLabel("Bitcoin address")).toHaveValue(VECTOR.a);
    await expect(page.getByLabel("Message, exactly as signed")).toHaveValue(VECTOR.m);
    await expect(page.getByLabel("Signature")).toHaveValue("not a signature!");
  });

  test("accepts a signature copied with line breaks", async ({ page }) => {
    await page.goto("/verify");
    await page.getByLabel("Bitcoin address").fill(VECTOR.a);
    await page.getByLabel("Message, exactly as signed").fill(VECTOR.m);
    await page.getByLabel("Signature").fill(VECTOR.s.replace(/.{64}/g, "$&\n"));
    await page.getByRole("button", { name: "Verify signature" }).click();
    await expect(page.getByText("Signature is valid")).toBeVisible();
  });
});

test.describe("layout and keyboard", () => {
  for (const width of [320, 375]) {
    test(`nothing scrolls sideways at ${width}px`, async ({ page }) => {
      await stubOrdinals(page);
      await page.setViewportSize({ width, height: 740 });
      for (const path of [
        "/",
        "/address/bc1qnope",
        `/address/${PAY}`,
        "/prove",
        "/verify",
        "/learn",
        "/no-such-page",
      ]) {
        await page.goto(path);
        const extra = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(extra, path).toBe(0);
      }
    });
  }

  test("the coin map can be skipped from the keyboard", async ({ page }) => {
    await stubOrdinals(page);
    await page.goto(`/address/${PAY}`);
    const skip = page.getByRole("link", { name: "Skip the coin map" });
    await skip.focus();
    await expect(skip).toBeInViewport();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    // Focus lands after the map, not on its first coin.
    expect(await page.evaluate(() => document.activeElement?.closest(".coin-map") !== null)).toBe(false);
  });
});

test.describe("too many checkups", () => {
  test("asks for a pause, and the form still works for the same address", async ({ browser }, info) => {
    const context = await browser.newContext({
      extraHTTPHeaders: { "x-real-ip": `10.0.0.${info.parallelIndex}-${info.project.name}-${info.retry}` },
    });
    const page = await context.newPage();
    await stubOrdinals(page);
    for (let i = 0; i < 2; i++) await page.goto(`${STRICT}/address/${PAY}`);
    await page.goto(`${STRICT}/address/${PAY}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Slow down a little");
    await page.getByLabel("Bitcoin address").fill(PAY);
    await page.getByRole("button", { name: "Check wallet" }).click();
    // Same address as the page: the button must come back so the person can try again.
    await expect(page.getByRole("button", { name: "Check wallet" })).toBeEnabled();
    await context.close();
  });
});
