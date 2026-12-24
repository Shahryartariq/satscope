# Satscope audit, 24 December 2026

A repair and completion pass over the whole repository, done on the branch `hardening/2026-12-24`. Line numbers refer to `main` at `0ab755a`, before any change.

Severity: **critical** loses money or data for most users, **high** can lose money or breaks a main flow in a realistic case, **medium** misleads or blocks some users, **low** is polish.

Satscope has no database, accounts or server-side writes, so there are no migrations and no tables to review.

## Baseline

Measured on Windows 11 with Node 24, before any change.

| Check                                | Result                                                                                                                                 |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Clean install                        | Passed                                                                                                                                 |
| Types                                | Passed                                                                                                                                 |
| Formatting                           | Failed on 88 files, all from Windows line endings (B-1)                                                                                |
| Unit tests                           | 99 passed                                                                                                                              |
| Production build                     | Passed                                                                                                                                 |
| Browser tests                        | 77 passed, 1 failed: a 30-second timeout in the "moves an inscription" test while the PC was busy. It passed when run again on its own |
| Lint                                 | There is no lint script, by project rule. TypeScript strict mode and Prettier cover this                                               |
| Console errors                       | None on 12 pages at three sizes. The 404 page logs its own 404, which is correct                                                       |
| Dependency advisories (runtime only) | 14: 8 high, 2 moderate, 4 low. Most come through LaserEyes                                                                             |

Lighthouse 13, local production build, sample data, mobile throttling, one run each:

| Page               | Performance | Accessibility | Best practices | SEO | LCP   | Blocking time | CLS | Size    |
| ------------------ | ----------- | ------------- | -------------- | --- | ----- | ------------- | --- | ------- |
| `/`                | 60          | 100           | 100            | 100 | 3.4 s | 1,710 ms      | 0   | 251 KiB |
| Wallet report      | 85          | 100           | 100            | 66  | 1.3 s | 540 ms        | 0   | 270 KiB |
| `/prove`           | 88          | 100           | 100            | 100 | 1.0 s | 430 ms        | 0   | 228 KiB |
| `/verify`          | 88          | 100           | 100            | 100 | 0.8 s | 490 ms        | 0   | 244 KiB |
| `/learn/…` (guide) | 95          | 100           | 100            | 100 | 0.8 s | 270 ms        | 0   | 224 KiB |

`/` was the first page measured, on a cold server, so its numbers are not a fair picture. The report's SEO score is 66 because reports are kept out of search on purpose.

## Findings

### Build and tooling

| ID  | Severity | Where                     | What is wrong                                                                                                                                                                                  | Fix                                                              | Status                                                                     |
| --- | -------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| B-1 | medium   | repository root           | There is no `.gitattributes`. Git for Windows checks files out with CRLF, so `npm run format:check` fails on every file and the gate can't pass on Windows.                                    | Add `.gitattributes` that keeps LF everywhere.                   | Fixed                                                                      |
| B-2 | medium   | `playwright.config.ts:23` | The test server inherits `.env`. With a real `GA_MEASUREMENT_ID` there, browser tests can send page views to the live Analytics property, and `UNISAT_API_KEY` and `SITE_URL` leak in as well. | Blank those variables for the test server.                       | Fixed                                                                      |
| B-3 | low      | `.gitignore:9`            | Only `.env` and `.env*.local` are ignored. `.env.production` could be committed by accident.                                                                                                   | Ignore every `.env*` file except `.env.example`.                 | Fixed                                                                      |
| B-4 | medium   | `package-lock.json`       | Known advisories in `axios` and `cross-spawn` have fixes that don't break anything.                                                                                                            | Take the non-breaking updates. The rest need a LaserEyes change. | Fixed. 11 advisories remain, all inside the LaserEyes wallet library (R-8) |

### Money safety

