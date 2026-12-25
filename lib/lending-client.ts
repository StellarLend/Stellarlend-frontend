/**
 * On-chain client for the StellarLend lending contract on Stellar testnet.
 *
 * The contract's single-asset entrypoints are:
 *   deposit(user, amount) -> Result<i128, LendingError>
 *   withdraw(user, amount) -> Result<i128, LendingError>
 *   borrow(user, amount) -> Result<i128, LendingError>
 *   repay(user, amount) -> Result<i128, LendingError>
 *   get_position(user) -> PositionSummary { collateral, debt, health_factor }
 *
 * Amounts are raw `i128` base units (1 XLM = 10,000,000). The wallet must be on
 * the configured Stellar network before any signature is requested. Secret keys
 * are never requested, stored, or logged.
 */

import {
  Address,
  BASE_FEE,
  Contract,
  Networks,
  rpc,
  TransactionBuilder,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { isContractId } from "@/lib/stellar-address";
import { decodeContractError, type DecodedContractError } from "@/lib/errors/decode";
import { simulateRead } from "@/lib/soroban-read";
import { classifySendResult, pollTransactionStatus, getRpcServer } from "@/lib/rpc-tx";
import type { Signer } from "@/lib/wallets/types";
import { getSorobanServer } from "@/lib/rpc";
import { summariseSimulation, type ConfirmSignReview } from "@/lib/sign-review";

export const HEALTH_FACTOR_SCALE = 10_000n;
export const HEALTH_FACTOR_NO_DEBT = 100_000_000n;

export type LendingAction = "deposit" | "withdraw" | "borrow" | "repay";
export type LendingTxStatus = "pending" | "confirmed" | "failed" | "cancelled" | "timeout";

export type LendingTx = {
  status: LendingTxStatus;
  hash: string | null;
  error: DecodedContractError | null;
};

export type LendingPosition = {
  collateral: bigint;
  debt: bigint;
  healthFactor: bigint;
};

export type DebtBreakdown = {
  principal: bigint;
  total: bigint;
  accrued: bigint;
};

export type LendingSigner = (
  xdr: string,
  options: { networkPassphrase: string },
) => Promise<{ signedTxXdr?: string; error?: { message: string } | null }>;

export type SubmitLendingActionOptions =
  | {
      signTransaction: Signer;
      networkPassphrase: string;
      /** Shows the simulated fee, resources and auth entries before signing. */
      confirmSimulation?: ConfirmSignReview;
    }
  | {
      /** Custom signer (e.g. keypair-backed signer for integration tests). */
      signer: LendingSigner;
      networkPassphrase?: string;
      /** Shows the simulated fee, resources and auth entries before signing. */
      confirmSimulation?: ConfirmSignReview;
    };

export const NETWORK_PASSPHRASE =
  config.networkPassphrase ?? (config.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET);

/**
 * A Stellar contract ID is a valid C… StrKey (checksum-verified).
 * @deprecated Use isContractId from "@/lib/stellar-address".
 */
export function isValidContractId(id: string | undefined | null): id is string {
  return isContractId(id);
}

/** On-chain mode is available only with a contract ID and an RPC endpoint. */
export function isOnChainConfigured(): boolean {
  return isValidContractId(config.lendingId) && Boolean(config.rpc);
}

export function server(): rpc.Server {
  return getSorobanServer();
}

export function decodePositionSummary(native: unknown): LendingPosition {
  if (typeof native !== "object" || native === null) {
    throw new Error("The contract returned an invalid position.");
  }
  const summary = native as Record<string, unknown>;
  return {
    collateral: BigInt(summary.collateral as bigint),
    debt: BigInt(summary.debt as bigint),
    healthFactor: BigInt(summary.health_factor as bigint),
  };
}

/** Read a user's position (collateral, debt and raw health factor). */
export async function readPosition(address: string): Promise<LendingPosition> {
  if (!isOnChainConfigured()) throw new Error("The lending contract is not configured.");
  const { native } = await simulateRead<unknown>({
    contractId: config.lendingId,
    method: "get_position",
    args: [new Address(address).toScVal()],
    rpcServer: server(),
    rpcUrl: config.rpc,
    passphrase: NETWORK_PASSPHRASE,
  });
  return decodePositionSummary(native);
}

function decodeBigIntField(native: unknown, field: string): bigint {
  if (typeof native === "bigint" || typeof native === "number" || typeof native === "string") {
    return BigInt(native);
  }
  if (typeof native === "object" && native !== null && field in native) {
    const val = (native as Record<string, unknown>)[field];
    if (typeof val === "bigint" || typeof val === "number" || typeof val === "string") {
      return BigInt(val);
    }
  }
  throw new Error(`The contract returned an invalid ${field} value.`);
}

/**
 * Read a user's debt breakdown from the lending contract:
 * - `principal` from `get_debt_position(user)`
 * - `total` (principal + accrued interest) from `compute_debt_view(user)`
 * - `accrued = max(0n, total - principal)`
 */
export async function readDebtBreakdown(address: string): Promise<DebtBreakdown> {
  if (!isOnChainConfigured()) throw new Error("The lending contract is not configured.");
  const rpcServer = server();
  const userScVal = new Address(address).toScVal();
  const [rawPrincipal, rawTotal] = await Promise.all([
    simulateRead<unknown>({
      contractId: config.lendingId,
      method: "get_debt_position",
      args: [userScVal],
      rpcServer,
      rpcUrl: config.rpc,
      passphrase: NETWORK_PASSPHRASE,
    }),
    simulateRead<unknown>({
      contractId: config.lendingId,
      method: "compute_debt_view",
      args: [userScVal],
      rpcServer,
      rpcUrl: config.rpc,
      passphrase: NETWORK_PASSPHRASE,
    }),
  ]);
  const principal = decodeBigIntField(rawPrincipal.native, "principal");
  const total = decodeBigIntField(rawTotal.native, "total");
  const accrued = total > principal ? total - principal : 0n;
  return { principal, total, accrued };
}

/** Read the protocol minimum borrow amount (raw base units). */
export async function readMinBorrow(_sourceAddress: string): Promise<bigint> {
  if (!isOnChainConfigured()) throw new Error("The lending contract is not configured.");
  const { native } = await simulateRead<bigint>({
    contractId: config.lendingId,
    method: "get_min_borrow",
    rpcServer: server(),
    rpcUrl: config.rpc,
    passphrase: NETWORK_PASSPHRASE,
  });
  return BigInt(native);
}

/**
 * Normalise a raw contract health factor to a ratio where 1.0 is the
 * liquidation threshold. Returns `null` for the debt-free sentinel.
 */
export function normaliseHealthFactor(healthFactor: bigint): number | null {
  if (healthFactor === HEALTH_FACTOR_NO_DEBT) return null;
  return Number(healthFactor) / Number(HEALTH_FACTOR_SCALE);
}

function decoded(status: LendingTxStatus, error: unknown, hash: string | null = null): LendingTx {
  return { status, hash, error: decodeContractError(error) };
}

function failed(error: unknown, hash: string | null = null): LendingTx {
  const decodedError = decodeContractError(error);
  if (decodedError.name === "UserRejected") return { status: "cancelled", hash, error: decodedError };
  return { status: "failed", hash, error: decodedError };
}

/**
 * Submit a lending action: validate, simulate and prepare, request a signature
 * from the connected wallet adapter, submit, then poll for a terminal
 * result. Never retries an uncertain submission.
 *
 * The returned value always represents the real outcome; `onUpdate` receives
 * intermediate pending states so the UI can disable duplicate submissions.
 */
export async function submitLendingAction(
  address: string,
  action: LendingAction,
  amount: bigint,
  options: SubmitLendingActionOptions,
  onUpdate?: (tx: LendingTx) => void,
): Promise<LendingTx> {
  const networkPassphrase = options.networkPassphrase ?? NETWORK_PASSPHRASE;
  const signTransaction: Signer =
    "signTransaction" in options
      ? options.signTransaction
      : async (xdr) => {
          const signed = await options.signer(xdr, { networkPassphrase });
          if (signed.error) throw new Error(signed.error.message);
          return signed.signedTxXdr ?? "";
        };
  const notify = (tx: LendingTx) => {
    onUpdate?.(tx);
    return tx;
  };

  if (!isOnChainConfigured()) {
    return notify(decoded("failed", "The lending contract is not configured."));
  }
  if (amount <= 0n) {
    return notify(failed("Error(Contract, #1001)"));
  }

  try {
    const rpcServer = server();
    const account = await rpcServer.getAccount(address);
    const transaction = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase,
    })
      .addOperation(
        new Contract(config.lendingId).call(
          action,
          new Address(address).toScVal(),
          nativeToScVal(amount, { type: "i128" }),
        ),
      )
      .setTimeout(30)
      .build();

    const simulation = await rpcServer.simulateTransaction(transaction);
    if (rpc.Api.isSimulationError(simulation)) {
      return notify(failed(simulation.error));
    }
    if (options.confirmSimulation) {
      const confirmed = await options.confirmSimulation(summariseSimulation(simulation, transaction));
      if (!confirmed) return notify({ status: "cancelled", hash: null, error: null });
    }
    const prepared = await rpcServer.prepareTransaction(transaction);
    notify({ status: "pending", hash: null, error: null });
    const signedXdr = await signTransaction(prepared.toXDR(), {
      networkPassphrase,
      accountToSign: address,
    });
    if (!signedXdr) return notify(decoded("failed", "Wallet did not return a signed transaction."));

    const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
    const submitted = await rpcServer.sendTransaction(signedTx);
    const sendResult = classifySendResult(submitted);
    if (sendResult.kind === "busy") {
      return notify(failed(sendResult.message));
    }
    if (sendResult.kind === "error") {
      return notify(failed(sendResult.message));
    }

    const hash = sendResult.hash;
    notify({ status: "pending", hash, error: null });

    try {
      await pollTransactionStatus(hash, {
        server: rpcServer,
        timeoutMs: 120_000,
        intervalMs: 2_000,
        parseError: (xdr) => xdr,
      });
      return notify({ status: "confirmed", hash, error: null });
    } catch (pollError) {
      const msg = pollError instanceof Error ? pollError.message : String(pollError);
      if (msg.startsWith("Transaction timed out")) {
        return notify({ status: "timeout", hash, error: null });
      }
      return notify(failed(msg, hash));
    }
  } catch (error) {
    return notify(failed(error));
  }
}

