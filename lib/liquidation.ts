import {
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  type xdr,
} from "@stellar/stellar-sdk";
import { config, isValidContractAddress } from "@/lib/config";
import { ContractNotConfiguredError } from "@/lib/api/errors";
import { decodeContractError } from "@/lib/errors/decode";
import { getRpcServer, pollTransactionStatus } from "@/lib/rpc-tx";
import { simulateRead } from "@/lib/soroban-read";
import {
  getLendingEvents,
  type GetLendingEventsOptions,
} from "@/lib/events";

const HEALTH_FACTOR_SCALE = 10000n;
const BPS_SCALE = 10000n;
const LIQUIDATION_PARAMS_CACHE_TTL_MS = 30_000;

export interface LiquidationParams {
  liquidationThresholdBps: bigint;
  closeFactorBps: bigint;
  liquidationIncentiveBps: bigint;
  gracePeriodSeconds: number;
}

export interface BorrowerPosition {
  collateralAmount: bigint;
  debtAmount: bigint;
  healthFactor: bigint;
  lastUpdateTimestamp: number;
}

export interface LiquidationPreview {
  actualRepay: bigint;
  seizedEstimate: bigint;
}

export interface LiquidationPreviewInput {
  debt: bigint;
  collateral: bigint;
  closeFactorBps: bigint;
  incentiveBps: bigint;
  amount: bigint;
}

/**
 * ScVals returned by the lending contract's liquidation parameter getters:
 * `get_liquidation_threshold_bps`, `get_close_factor_bps`,
 * `get_liquidation_incentive_bps` and `get_liquidation_grace_period`.
 */
export interface LiquidationParamsScVals {
  liquidationThresholdBps: xdr.ScVal;
  closeFactorBps: xdr.ScVal;
  liquidationIncentiveBps: xdr.ScVal;
  gracePeriodSeconds: xdr.ScVal;
}

interface CachedLiquidationParams {
  value: LiquidationParams;
  expiresAt: number;
}

let liquidationParamsCache: CachedLiquidationParams | null = null;

/**
 * Clears the module-scope liquidation params cache.
 * Intended for tests; the cache otherwise expires after 30 seconds.
 */
export function resetLiquidationParamsCache(): void {
  liquidationParamsCache = null;
}

function requireLendingContractId(): string {
  const contractId = config.lendingId;
  if (!contractId || !isValidContractAddress(contractId)) {
    throw new ContractNotConfiguredError();
  }
  return contractId;
}

async function readContractValue(
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<xdr.ScVal> {
  const { scVal } = await simulateRead({
    contractId,
    method,
    args,
    rpcUrl: config.rpc,
    passphrase: config.networkPassphrase,
  });
  return scVal;
}

function describeNative(value: unknown): string {
  if (typeof value === "bigint") return `${value}n`;
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return `${typeof value} ${JSON.stringify(value)}`;
}

function scValToNativeField(scVal: xdr.ScVal, field: string): unknown {
  try {
    return scValToNative(scVal);
  } catch {
    throw new Error(`Malformed ${field}: unable to decode ScVal`);
  }
}

function toInteger(value: unknown, field: string, context: string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  throw new Error(`Malformed ${context}: ${field} is not an integer (got ${describeNative(value)})`);
}

function toSeconds(value: unknown, field: string, context: string): number {
  const seconds = toInteger(value, field, context);
  if (seconds < 0n || seconds > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`Malformed ${context}: ${field} is outside the safe integer range (got ${seconds}n)`);
  }
  return Number(seconds);
}