| ID  | Severity | Where                                          | What is wrong                                                                                                                                                                                                                                                                            | Fix                                                                                                                                  | Status |
| --- | -------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| M-1 | high     | `src/lib/unisat.ts:151`, `:159`                | UniSat lists a coin as holding an inscription, but if Satscope can't read the inscription id (or the Rune entry has no details) the coin drops out of the results and is treated as plain bitcoin. A merge or a move could then spend it as a fee.                                       | Any listed coin that can't be read marks the address as not fully checked, which turns fixes off.                                    | Fixed  |
| M-2 | high     | `src/lib/unisat.ts:101`, `:114`, `:123`        | If an answer comes back without a `total`, it is treated as zero, so a cut-off list counts as complete.                                                                                                                                                                                  | Without a total, a list only counts as complete when the page came back less than full.                                              | Fixed  |
| M-3 | high     | `src/lib/unisat.ts:197`, `ReportView.tsx:225`  | Fixes wait for two confirmations because the index can lag a block. The index answer is cached for 10 minutes though, so a coin seen while unconfirmed can reach two confirmations while the old answer, which knows nothing about it, is still in use.                                  | Remember which coins were settled when the answer was fetched, and fetch again when a coin settles.                                  | Fixed  |
| M-4 | medium   | `src/lib/cache.ts:30`                          | Two checkups of one address at the same moment share one lookup. The second gets the first one's answer even if it doesn't cover a coin that only the second knows about.                                                                                                                | Check the shared answer the same way as a cached one, and load again if it doesn't fit.                                              | Fixed  |
| M-5 | high     | `src/lib/checkup.ts:27`                        | When no fee source answers, 1 sat/vB is assumed and shown as today's fees. A fix built with it can get stuck for days on a busy day.                                                                                                                                                     | Say that fees are unknown, leave out figures that depend on them, and switch fixes off until they are back.                          | Fixed  |
| M-6 | medium   | `src/lib/esplora.ts:77`, `:88`, `:125`, `:497` | Fee, block height and price answers aren't checked. A reply with missing fields is cached as `undefined` or `NaN` instead of trying the backup. A failed price lookup is cached for five minutes.                                                                                        | Check the numbers, use the backup when they are wrong, and never cache a failure.                                                    | Fixed  |
| M-7 | high     | `src/lib/psbt.ts:162`                          | If mempool.space accepts a transaction but the reply is lost, the backup answers "already in mempool" and Satscope says the network rejected it. The person may build a second fix. There is also no time limit, so a silent server leaves "Sending…" on screen forever.                 | Treat "already known" as sent, add a time limit, and say clearly when the result is unknown, with a link to look the transaction up. | Fixed  |
| M-8 | medium   | `src/lib/fix.ts:174`                           | A move is refused as "not enough bitcoin" when the leftover is above dust but too small to pay for its own change output, although the fee is covered. The amount it asks for also leaves out the cost of spending the coin that would be added, so following the advice can fail again. | When no other coin can help, let that small leftover go to the fee. Include the extra input in the amount.                           | Fixed  |
| M-9 | medium   | `src/lib/analyze.ts:40`                        | A coin of a typical inscription size that is still unconfirmed is shown as "Spendable bitcoin", although the index may not have seen it yet.                                                                                                                                             | Mark it "check first" until it confirms.                                                                                             | Fixed  |

### Broken or incomplete flows