// ---------------------------------------------------------------------------
// Multi-asset (non-native) lending entrypoints  (Issue #2005)
// ---------------------------------------------------------------------------

export type AssetLendingAction = "deposit_collateral_asset" | "borrow_asset" | "repay_asset" | "withdraw_asset";

export type AssetPosition = {
  collateral: bigint;
  debt: bigint;
};

/**
 * Map a UI-facing LendingAction to the per-asset contract entrypoint.
 * XLM uses the single-asset entrypoints; all other assets use *_asset variants.
 */
export function assetActionName(action: LendingAction): AssetLendingAction {
  switch (action) {
    case "deposit":  return "deposit_collateral_asset";
    case "borrow":   return "borrow_asset";
    case "repay":    return "repay_asset";
    case "withdraw": return "withdraw_asset";
  }
}

/**
 * Read collateral and debt position for a specific non-native asset.
 *
 * Uses:
 *   get_collateral_asset_balance(user, asset) -> i128
 *   get_debt_asset_position(user, asset)      -> i128
 */
export async function readAssetPosition(
  address: string,
  assetContractId: string,
): Promise<AssetPosition> {
  if (!isOnChainConfigured()) throw new Error("The lending contract is not configured.");
  const rpcServer = server();
  const userScVal = new Address(address).toScVal();
  const assetScVal = new Address(assetContractId).toScVal();

  const [rawCollateral, rawDebt] = await Promise.all([
    simulateRead<unknown>({
      contractId: config.lendingId,
      method: "get_collateral_asset_balance",
      args: [userScVal, assetScVal],
      rpcServer,
      rpcUrl: config.rpc,
      passphrase: NETWORK_PASSPHRASE,
    }),
    simulateRead<unknown>({
      contractId: config.lendingId,
      method: "get_debt_asset_position",
      args: [userScVal, assetScVal],
      rpcServer,
      rpcUrl: config.rpc,
      passphrase: NETWORK_PASSPHRASE,
    }),
  ]);

  return {
    collateral: BigInt(rawCollateral.native as bigint | number | string),
    debt:       BigInt(rawDebt.native       as bigint | number | string),
  };
}