function readField(record: Record<string, unknown>, names: string[]): unknown {
  for (const name of names) {
    const value = record[name];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function requireBigIntField(
  record: Record<string, unknown>,
  names: string[],
  field: string,
): bigint {
  const value = readField(record, names);
  if (value === undefined) {
    throw new Error(`Malformed position: missing ${field}`);
  }
  return toInteger(value, field, "position");
}

/**
 * Decodes the four liquidation getters into {@link LiquidationParams}.
 * Every basis-point field is a bigint; only the grace period is a number.
 */
export function decodeLiquidationParams(scVals: LiquidationParamsScVals): LiquidationParams {
  const context = "liquidation params";
  return {
    liquidationThresholdBps: toInteger(
      scValToNativeField(scVals.liquidationThresholdBps, "liquidationThresholdBps"),
      "liquidationThresholdBps",
      context,
    ),
    closeFactorBps: toInteger(
      scValToNativeField(scVals.closeFactorBps, "closeFactorBps"),
      "closeFactorBps",
      context,
    ),
    liquidationIncentiveBps: toInteger(
      scValToNativeField(scVals.liquidationIncentiveBps, "liquidationIncentiveBps"),
      "liquidationIncentiveBps",
      context,
    ),
    gracePeriodSeconds: toSeconds(
      scValToNativeField(scVals.gracePeriodSeconds, "gracePeriodSeconds"),
      "gracePeriodSeconds",
      context,
    ),
  };
}

/**
 * Decodes the lending contract's `PositionSummary` (`collateral`, `debt`,
 * `health_factor`) into a {@link BorrowerPosition}.
 *
 * The contract position has no timestamp of its own, so the optional
 * `get_first_unhealthy_timestamp` ScVal supplies `lastUpdateTimestamp`; when it
 * is absent or `None` the position has no recorded unhealthy timestamp (0).
 */
export function decodeBorrowerPosition(
  positionScVal: xdr.ScVal,
  firstUnhealthyAtScVal?: xdr.ScVal | null,
): BorrowerPosition {
  const raw = scValToNativeField(positionScVal, "position");
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(
      `Malformed position: expected a struct ScVal (got ${describeNative(raw)})`,
    );
  }
  const record = raw as Record<string, unknown>;

  let lastUpdateTimestamp = 0;
  if (firstUnhealthyAtScVal) {
    const nativeTimestamp = scValToNativeField(firstUnhealthyAtScVal, "lastUpdateTimestamp");
    if (nativeTimestamp !== null && nativeTimestamp !== undefined) {
      lastUpdateTimestamp = toSeconds(
        nativeTimestamp,
        "lastUpdateTimestamp",
        "position",
      );
    }
  }

  return {
    collateralAmount: requireBigIntField(
      record,
      ["collateral", "collateral_amount", "collateralAmount"],
      "collateralAmount",
    ),
    debtAmount: requireBigIntField(
      record,
      ["debt", "debt_amount", "debtAmount"],
      "debtAmount",
    ),
    healthFactor: requireBigIntField(
      record,
      ["health_factor", "healthFactor"],
      "health_factor",
    ),
    lastUpdateTimestamp,
  };
}

/**
 * Fetches liquidation parameters from the configured lending contract.
 * Successful reads are cached for about 30 seconds.
 */
export async function getLiquidationParams(): Promise<LiquidationParams> {
  const now = Date.now();
  if (liquidationParamsCache && now < liquidationParamsCache.expiresAt) {
    return liquidationParamsCache.value;
  }

  const contractId = requireLendingContractId();
  const [liquidationThresholdBps, closeFactorBps, liquidationIncentiveBps, gracePeriodSeconds] =
    await Promise.all([
      readContractValue(contractId, "get_liquidation_threshold_bps"),
      readContractValue(contractId, "get_close_factor_bps"),
      readContractValue(contractId, "get_liquidation_incentive_bps"),
      readContractValue(contractId, "get_liquidation_grace_period"),
    ]);

  const params = decodeLiquidationParams({
    liquidationThresholdBps,
    closeFactorBps,
    liquidationIncentiveBps,
    gracePeriodSeconds,
  });

  liquidationParamsCache = {
    value: params,
    expiresAt: now + LIQUIDATION_PARAMS_CACHE_TTL_MS,
  };
  return params;
}

/**
 * Fetches a borrower's position from the configured lending contract.
 * The contract's grace clock (`get_first_unhealthy_timestamp`) is read
 * alongside the position; if that read is unavailable it falls back to 0.
 */
export async function getBorrowerPosition(borrower: string): Promise<BorrowerPosition> {
  const contractId = requireLendingContractId();
  const borrowerScVal = new Address(borrower).toScVal();

  const [positionScVal, firstUnhealthyAtScVal] = await Promise.all([
    readContractValue(contractId, "get_position", [borrowerScVal]),
    readContractValue(contractId, "get_first_unhealthy_timestamp", [borrowerScVal]).catch(
      () => null,
    ),
  ]);

  return decodeBorrowerPosition(positionScVal, firstUnhealthyAtScVal);
}

/**
 * Computes the actual repay amount and seized collateral estimate for a liquidation.
 * Mirrors the contract's integer math (floor division, bps denominators).
 */
export function previewLiquidation(input: LiquidationPreviewInput): LiquidationPreview {
  const { debt, collateral, closeFactorBps, incentiveBps, amount } = input;

  // Max repayable amount is debt * closeFactor / 10000 (floor division)
  const maxRepay = (debt * closeFactorBps) / BPS_SCALE;

  // Actual repay is the lesser of requested amount and max repayable
  const actualRepay = amount < maxRepay ? amount : maxRepay;

  // Seized collateral is calculated as:
  // (actualRepay * collateral * (10000 + incentiveBps)) / (debt * 10000)
  // This mirrors the contract's incentive calculation
  if (debt === 0n) {
    return { actualRepay: 0n, seizedEstimate: 0n };
  }

  const seizedEstimate =
    (actualRepay * collateral * (BPS_SCALE + incentiveBps)) / (debt * BPS_SCALE);

  return { actualRepay, seizedEstimate };
}

/**
 * Determines if a position is liquidatable based on health factor and grace period.
 */
export function isPositionLiquidatable(
  position: BorrowerPosition,
  params: LiquidationParams,
  currentTime: number = Date.now(),
): { liquidatable: boolean; reason?: string } {
  // Sentinel value for no debt
  if (position.healthFactor >= 100_000_000n) {
    return { liquidatable: false, reason: 'No debt' };
  }

  // Check if healthy
  if (position.healthFactor >= HEALTH_FACTOR_SCALE) {
    return { liquidatable: false, reason: 'Position is healthy' };
  }

  // Check grace period (0 means the contract has no unhealthy timestamp)
  if (position.lastUpdateTimestamp > 0 && params.gracePeriodSeconds > 0) {
    const timeSinceUpdate = currentTime - position.lastUpdateTimestamp * 1000;
    if (timeSinceUpdate < params.gracePeriodSeconds * 1000) {
      return {
        liquidatable: false,
        reason: 'Position is in grace period',
      };
    }
  }

  return { liquidatable: true };
}

export interface LiquidateCallParams {
  liquidator: string;
  borrower: string;
  debtAsset: string;
  collateralAsset: string;
  amount: bigint;
  contractId?: string;
}

export type LiquidationSigner = (
  xdr: string,
  opts?: { networkPassphrase?: string; address?: string },
) => Promise<string>;

export interface SubmitLiquidationResult {
  hash: string;
  status: "confirmed";
  result: rpc.Api.GetTransactionResponse;
}

/**
 * Builds the Soroban `liquidate(liquidator, borrower, debt_asset, collateral_asset, amount)`
 * contract invocation operation.
 */
export function buildLiquidateCall(params: LiquidateCallParams): xdr.Operation {
  const contractId = params.contractId || requireLendingContractId();
  const contract = new Contract(contractId);

  return contract.call(
    "liquidate",
    new Address(params.liquidator).toScVal(),
    new Address(params.borrower).toScVal(),
    new Address(params.debtAsset).toScVal(),
    new Address(params.collateralAsset).toScVal(),
    nativeToScVal(params.amount, { type: "i128" }),
  );
}

/**
 * Executes an on-chain liquidation: builds the `liquidate` invocation, simulates it
 * (decoding contract errors before requesting a wallet signature), signs with the
 * injected wallet signer, submits to Soroban RPC, and polls until confirmation.
 */
export async function submitLiquidation(
  params: LiquidateCallParams,
  signTransaction: LiquidationSigner,
  server?: rpc.Server,
): Promise<SubmitLiquidationResult> {
  const rpcServer = getRpcServer(server);
  const networkPassphrase = config.networkPassphrase;
  const op = buildLiquidateCall(params);

  const sourceAccount = await rpcServer.getAccount(params.liquidator);
  const tx = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();

  const simulated = await rpcServer.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulated)) {
    const rawError = "error" in simulated ? simulated.error : simulated;
    const decoded = decodeContractError(rawError);
    throw new Error(decoded.message);
  }

  const preparedTx = rpc.assembleTransaction(tx, simulated).build();
  const signedXdr = await signTransaction(preparedTx.toXDR(), {
    networkPassphrase,
    address: params.liquidator,
  });

  if (!signedXdr) {
    throw new Error("No signed transaction XDR returned by wallet.");
  }

  let txToSend: Parameters<rpc.Server["sendTransaction"]>[0];
  try {
    txToSend = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  } catch {
    txToSend = { toXdr: () => signedXdr } as unknown as Parameters<
      rpc.Server["sendTransaction"]
    >[0];
  }

  const sendRes = await rpcServer.sendTransaction(txToSend);
  if (sendRes.status === "ERROR") {
    const errText = sendRes.errorResult?.toXDR("base64") || "Submission rejected";
    const decoded = decodeContractError(errText);
    throw new Error(decoded.message);
  }

  const result = await pollTransactionStatus(sendRes.hash, {
    server: rpcServer,
    parseError: (err) => decodeContractError(err).message,
  });

  return {
    hash: sendRes.hash,
    status: "confirmed",
    result,
  };
}