| ID   | Severity | Where                                       | What is wrong                                                                                                                                                                                                                                       | Fix                                                                                                  | Status |
| ---- | -------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| F-1  | high     | `src/components/wallet/WalletDialog.tsx:34` | Close the wallet list while the wallet is asking, then approve: Satscope still connects. On a report this crashes the fix panel, on the home page it jumps to a report. While the prompt is open, the list also stays disabled when opened again.   | Closing the list cancels the attempt. A late approval is ignored and disconnected.                   | Fixed  |
| F-2  | medium   | `src/lib/checkup.ts:97`, `CheckForm.tsx:34` | A wallet with a single `bc1q` or `3…` address connects as an "Ordinals address", so inscriptions in it are never flagged as at risk.                                                                                                                | One address on its own gets the role "single".                                                       | Fixed  |
| F-3  | medium   | `src/components/CheckForm.tsx:24`           | Checking the address of the page you are already on leaves the button on "Checking…" for good.                                                                                                                                                      | Tie the button to the real navigation.                                                               | Fixed  |
| F-4  | medium   | `src/components/report/FixPanel.tsx:359`    | "Nothing has been sent yet" stays on screen while the transaction is being sent.                                                                                                                                                                    | Say it is being sent.                                                                                | Fixed  |
| F-5  | medium   | `src/components/report/FixPanel.tsx:472`    | The "I've checked every new coin" tick survives a change of fee speed, which changes the amounts. While the wallet is signing, the screen shows a freshly computed plan instead of the one being signed.                                            | Clear the tick when the speed changes, and show the plan that is being signed.                       | Fixed  |
| F-6  | medium   | `src/lib/fix.ts:145`, `:199`                | A move takes 20 coins at most and a merge 200, and coins too small for a Taproot output are skipped. None of this is mentioned, so an inscription can stay behind unnoticed.                                                                        | Say how many coins are left out and why.                                                             | Fixed  |
| F-7  | medium   | `src/components/report/ReportView.tsx:344`  | On wallets with over 500 coins the table keeps the largest ones. Inscriptions sit on the smallest, so they are missing, and links to them from the map, the gallery and the findings do nothing. "The other N are in the table below" can be false. | Put coins with inscriptions and Runes first when the table is cut, and link only to rows that exist. | Fixed  |
| F-8  | medium   | `src/app/verify/page.tsx:156`               | One mistake in the verify form clears all three fields, and the message doesn't say which field is wrong. A signature copied with line breaks is refused.                                                                                           | Keep what was typed, name the field, and ignore spaces and line breaks in a signature.               | Fixed  |
| F-9  | medium   | `src/lib/proof.ts:55`                       | A proof link can be made that is too long to open: links are cut off at 4,000 characters, but a long message in a non-Latin script makes a longer one.                                                                                              | Raise the limit to the longest link Satscope itself can make.                                        | Fixed  |
| F-10 | medium   | `src/lib/proof.ts:26`                       | Extra lines in a proof message are only visible in the folded details, so a proof can carry hidden text under the "Ownership proof" heading.                                                                                                        | Only the exact Satscope format counts as a proof. Anything else is shown in full.                    | Fixed  |
| F-11 | low      | `src/app/verify/page.tsx:193`               | A proof dated in the future says "today".                                                                                                                                                                                                           | Say the date is in the future.                                                                       | Fixed  |
| F-12 | low      | `src/lib/analyze.ts:281`                    | "15 coins could be merged" can list more than those 15 coins.                                                                                                                                                                                       | List only the coins that were counted.                                                               | Fixed  |
| F-13 | low      | `src/lib/proof.ts:19`                       | Cutting a long note can split an emoji in half.                                                                                                                                                                                                     | Cut at a whole character.                                                                            | Fixed  |
| F-14 | low      | `src/components/ProveFlow.tsx:64`           | "Use another wallet" works while the first wallet is signing, which can leave a proof link with no wallet.                                                                                                                                          | Switch it off while signing.                                                                         | Fixed  |
| F-15 | low      | `src/components/CopyButton.tsx:20`          | When the browser blocks copying, the button does nothing.                                                                                                                                                                                           | Say that it couldn't copy.                                                                           | Fixed  |

### Interface and accessibility

| ID  | Severity | Where                                             | What is wrong                                                                                                                                                  | Fix                                        | Status |
| --- | -------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------ |
| U-1 | high     | `src/app/globals.css:228`, `:540`                 | The home page and every error page scroll sideways on phones narrower than 396 px (most iPhones), because "Connect wallet to check both addresses" can't wrap. | Let the button wrap and the column shrink. | Fixed  |
| U-2 | medium   | `src/components/CoinMap.tsx:73`                   | Keyboard users have to tab through up to 400 coins to get past the map.                                                                                        | Add a "Skip the coin map" link.            | Fixed  |
| U-3 | low      | `src/components/report/InscriptionGallery.tsx:54` | Inscription images have no width and height.                                                                                                                   | Add them.                                  | Fixed  |
| U-4 | low      | `src/app/globals.css:1419`                        | Error messages on the verify and error pages are grey, because the page's text colour wins over the error colour.                                              | Give them the error colour.                | Fixed  |

### Performance and data sources

| ID  | Severity | Where                   | What is wrong                                                                                                                                                                                                                 | Fix                                                                            | Status |
| --- | -------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------ |
| P-1 | medium   | `src/lib/checkup.ts:54` | Address totals and coins are fetched one after the other, which adds a full round trip to every report.                                                                                                                       | Fetch them together.                                                           | Fixed  |
| P-2 | high     | `src/lib/unisat.ts:183` | UniSat's free plan allows 5 calls a second (per its documentation). A wallet with four or more kinds of Runes sends more than that at once. One refusal switches the whole Ordinals check off for that wallet. Not seen live. | Send at most 5 calls a second, and try once more when UniSat says "slow down". | Fixed  |
| P-3 | medium   | `src/lib/checkup.ts:82` | Failures of the data sources are swallowed without a log line, so nobody can tell why the Ordinals check was off.                                                                                                             | Log the source and the reason, never the address.                              | Fixed  |

### Documentation and SEO

| ID  | Severity | Where                       | What is wrong                                                                                                     | Fix                                    | Status |
| --- | -------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------ |
| D-1 | low      | `README.md`, `.env.example` | `ESPLORA_URL` is described as the source of coins, fees and price. Fees and price always come from mempool.space. | Correct the text.                      | Fixed  |
| D-2 | low      | `src/app/`                  | There is no Apple touch icon, so a saved home-screen shortcut gets a screenshot.                                  | Add one in the same style as the icon. | Fixed  |

