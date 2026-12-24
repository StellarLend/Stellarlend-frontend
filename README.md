# StellarLend Frontend

[![CI](https://github.com/StellarLend/Stellarlend-frontend/actions/workflows/ci.yml/badge.svg)](https://github.com/StellarLend/Stellarlend-frontend/actions/workflows/ci.yml)
![Network](https://img.shields.io/badge/network-Stellar%20testnet-5eead4)

**Live demo: [https://stellarlend-frontend-tau.vercel.app](https://stellarlend-frontend-tau.vercel.app)**

StellarLend is an over-collateralised lending market on Stellar (Soroban). This repo is the web UI: a landing page, a markets dashboard with supply / borrow / withdraw / repay flows, a flash-loan activity page, Freighter wallet connect, and docs.

## Features
- Landing page with protocol stats
- `/markets`: asset table, health factor, borrowing limit, trade panel
- `/flash-loans`: recent on-chain flash-loan and repayment events, fee observations, utilization limit, and pause state
- `/amm`: add/remove AMM liquidity with exact integer previews and Freighter signing
- `/multisig`: multisig governance explorer with signer-gated proposal creation (decoded `ScVal` preview), approval, execution, and cancellation
- `/liquidate`: liquidation interface for undercollateralised positions
- `/governance`: on-chain governance proposals and voting
- Freighter wallet connect with graceful no-wallet demo mode; testnet XLM balance via Horizon
- `/docs`: user docs, risk parameters, deployed contract list, env vars

## Architecture
Next.js 16 (`^16.4.2`, App Router, React 19, Tailwind 4) with `next-intl` locale routing. English is the default and uses unprefixed URLs; Spanish routes use the `/es` prefix. Wallet signing uses `@stellar/freighter-api`, balances come from Horizon, and contract IDs are configured with `NEXT_PUBLIC_*` environment variables. With a wallet on testnet and `NEXT_PUBLIC_LENDING_CONTRACT_ID` set, the XLM market reads positions and submits deposit / borrow / withdraw / repay transactions to the deployed lending contract. Without a wallet (or before the contract is configured) the app falls back to a clearly labelled browser-local demo ledger. Contracts live in [StellarLend/stellarlend-contracts](https://github.com/StellarLend/stellarlend-contracts).

Routes are served under `/` (English, default, no prefix) and `/es` (Spanish).

```
app/
  [locale]/               # served as / (en) and /es (es)
    admin/emergency/        → /admin/emergency
    amm/                    → /amm
    bridge/                 → /bridge
    docs/                   → /docs
    flash-loans/            → /flash-loans
    governance/             → /governance
    history/                → /history
    liquidate/              → /liquidate
    markets/                → /markets
    multisig/               → /multisig
    multisig/[id]/          → /multisig/[id]
    vesting/                → /vesting
    page.tsx                → /  (landing)
    layout.tsx
    error.tsx
  api/v1/
    client-errors/route.ts           POST /api/v1/client-errors
    health/route.ts                  GET  /api/v1/health
    markets/route.ts                 GET  /api/v1/markets
    openapi.json/route.ts            GET  /api/v1/openapi.json
    positions/[address]/route.ts     GET  /api/v1/positions/[address]
    protocol/route.ts                GET  /api/v1/protocol
  layout.tsx
  globals.css
  manifest.ts
  robots.ts
  sitemap.ts
components/                  wallet provider, markets app
lib/                         config (env), market data
i18n/                        next-intl routing and request config
messages/                    en and es translations
```

## Public API
Read-only, rate-limited JSON endpoints backed by in-memory single-flight TTL caches:

- `POST /api/v1/client-errors` — receives a client-side error report from the browser. Body must be valid JSON (max **8 KB**; `413` if exceeded) and same-origin (`403` otherwise). Rate-limited (120 req/burst, 2/s per IP). Fields: `name` (required), `message`, `stack`, `context` (object, max 20 keys), `timestamp`. Stellar addresses and secrets are redacted server-side before the report is logged. Returns `{ received: true }` on success.
- `GET /api/v1/health` — liveness and readiness (`{ status, version, checks: { config, rpc } }`). Shallow mode never performs network I/O and returns `200` with `Cache-Control: no-store`; `?deep=1` additionally probes Soroban RPC `getLatestLedger` with a ~2s timeout, returning `200` with `checks.rpc.latestLedger` or `503` with `checks.rpc.ok: false` and the error class. Deep mode is rate-limited; shallow mode is not. `version` reports the `package.json` version, overridden by `VERCEL_GIT_COMMIT_SHA` when present.
- `GET /api/v1/protocol` — protocol-wide supply, borrow, utilization, and ledger
- `GET /api/v1/positions/[address]` — per-address collateral, debt, and health factor
- `GET /api/v1/markets` — per-market supply/borrow APY, utilization, supply/borrow caps, oracle price, LTV, liquidation threshold, and active status (`bigint` fields are encoded as decimal strings):

Responses include weak `ETag` validators supporting conditional GETs (`If-None-Match`, returning `304 Not Modified`) and `x-request-id` headers for tracing. Rate-limited routes return `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` (seconds until the bucket is full again) on every response, including `304`, `4xx`, and `5xx`; `429` responses also include `Retry-After`. If CORS is enabled in the future, add these `X-RateLimit-*` headers to `Access-Control-Expose-Headers` so browsers can read them.

The machine-readable OpenAPI 3.1 specification is served at [`GET /api/v1/openapi.json`](/api/v1/openapi.json) and checked in as [`lib/api/openapi.snapshot.json`](./lib/api/openapi.snapshot.json).

```json
{
  "markets": [
    {
      "symbol": "XLM",
      "name": "Stellar Lumens",
      "supplyApy": 3.4,
      "borrowApy": 6.1,
      "utilizationBps": "4440",
      "supplyCap": "0",
      "borrowCap": "0",
      "oraclePrice": "1200000",
      "ltvBps": 7000,
      "liqThresholdBps": 8000,
      "active": true
    }
  ],
  "fetchedAt": "2026-10-19T12:00:00.000Z"
}
```

## Setup
```bash
# Requires Node.js 24 (see .nvmrc). Use `nvm use` to pick it up automatically.
npm install
cp .env.example .env.local
npm run dev     # http://localhost:3000
npm run build
```

## Scripts
| Command | Description |
|---|---|
| `npm run dev` | Start the Next.js development server. |
| `npm run build` | Create the production build. |
| `npm run analyze` | Build with webpack and write bundle reports to `.next/analyze/` (on Windows, see [Bundle Analysis](./CONTRIBUTING.md#bundle-analysis-npm-run-analyze)). |
| `npm run start` | Start the production server. |
| `npm run lint` | Run ESLint across the project. |
| `npm run type-check` | Run TypeScript without emitting files. |
| `npm run check-lockfile` | Verify the lockfile matches the package manifest. |
| `npm test` | Run lockfile, unit, Node, and lending-error checks. |
| `npm run test:coverage` | Run tests with coverage and lending-error checks. |
| `npm run test:e2e` | Run the Playwright end-to-end tests. |
| `npm run test:integration` | Run the Vitest integration tests. |
| `npm run check-lending-errors` | Check lending-contract error definitions against the frontend. |

## TypeScript and ESLint compatibility

The project installs TypeScript `^6.0.3` (currently resolved to `6.0.3` in
`package-lock.json`). This single TypeScript 6 installation provides both the
`tsc` CLI used by `npm run type-check` and the compiler API used by
`eslint-config-next` / `typescript-eslint`.

We are not using TypeScript 7 yet because it does not provide the classic
JavaScript compiler API that `eslint-config-next` / `typescript-eslint` still
use. Revisit the version when those tools support TypeScript 7.

After changing the TypeScript dependency, regenerate the npm lockfile with
`npm install` and verify `npm run check-lockfile`, `npm run lint`, and
`npm run type-check`.

Reference: https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-60

## Environment variables
| Name | Purpose |
|---|---|
| `NEXT_PUBLIC_STELLAR_NETWORK` | `testnet` |
| `NEXT_PUBLIC_HORIZON_URL` | Horizon endpoint |
| `NEXT_PUBLIC_SOROBAN_RPC_URL` | Soroban RPC endpoint |
| `NEXT_PUBLIC_LENDING_CONTRACT_ID` | Deployed lending contract (testnet) |
| `NEXT_PUBLIC_ORACLE_CONTRACT_ID` | Oracle Soroban contract |
| `NEXT_PUBLIC_TOKEN_CONTRACT_ID` | Token Soroban contract |
| `NEXT_PUBLIC_BRIDGE_CONTRACT_ID` | Optional bridge Soroban contract |
| `NEXT_PUBLIC_MULTISIG_CONTRACT_ID` | Optional multisig Soroban contract |
| `NEXT_PUBLIC_VESTING_CONTRACT_ID` | Optional vesting Soroban contract |
| `NEXT_PUBLIC_AMM_CONTRACT_ID` | Deployed AMM pool contract |
| `NEXT_PUBLIC_AMM_TOKEN_A_CONTRACT_ID` | Token A Soroban contract used by the pool |
| `NEXT_PUBLIC_AMM_TOKEN_B_CONTRACT_ID` | Token B Soroban contract used by the pool |
| `NEXT_PUBLIC_AMM_TOKEN_A_HORIZON_ASSET` | Optional Token A Horizon asset in `CODE:ISSUER` form |
| `NEXT_PUBLIC_AMM_TOKEN_B_HORIZON_ASSET` | Optional Token B Horizon asset in `CODE:ISSUER` form |
| `NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE` | Optional network passphrase override |
| `NEXT_PUBLIC_SOROBAN_RPC_FALLBACK_URLS` | Optional comma-separated fallback Soroban RPC URLs, tried in order after `NEXT_PUBLIC_SOROBAN_RPC_URL` (see [Fallback RPC endpoints](#fallback-rpc-endpoints)) |
| `NEXT_PUBLIC_XLM_ASSET_ADDRESS` | Optional XLM asset contract address |
| `NEXT_PUBLIC_USDC_ASSET_ADDRESS` | Optional USDC asset contract address |
| `NEXT_PUBLIC_EURC_ASSET_ADDRESS` | Optional EURC asset contract address |
| `NEXT_PUBLIC_BTC_ASSET_ADDRESS` | Optional BTC asset contract address |
| `NEXT_PUBLIC_SITE_URL` | Public site URL |
| `NEXT_PUBLIC_CSP_REPORT_URI` | Optional CSP violation reporting endpoint |
| `NEXT_PUBLIC_ERROR_ENDPOINT` | Optional client error reporting endpoint |
| `NEXT_PUBLIC_ERROR_SAMPLE_RATE` | Optional client error reporting sample rate (0 to 1) |
| `NEXT_PUBLIC_ORACLE_MAX_AGE_SECONDS` | Optional testnet maximum oracle price age in seconds |
| `NEXT_PUBLIC_USDC_ISSUER` | Optional USDC testnet asset issuer override |
| `NEXT_PUBLIC_EURC_ISSUER` | Optional EURC testnet asset issuer override |
| `NEXT_PUBLIC_BTC_ISSUER` | Optional BTC testnet asset issuer override |

### Server-only variables
| Name | Purpose |
|---|---|
| `TRUSTED_PROXY_HOPS` | Number of trusted reverse-proxy hops that append to `X-Forwarded-For`, used to identify the real client IP for rate limiting. Default: **1** (single trusted proxy, e.g. Vercel). Set to `0` to ignore `X-Forwarded-For` entirely. Never set `NEXT_PUBLIC_*`. |

### Fallback RPC endpoints

If the public Soroban RPC is down, every contract read would fail. Set `NEXT_PUBLIC_SOROBAN_RPC_FALLBACK_URLS` to a comma-separated list of extra RPC endpoints to fail over to:

```bash
NEXT_PUBLIC_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
NEXT_PUBLIC_SOROBAN_RPC_FALLBACK_URLS=https://rpc-b.example.com,https://rpc-c.example.com
```

- **Order:** the primary (`NEXT_PUBLIC_SOROBAN_RPC_URL`) is tried first, then each fallback in the order listed.
- **When it fails over:** on network errors, timeouts and HTTP 5xx responses. HTTP 4xx responses and simulation/contract errors (`RpcError.isSimulationError`) are real answers and never trigger failover.
- **Sticky for the session:** once an endpoint answers, later requests start with it instead of re-probing a dead primary. If it fails, the remaining endpoints are tried in the configured order.
- **Validation:** every entry must be a valid `https` URL (`http` is accepted for `localhost` in development only). An invalid entry fails config validation with an error naming it. Duplicates, blank entries and trailing slashes are ignored.
- **CSP:** the origin of every fallback is added to `connect-src` automatically, so the browser is allowed to reach it.

## Deployed contracts (testnet)
Lending contract (Stellar testnet): [`CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6`](https://stellar.expert/explorer/testnet/contract/CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6)

Set as `NEXT_PUBLIC_LENDING_CONTRACT_ID` in Vercel. Oracle and token contracts are not deployed.

## Deploy
Deployed on Vercel; set the env vars above in the project settings.

## Contributing
See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, test commands, lockfile/error-snapshot checks, and pull request guidelines.
