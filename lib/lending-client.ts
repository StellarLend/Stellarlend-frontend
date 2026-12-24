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
  scValToNative,
  TransactionBuilder,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { isContractId } from "@/lib/stellar-address";
import { decodeContractError, type DecodedContractError } from "@/lib/errors/decode";
import { classifySendResult, pollTransactionStatus, getRpcServer } from "@/lib/rpc-tx";
import type { Signer } from "@/lib/wallets/types";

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
  | { signTransaction: Signer; networkPassphrase: string }
  | {
      /** Custom signer (e.g. keypair-backed signer for integration tests). */
      signer: LendingSigner;
      networkPassphrase?: string;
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
  return new rpc.Server(config.rpc);
}

async function simulateRead<T>(
  rpcServer: rpc.Server,
  sourceAddress: string,
  method: string,
  args: ReturnType<typeof nativeToScVal>[] = [],
): Promise<T> {
  const account = await rpcServer.getAccount(sourceAddress);
  const transaction = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(config.lendingId).call(method, ...args))
    .setTimeout(30)
    .build();
  const simulation = await rpcServer.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error);
  }
  if (!simulation.result) throw new Error(`Soroban RPC returned no value for ${method}.`);
  return scValToNative(simulation.result.retval) as T;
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
  const result = await simulateRead<unknown>(server(), address, "get_position", [
    new Address(address).toScVal(),
  ]);
  return decodePositionSummary(result);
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
    simulateRead<unknown>(rpcServer, address, "get_debt_position", [userScVal]),
    simulateRead<unknown>(rpcServer, address, "compute_debt_view", [userScVal]),
  ]);
  const principal = decodeBigIntField(rawPrincipal, "principal");
  const total = decodeBigIntField(rawTotal, "total");
  const accrued = total > principal ? total - principal : 0n;
  return { principal, total, accrued };
}

/** Read the protocol minimum borrow amount (raw base units). */
export async function readMinBorrow(sourceAddress: string): Promise<bigint> {
  if (!isOnChainConfigured()) throw new Error("The lending contract is not configured.");
  const result = await simulateRead<bigint>(server(), sourceAddress, "get_min_borrow");
  return BigInt(result);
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
