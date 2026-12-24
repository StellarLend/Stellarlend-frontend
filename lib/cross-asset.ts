import { Address, type rpc } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { simulateRead } from "@/lib/soroban-read";
import { isContractId } from "@/lib/stellar-address";
import { STROOP_DECIMALS, STROOP_SCALE } from "@/lib/units";

/** USD decimal places used by the lending contract's cross-asset views (10^7). */
export const CROSS_ASSET_USD_DECIMALS = STROOP_DECIMALS;

/** USD base-unit scale factor used by the lending contract's cross-asset views (10^7). */
export const CROSS_ASSET_USD_SCALE = STROOP_SCALE;

export type CrossPositionSummary = {
  totalCollateralUsd: bigint;
  totalDebtUsd: bigint;
  healthFactor: bigint;
};

export type CrossPositionData = {
  summary: CrossPositionSummary;
  borrowCapacityUsd: bigint;
};

export interface ReadCrossAssetOptions {
  contractId?: string;
  rpcUrl?: string;
  passphrase?: string;
  rpcServer?: rpc.Server;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function readBigIntValue(raw: unknown, fieldName: string): bigint {
  if (typeof raw === "bigint") {
    return raw;
  }
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return BigInt(raw);
  }
  if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) {
    return BigInt(raw.trim());
  }
  throw new TypeError(
    `Invalid field "${fieldName}" in CrossPositionSummary: expected bigint`,
  );
}

function readRequiredField(
  source: Record<string, unknown> | Map<unknown, unknown>,
  fieldName: string,
): bigint {
  const hasField =
    source instanceof Map
      ? source.has(fieldName)
      : Object.prototype.hasOwnProperty.call(source, fieldName);

  if (!hasField) {
    throw new TypeError(
      `Missing required field "${fieldName}" in CrossPositionSummary`,
    );
  }

  const value =
    source instanceof Map ? source.get(fieldName) : source[fieldName];

  if (value === undefined || value === null) {
    throw new TypeError(
      `Missing required field "${fieldName}" in CrossPositionSummary`,
    );
  }

  return readBigIntValue(value, fieldName);
}

/**
 * Decode a Soroban native map/object returned by `get_cross_position_summary`.
 * Validates all three required fields and throws a `TypeError` naming the field
 * when missing or malformed.
 */
export function decodeCrossPositionSummary(
  native: unknown,
): CrossPositionSummary {
  if (
    typeof native !== "object" ||
    native === null ||
    Array.isArray(native)
  ) {
    throw new TypeError(
      'Invalid CrossPositionSummary: expected object with "total_collateral_usd", "total_debt_usd", and "health_factor"',
    );
  }

  const source = native as Record<string, unknown> | Map<unknown, unknown>;

  return {
    totalCollateralUsd: readRequiredField(source, "total_collateral_usd"),
    totalDebtUsd: readRequiredField(source, "total_debt_usd"),
    healthFactor: readRequiredField(source, "health_factor"),
  };
}

/**
 * Decode a Soroban native `i128` returned by `get_borrow_capacity`.
 */
export function decodeBorrowCapacity(native: unknown): bigint {
  if (typeof native === "bigint") return native;
  if (typeof native === "number" && Number.isInteger(native)) {
    return BigInt(native);
  }
  if (typeof native === "string" && /^-?\d+$/.test(native.trim())) {
    return BigInt(native.trim());
  }
  throw new TypeError(
    'Invalid "borrow_capacity" value: expected bigint',
  );
}

/**
 * Decode a Soroban native `i128` returned by `get_cross_health_factor`.
 */
export function decodeCrossHealthFactor(native: unknown): bigint {
  if (typeof native === "bigint") return native;
  if (typeof native === "number" && Number.isInteger(native)) {
    return BigInt(native);
  }
  if (typeof native === "string" && /^-?\d+$/.test(native.trim())) {
    return BigInt(native.trim());
  }
  throw new TypeError(
    'Invalid "health_factor" value: expected bigint',
  );
}

/**
 * Convert a contract-scaled USD bigint (10^7 by default) into a display number
 * without intermediate precision loss on the whole-dollar part.
 */
export function usdBaseUnitsToNumber(
  raw: bigint,
  decimals: number = CROSS_ASSET_USD_DECIMALS,
): number {
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale;
  const fraction = raw % scale;
  return Number(whole) + Number(fraction) / Number(scale);
}

function resolveContractId(options?: ReadCrossAssetOptions): string {
  const contractId = options?.contractId ?? config.lendingId;
  if (!isContractId(contractId)) {
    throw new Error("The lending contract is not configured.");
  }
  return contractId;
}

function requireAddress(address: string): string {
  const trimmed = address.trim();
  if (!trimmed) {
    throw new TypeError("A wallet address is required.");
  }
  return trimmed;
}

/**
 * Read `get_cross_position_summary(user)` through the shared Soroban read helper.
 */
export async function readCrossPositionSummary(
  address: string,
  options?: ReadCrossAssetOptions,
): Promise<CrossPositionSummary> {
  const user = requireAddress(address);
  const contractId = resolveContractId(options);

  const { native } = await simulateRead<unknown>({
    contractId,
    method: "get_cross_position_summary",
    args: [new Address(user).toScVal()],
    rpcUrl: options?.rpcUrl,
    passphrase: options?.passphrase,
    rpcServer: options?.rpcServer,
    timeoutMs: options?.timeoutMs,
    signal: options?.signal,
  });

  return decodeCrossPositionSummary(native);
}

/**
 * Read `get_borrow_capacity(user)` through the shared Soroban read helper.
 */
export async function readBorrowCapacity(
  address: string,
  options?: ReadCrossAssetOptions,
): Promise<bigint> {
  const user = requireAddress(address);
  const contractId = resolveContractId(options);

  const { native } = await simulateRead<unknown>({
    contractId,
    method: "get_borrow_capacity",
    args: [new Address(user).toScVal()],
    rpcUrl: options?.rpcUrl,
    passphrase: options?.passphrase,
    rpcServer: options?.rpcServer,
    timeoutMs: options?.timeoutMs,
    signal: options?.signal,
  });

  return decodeBorrowCapacity(native);
}

/**
 * Read `get_cross_health_factor(user)` through the shared Soroban read helper.
 */
export async function readCrossHealthFactor(
  address: string,
  options?: ReadCrossAssetOptions,
): Promise<bigint> {
  const user = requireAddress(address);
  const contractId = resolveContractId(options);

  const { native } = await simulateRead<unknown>({
    contractId,
    method: "get_cross_health_factor",
    args: [new Address(user).toScVal()],
    rpcUrl: options?.rpcUrl,
    passphrase: options?.passphrase,
    rpcServer: options?.rpcServer,
    timeoutMs: options?.timeoutMs,
    signal: options?.signal,
  });

  return decodeCrossHealthFactor(native);
}

/**
 * Read both the cross-asset position summary and remaining borrow capacity in parallel.
 */
export async function readCrossPosition(
  address: string,
  options?: ReadCrossAssetOptions,
): Promise<CrossPositionData> {
  const [summary, borrowCapacityUsd] = await Promise.all([
    readCrossPositionSummary(address, options),
    readBorrowCapacity(address, options),
  ]);
  return { summary, borrowCapacityUsd };
}
