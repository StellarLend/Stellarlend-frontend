# Contributing to StellarLend Frontend

Thank you for contributing to StellarLend Frontend. This guide covers local setup, available scripts and test suites, repository guardrails, and pull request expectations.

## Setup

CI runs on **Node.js 24** and installs dependencies with lifecycle scripts disabled:

```bash
npm ci --ignore-scripts
```

For local development:

```bash
cp .env.example .env.local
npm run dev
```

The app runs at `http://localhost:3000`. See [README.md](./README.md#environment-variables) for the full list of `NEXT_PUBLIC_*` environment variables.

## Commands

All commands below match `package.json`:

| Command | Script | When to use |
| --- | --- | --- |
| `npm run dev` | `next dev` | Start the local Next.js development server. |
| `npm run build` | `next build` | Verify the production build compiles cleanly. |
| `npm run analyze` | `ANALYZE=true next build --webpack` | Generate bundle reports in `.next/analyze/` (see [Bundle Analysis](#bundle-analysis-npm-run-analyze)). |
| `npm run start` | `next start` | Serve the production build locally. |
| `npm run lint` | `eslint .` | Run ESLint across the repository. |
| `npm run type-check` | `tsc --noEmit` | Run TypeScript type checking without emitting files. |
| `npm run check-lockfile` | `node scripts/check-lockfile.mjs` | Verify `package-lock.json` registry origins and integrity hashes. |
| `npm run check-bundle-size` | `node scripts/check-bundle-size.mjs` | Compare each route's gzipped first-load JS (from `.next` build manifests) against `bundle-budgets.json` and fail on overruns. |
| `npm run check-lending-errors` | `node scripts/check-lending-errors.mjs` | Verify `lib/errors/lending-errors.ts` matches `lib/errors/lending-errors.snapshot.json`. |
| `npm test` | `node scripts/check-lockfile.mjs && vitest run --config vitest.config.ts && node --test scripts/check-lockfile.test.mjs lib/demo-ledger.test.mjs lib/csp.test.mjs scripts/check-lending-errors.node.mjs && node scripts/check-lending-errors.mjs` | Run the full local verification chain (lockfile check, Vitest unit tests, `node --test` suites, and lending error snapshot check). |
| `npm run test:coverage` | `vitest run --config vitest.config.ts --coverage && node --test lib/demo-ledger.test.mjs lib/csp.test.mjs scripts/check-lending-errors.node.mjs && node scripts/check-lending-errors.mjs` | Run unit tests with V8 coverage reporting plus the `node --test` and lending error checks (used in CI). |
| `npm run test:e2e` | `playwright test` | Run Playwright end-to-end browser tests. |
| `npm run test:integration` | `vitest run --config vitest.integration.config.ts` | Run Soroban contract-client integration tests against a local Stellar Quickstart node. |

See [TypeScript and ESLint compatibility](./README.md#typescript-and-eslint-compatibility) for the installed TypeScript version and why the project has not moved to TypeScript 7.

### Playwright E2E Setup

Before running `npm run test:e2e` for the first time, install the Chromium browser binary:

```bash
npx playwright install chromium
```

On Linux/CI environments that also need OS libraries, run `npx playwright install --with-deps chromium`.

The Playwright config defines two projects:

- **`chromium`**: runs all E2E specs except `onchain-*.spec.ts` against the default production build on port `3000` (or `PORT`).
- **`onchain`**: runs only `onchain-*.spec.ts` against a separate build on port `3001` (or `ONCHAIN_PORT`) with `NEXT_DIST_DIR=.next-onchain` and a test `NEXT_PUBLIC_LENDING_CONTRACT_ID` so the markets UI exercises the on-chain flow with mocked Soroban RPC.

### Contract Integration Tests

`npm run test:integration` requires a local Stellar Quickstart container with Soroban RPC enabled and the lending contract deployed, matching `.github/workflows/integration.yml`:

1. Start the Quickstart container on port `8000`:
   ```bash
   docker run -d --name stellar-quickstart -p 8000:8000 stellar/quickstart:latest --local --enable-soroban-rpc
   ```
2. Wait until `http://localhost:8000/rpc` reports `healthy`.
3. Stage the compiled lending contract WASM at `contracts/stellar_lend_lending.wasm` and run setup:
   ```bash
   npx tsx scripts/integration-setup.ts
   ```
4. Load `.env.integration` and run the suite:
   ```bash
   set -a && source .env.integration && set +a
   npm run test:integration
   ```
5. Stop and remove the container when finished:
   ```bash
   docker rm -f stellar-quickstart
   ```

`scripts/integration-setup.ts` writes the following variables to `.env.integration` (and reuses existing values from the environment when re-run against the same Quickstart instance):

| Variable | Description |
| --- | --- |
| `NEXT_PUBLIC_LENDING_CONTRACT_ID` | Deployed lending contract ID (`C...`). |
| `NEXT_PUBLIC_SOROBAN_RPC_URL` | Local Soroban RPC endpoint (default `http://localhost:8000/rpc`). |
| `NEXT_PUBLIC_HORIZON_URL` | Local Horizon / Friendbot endpoint (default `http://localhost:8000`). |
| `NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE` | Standalone network passphrase for Quickstart. |
| `TEST_ADMIN_PUBLIC_KEY` / `TEST_ADMIN_SECRET` | Admin keypair used to initialize the contract and toggle pause states. |
| `TEST_USER_PUBLIC_KEY` / `TEST_USER_SECRET` | Seeded liquidity/read user keypair. |
| `TEST_WRITE_USER_PUBLIC_KEY` / `TEST_WRITE_USER_SECRET` | Separate keypair used by `integration/lending-writes.test.ts` with an injected keypair signer. |
| `TEST_DEPOSIT_AMOUNT` | Seeded deposit amount in raw base units (default `1000000000`, i.e. 100 XLM). |
| `TEST_BORROW_AMOUNT` | Borrow amount exercised by `integration/lending-writes.test.ts` (default `100000000`, i.e. 10 XLM). |

## Adding or changing UI text

Group messages by feature in `messages/en.json` and `messages/es.json`. Use an existing namespace such as `nav`, `market`, `amm`, or `multisig`, and add the same key path to both catalogs. For example, `nav.markets` is `"Markets"` in English and `"Mercados"` in Spanish. Translate visible text and accessibility labels through the catalog.

In a Client Component, import `useTranslations` from `next-intl`:

```tsx
"use client";

import { useTranslations } from "next-intl";

export function MarketsHeading() {
  const t = useTranslations("nav");
  return <h1>{t("markets")}</h1>;
}
```

In an async Server Component, await `getTranslations` from `next-intl/server`:

```tsx
import { getTranslations } from "next-intl/server";

export async function MarketsHeading() {
  const t = await getTranslations("nav");
  return <h1>{t("markets")}</h1>;
}
```

Keep dynamic values inside the translated message with [ICU placeholders](https://next-intl.dev/docs/usage/translations#interpolation-of-arguments) such as `{count}`. Pass the value by name, as in `t("registeredSigners", { count })` within the `multisig` namespace.

Read the active locale with `useLocale()` from `next-intl` on the client or `await getLocale()` from `next-intl/server` on the server. Pass it explicitly to `formatNumber(value, locale, digits)` from [`lib/markets.ts`](./lib/markets.ts). For calendar dates, use `new Intl.DateTimeFormat(locale).format(date)`. For elapsed time, call `formatRelativeTime(timestampSeconds, locale)` from [`lib/events.ts`](./lib/events.ts), which uses `Intl.RelativeTimeFormat` with the same locale.

[`lib/i18n-structure.test.ts`](./lib/i18n-structure.test.ts) compares the two catalogs' full key paths and scans `app` and `components` for hard-coded JSX text. Run the check from the repository root after installing dependencies:

```bash
npx vitest run --config vitest.config.ts lib/i18n-structure.test.ts
```

Keep `pendingTranslation` for existing legacy files. New or changed UI text must use translation keys, and new code must never extend this list.

## Lockfile Registry Check (`scripts/check-lockfile.mjs`)

`npm run check-lockfile` (also run as part of `npm test` and CI) inspects every package entry in `package-lock.json` that defines a `resolved` URL and enforces two rules:

1. The URL origin must be `https://registry.npmjs.org`.
2. Every resolved package must have a non-empty `integrity` hash.

### Why it can fail

- Your local npm configuration (`.npmrc` or `NPM_CONFIG_REGISTRY`) points to a corporate mirror, private registry, or alternative registry.
- A dependency was added from a git URL, local tarball, or registry without an integrity hash.

### How to fix it

1. Ensure npm is using the official public registry:
   ```bash
   npm config get registry
   ```
2. Re-generate `package-lock.json` against `https://registry.npmjs.org`:
   ```bash
   npm install --registry=https://registry.npmjs.org
   ```
3. Verify the lockfile passes:
   ```bash
   npm run check-lockfile
   ```

## First-Load JS Bundle Budget (`scripts/check-bundle-size.mjs`)

`npm run check-bundle-size` guards client bundle size. It reads the manifests written by `next build` (`.next/app-build-manifest.json` and `.next/build-manifest.json`), collects the JS chunks needed for each route's first load (route chunks plus the shared root/polyfill chunks), sums their gzipped sizes (`zlib.gzipSync`), and compares each route against `bundle-budgets.json`.

Run it after a production build:

```bash
npm run build
npm run check-bundle-size
```

The command prints a table of route, gzipped size, budget, delta, and `PASS`/`OVER` status, then exits `0` when every route is within budget or non-zero when any route exceeds its budget.

`bundle-budgets.json` uses a global default with optional per-route overrides:

```json
{
  "globalDefault": 350000,
  "routes": {
    "/[locale]/markets": 400000
  }
}
```

- All values are **bytes of gzipped first-load JS**.
- Routes use the normalized app-router path (for example `/[locale]/markets`; Next's `/page` suffix is stripped automatically).
- A route without an override uses `globalDefault`.
- The budgets are initial guardrails set above the current measured route sizes; when an intentional change grows a route, re-run `npm run build && npm run check-bundle-size` and raise the budget in `bundle-budgets.json` in the same PR, or reduce the route's first-load JS.

The aggregation logic is covered by `scripts/check-bundle-size.test.mjs` using fixture manifests and chunks in `scripts/fixtures/bundle-size/`:

```bash
node --test scripts/check-bundle-size.test.mjs
```

## Bundle Analysis (`npm run analyze`)

Use the bundle reports to see what ends up in each chunk, for example when checking that a `next/dynamic` import is split out of a route's initial JS.

On macOS/Linux:

```bash
npm run analyze
```

The script uses POSIX environment variable syntax, so on Windows set `ANALYZE` yourself and run the build directly.

PowerShell:

```powershell
$env:ANALYZE = "true"
npx next build --webpack
Remove-Item Env:ANALYZE
```

Command Prompt:

```bat
set "ANALYZE=true"
npx next build --webpack
set "ANALYZE="
```

The build writes these reports to `.next/analyze/`. They do not open automatically, so open them in a browser:

- `client.html`: JavaScript sent to the browser
- `nodejs.html`: Node.js server bundles
- `edge.html`: Edge runtime bundles

`--webpack` is required because `@next/bundle-analyzer` does not generate reports for Turbopack, the default bundler for `next build`. Chunks and sizes can therefore differ from those of `npm run build`.

Do not commit the reports. They are build output, and `.gitignore` already covers `.next/`.

## Lending Error Snapshot Check (`scripts/check-lending-errors.mjs`)

`lib/errors/lending-errors.snapshot.json` records the contract error codes and names from `StellarLend/stellarlend-contracts` (`stellar-lend/contracts/lending/src/lib.rs`) at a pinned `revision`. `npm run check-lending-errors` compares that snapshot against `LENDING_ERRORS` in `lib/errors/lending-errors.ts` and fails if there are:

- Duplicate error codes in either file
- Contract error codes missing from `lib/errors/lending-errors.ts`
- Extra frontend error codes not present in the snapshot
- Name mismatches between the snapshot and `LENDING_ERRORS`

### Updating the snapshot

When lending contract error codes change in `StellarLend/stellarlend-contracts`:

1. Update `revision` and the `errors` array in `lib/errors/lending-errors.snapshot.json` to match `stellar-lend/contracts/lending/src/lib.rs`.
2. Update the corresponding entries (`name`, `message`, and `hint`) in `lib/errors/lending-errors.ts`.
3. Verify the catalogue and check script pass:
   ```bash
   npm run check-lending-errors
   node --test scripts/check-lending-errors.node.mjs
   ```

## Pull Request Expectations

- **Keep PRs focused:** Submit a single focused PR per issue or change.
- **No build output, binaries, `.vscode/`, or workflow changes:** Do not commit build artifacts (`.next/`, `coverage/`, `playwright-report/`, `test-results/`), executable binaries, `.vscode/` files, or changes under `.github/workflows/` or `.github/actions/`.
- **CI and malware guard:** Every PR must pass `.github/workflows/ci.yml` and `.github/workflows/pr-malware-guard.yml`. The malware guard automatically blocks PRs that add or modify `.github/workflows/`, `.github/actions/`, `.vscode/`, executable binaries, or `package.json` install lifecycle scripts, and flags sensitive files (such as lockfiles and `scripts/`) for maintainer security review.
- **Verify locally before opening a PR:** Run `npm run check-lockfile`, `npm run check-lending-errors`, `npm test`, `npm run lint`, `npm run type-check`, and `npm run build` as appropriate for your changes.

