# Satscope

Bitcoin wallet checkup: shows plain bitcoin, Ordinals inscriptions and Runes, and warns before an inscription is spent as a fee. Live: https://satscope.vercel.app

## Stack

Next.js 16 (App Router), React 19, TypeScript 7, bitcoinjs-lib, LaserEyes, Vitest, Playwright.

Package manager: npm. Node.js: 24 (see `.nvmrc`).

## Commands

- `npm run dev`: start the dev server
- `npm run build`: production build
- `npm run typecheck`: type-check
- `npm test`: unit tests
- `npm run e2e`: browser tests (Playwright)
- `npm run format`: format with Prettier
- `npm run check`: run all checks

Other scripts are in `package.json`.

## Rules

- Never commit to `main`. Work on a branch and open a pull request.
- Before opening a pull request, run `npm run check`. CI runs on every pull request.
- Write commit messages and pull request titles as one plain sentence that says what changed.
- Never commit secrets or `.env` files. A new environment variable also goes in `.env.example`, with no real value.
- This is Next.js 16. Read the matching guide in `node_modules/next/dist/docs/` before writing Next.js code; do not rely on older Next.js habits.
- Request middleware lives in `src/proxy.ts` (the Next.js 16 name for `middleware.ts`). Do not add a `middleware.ts`.
- This code builds Bitcoin transactions (PSBTs). A bug can lose a user money. Any change to coin selection, fees or transaction building needs a unit test.
- The app never holds keys: signing happens in the user wallet.
- There is no lint script. Code is formatted with Prettier: run `npm run format` before committing.
- When behaviour or setup changes, update `README.md` in the same pull request.