/**
 * Returns the seconds remaining in the liquidation grace window, or null when
 * the borrower has no recorded unhealthy timestamp (or no grace period).
 */
export function getGracePeriodRemainingSeconds(
  position: BorrowerPosition,
  params: Pick<LiquidationParams, "gracePeriodSeconds">,
  referenceTimeSeconds: number,
): number | null {
  if (position.lastUpdateTimestamp <= 0 || params.gracePeriodSeconds <= 0) {
    return null;
  }
  const graceEndsAt = position.lastUpdateTimestamp + params.gracePeriodSeconds;
  const remaining = graceEndsAt - referenceTimeSeconds;
  return remaining > 0 ? Math.ceil(remaining) : 0;
}

/**
 * Formats a remaining grace duration as m:ss (e.g. 240 -> "4:00").
 */
export function formatGraceCountdown(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Liquidation candidate scanner
// ---------------------------------------------------------------------------

export interface LiquidationCandidate {
  /** Borrower G-address. */
  address: string;
  /** Health factor in contract scale (10 000 = 1.0). null when the read failed. */
  healthFactor: bigint | null;
  /** Debt amount in base units. null when the read failed. */
  debtAmount: bigint | null;
  /** True when healthFactor < liquidation threshold. */
  liquidatable: boolean;
  /** True when the position read failed. */
  error: boolean;
}

export interface ScanLiquidationCandidatesOptions {
  /** AbortSignal to cancel the scan when the caller unmounts. */
  signal?: AbortSignal;
  /** Maximum unique borrower addresses to process. Default 200. */
  maxBorrowers?: number;
  /** Maximum concurrent `getBorrowerPosition` calls. Default 5. */
  concurrency?: number;
  /** Injected `getLendingEvents` for testing. */
  _getLendingEvents?: typeof getLendingEvents;
  /** Injected `getBorrowerPosition` for testing. */
  _getBorrowerPosition?: typeof getBorrowerPosition;
  /** Injected `getLiquidationParams` for testing. */
  _getLiquidationParams?: typeof getLiquidationParams;
}

export interface ScanLiquidationCandidatesResult {
  candidates: LiquidationCandidate[];
  /** Highest ledger number seen across all event pages. */
  latestLedger: number | null;
}

/**
 * Collects unique borrowers from paged `getLendingEvents` (borrow + repay kinds),
 * reads each borrower's health factor with bounded concurrency, and returns
 * candidates sorted by ascending health factor (most liquidatable first).
 *
 * The scan aborts cleanly when `signal` is triggered.
 */
export async function scanLiquidationCandidates(
  options: ScanLiquidationCandidatesOptions = {},
): Promise<ScanLiquidationCandidatesResult> {
  const {
    signal,
    maxBorrowers = 200,
    concurrency = 5,
    _getLendingEvents: fetchEvents = getLendingEvents,
    _getBorrowerPosition: fetchPosition = getBorrowerPosition,
    _getLiquidationParams: fetchParams = getLiquidationParams,
  } = options;

  // ---- 1. Page through events, collect unique borrower addresses ----
  const seen = new Set<string>();
  let cursor: string | undefined;
  let latestLedger: number | null = null;

  paging: while (seen.size < maxBorrowers) {
    if (signal?.aborted) break;

    const eventOptions: GetLendingEventsOptions = cursor
      ? { cursor }
      : {};

    const page = await fetchEvents(eventOptions);

    if (page.latestLedger !== undefined) {
      latestLedger = Math.max(latestLedger ?? 0, page.latestLedger);
    }

    for (const event of page.events) {
      if (event.kind !== "borrow" && event.kind !== "repay") continue;
      if (!seen.has(event.user)) {
        seen.add(event.user);
        if (seen.size >= maxBorrowers) break paging;
      }
    }

    if (!page.hasMore) break;
    cursor = page.cursor;
  }

  if (signal?.aborted) {
    return { candidates: [], latestLedger };
  }

  // ---- 2. Fetch params once so every position check uses the same threshold ----
  let params: LiquidationParams | null = null;
  try {
    params = await fetchParams();
  } catch {
    // params unavailable — we'll still surface health factors, just mark liquidatable as false
  }

  if (signal?.aborted) {
    return { candidates: [], latestLedger };
  }

  // ---- 3. Read health factors with bounded concurrency ----
  const addresses = Array.from(seen);
  const results: LiquidationCandidate[] = [];

  for (let i = 0; i < addresses.length; i += concurrency) {
    if (signal?.aborted) break;

    const batch = addresses.slice(i, i + concurrency);
    const settled = await Promise.allSettled(
      batch.map((addr) => fetchPosition(addr)),
    );

    for (let j = 0; j < batch.length; j++) {
      const addr = batch[j]!;
      const outcome = settled[j]!;

      if (outcome.status === "rejected") {
        results.push({
          address: addr,
          healthFactor: null,
          debtAmount: null,
          liquidatable: false,
          error: true,
        });
        continue;
      }

      const pos = outcome.value;
      const liquidatabilityCheck =
        params !== null
          ? isPositionLiquidatable(pos, params, Date.now())
          : { liquidatable: false };

      results.push({
        address: addr,
        healthFactor: pos.healthFactor,
        debtAmount: pos.debtAmount,
        liquidatable: liquidatabilityCheck.liquidatable,
        error: false,
      });
    }
  }

  // ---- 4. Sort: liquidatable first, then by ascending health factor ----
  results.sort((a, b) => {
    // Errors go last
    if (a.error !== b.error) return a.error ? 1 : -1;
    // Liquidatable before healthy
    if (a.liquidatable !== b.liquidatable) return a.liquidatable ? -1 : 1;
    // Within group: lower health factor sorts first
    if (a.healthFactor !== null && b.healthFactor !== null) {
      return a.healthFactor < b.healthFactor ? -1 : a.healthFactor > b.healthFactor ? 1 : 0;
    }
    if (a.healthFactor === null) return 1;
    if (b.healthFactor === null) return -1;
    return 0;
  });

  return { candidates: results, latestLedger };
}