/**
 * Submit a lending action for a non-native asset (USDC, EURC, BTC, …).
 *
 * Contract entrypoint signatures:
 *   deposit_collateral_asset(user: Address, asset: Address, amount: i128)
 *   borrow_asset(user: Address, asset: Address, amount: i128)
 *   repay_asset(user: Address, asset: Address, amount: i128)
 *   withdraw_asset(user: Address, asset: Address, amount: i128)
 *
 * Amounts must already be in base units scaled by market.decimals.
 * sendTransaction is intentionally NOT retried on a second RPC endpoint
 * (the proxy's idempotent:false path).
 */
export async function submitAssetAction(
  address: string,
  action: LendingAction,
  assetContractId: string,
  amount: bigint,
  options: SubmitLendingActionOptions,
  onUpdate?: (tx: LendingTx) => void,
): Promise<LendingTx> {
  const networkPassphrase = options.networkPassphrase ?? NETWORK_PASSPHRASE;
  const signTransaction: Signer =
    "signTransaction" in options
      ? options.signTransaction
      : async (xdr) => {
          const signed = await options.signer(xdr, { networkPassphrase });
          if (signed.error) throw new Error(signed.error.message);
          return signed.signedTxXdr ?? "";
        };

  const notify = (tx: LendingTx) => {
    onUpdate?.(tx);
    return tx;
  };

  if (!isOnChainConfigured()) {
    return notify(decoded("failed", "The lending contract is not configured."));
  }
  if (amount <= 0n) {
    return notify(failed("Error(Contract, #1001)"));
  }

  try {
    const rpcServer = server();
    const account = await rpcServer.getAccount(address);
    const contractMethod = assetActionName(action);

    const transaction = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase,
    })
      .addOperation(
        new Contract(config.lendingId).call(
          contractMethod,
          new Address(address).toScVal(),
          new Address(assetContractId).toScVal(),
          nativeToScVal(amount, { type: "i128" }),
        ),
      )
      .setTimeout(30)
      .build();

    const simulation = await rpcServer.simulateTransaction(transaction);
    if (rpc.Api.isSimulationError(simulation)) {
      return notify(failed(simulation.error));
    }
    if (options.confirmSimulation) {
      const confirmed = await options.confirmSimulation(summariseSimulation(simulation, transaction));
      if (!confirmed) return notify({ status: "cancelled", hash: null, error: null });
    }
    const prepared = await rpcServer.prepareTransaction(transaction);
    notify({ status: "pending", hash: null, error: null });

    const signedXdr = await signTransaction(prepared.toXDR(), {
      networkPassphrase,
      accountToSign: address,
    });
    if (!signedXdr) return notify(decoded("failed", "Wallet did not return a signed transaction."));

    const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
    const submitted = await rpcServer.sendTransaction(signedTx);
    const sendResult = classifySendResult(submitted);
    if (sendResult.kind === "busy") {
      return notify(failed(sendResult.message));
    }
    if (sendResult.kind === "error") {
      return notify(failed(sendResult.message));
    }

    const hash = sendResult.hash;
    notify({ status: "pending", hash, error: null });

    try {
      await pollTransactionStatus(hash, {
        server: rpcServer,
        timeoutMs: 120_000,
        intervalMs: 2_000,
        parseError: (xdr) => xdr,
      });
      return notify({ status: "confirmed", hash, error: null });
    } catch (pollError) {
      const msg = pollError instanceof Error ? pollError.message : String(pollError);
      if (msg.startsWith("Transaction timed out")) {
        return notify({ status: "timeout", hash, error: null });
      }
      return notify(failed(msg, hash));
    }
  } catch (error) {
    return notify(failed(error));
  }
}