Titles, descriptions, canonicals, sitemap, robots, social images and structured data were checked and are in order.

## Missing features

### Necessary

| ID  | Feature                                                                 | Status |
| --- | ----------------------------------------------------------------------- | ------ |
| N-1 | A clear "fees unavailable" state (M-5)                                  | Added  |
| N-2 | A way to look up a transaction when the network's answer was lost (M-7) | Added  |
| N-3 | Telling people which coins a fix leaves out (F-6)                       | Added  |
| N-4 | Log lines when a data source fails (P-3)                                | Added  |

### Recommended

| ID  | Feature                                                            | Size   | Status         |
| --- | ------------------------------------------------------------------ | ------ | -------------- |
| R-1 | Skip link for the coin map (U-2)                                   | small  | Added          |
| R-2 | Apple touch icon (D-2)                                             | small  | Added          |
| R-3 | Compare UniSat's index height with the chain before offering a fix | medium | Proposal below |
| R-4 | Split extra bitcoin off an inscription                             | large  | Proposal below |
| R-5 | Fixes for legacy (1…) addresses                                    | large  | Proposal below |
| R-6 | Alkanes, Atomicals and rare sats                                   | large  | Proposal below |
| R-7 | Read more Runes per address                                        | small  | Proposal below |
| R-9 | Say next to the fixes that other assets aren't checked             | small  | Added          |
| R-8 | Leaner wallet connector                                            | large  | Proposal below |

## Result

Measured on the same PC after a clean install, on 25 December 2026.

| Check                                                             | Before             | After                                    |
| ----------------------------------------------------------------- | ------------------ | ---------------------------------------- |
| Formatting on Windows                                             | Failed on 88 files | Passed                                   |
| Unit tests                                                        | 99                 | 166                                      |
| Browser tests                                                     | 77 of 78           | 110 of 110                               |
| Dependency advisories (runtime only)                              | 14                 | 11 (7 high, 4 low), all inside LaserEyes |
| Report time with 200 ms per outside call (simulated, median of 5) | 650 ms             | 435 ms                                   |
| Home page: performance, LCP, size (Lighthouse, median of 3)       | 80, 1.6 s, 250 KiB | 80, 1.6 s, 251 KiB                       |

The PC was busy during the Lighthouse runs, so small differences there mean nothing. Three of the six runs of the wallet report failed, so there is no fair before and after for that page. Its size went from 270 to 271 KiB.

Not checked: the live UniSat API (previews have no key), and real wallets other than the mock Leather wallet in the browser tests.

## Proposals

Too large or too uncertain for this pass. Effort is working time for one developer who knows the code.

### R-3 Compare the index height with the chain before offering a fix (about half a day)

Satscope waits for two confirmations because the UniSat index can lag a block. If the index ever lags further, a coin it hasn't seen would still look plain. UniSat's Runes status call returns the block it is working on (`bestHeight`). Fixes could stay off when that is more than one block behind the chain. It costs one cached call a minute at most. It needs a test with the real key first, because the documentation doesn't say how the figure behaves during a stall. **Recommended as the next change.**

### R-4 Split extra bitcoin off an inscription (3 to 5 days)

The report already finds inscriptions that sit on large coins. A fix would need the exact position of each inscription inside its coin (UniSat has it, Satscope doesn't read it), one output per inscription at the right offset, and a careful review screen. Mistakes here lose inscriptions, so it needs its own plan and many tests.

### R-5 Fixes for legacy (1…) addresses (2 to 3 days)

Spending from a legacy address needs the full previous transaction for every coin, so the browser would have to fetch and check each one. Wallet support through LaserEyes also has to be tried wallet by wallet.

### R-6 Alkanes, Atomicals and rare sats (1 to 2 weeks)

Satscope only knows inscriptions and Runes. Coins holding other assets count as plain bitcoin. Each kind needs its own data source and rules. Until then, one sentence next to the fixes says which assets are checked (R-9).

### R-7 Read more Runes per address (about 2 hours)

Fixes switch off above 100 coins of one Rune. UniSat's documentation allows 500 per call, so raising the limit costs no extra calls. It needs one check with the real key.

### R-8 Leaner wallet connector (1 to 2 weeks)

LaserEyes brings a 2 MB chunk (loaded only when the wallet list opens) and the 11 remaining dependency advisories. npm offers a downgrade to 0.0.28, which would lose wallets. The choices are to wait for a LaserEyes release, or to talk to the four main wallets directly.
