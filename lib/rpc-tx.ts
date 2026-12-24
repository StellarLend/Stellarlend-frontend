import { rpc } from "@stellar/stellar-sdk";
import { config } from "./config";
import { getSorobanServer } from "./rpc";

/**
 * Discriminated union returned by classifySendResult.
 *
 * - `submitted`: the RPC accepted or already knows the transaction; `hash` is
 *   safe to pass to pollTransactionStatus.
 * - `busy`: the RPC was not able to queue the transaction (TRY_AGAIN_LATER).
 *   The caller should surface a user-visible message and NOT poll.
 * - `error`: a hard on-chain rejection (ERROR status). `message` contains the
 *   base-64-encoded errorResult XDR, suitable for decodeContractError.
 */
export type SendResult =
  | { kind: "submitted"; hash: string }
  | { kind: "busy"; message: string }
  | { kind: "error"; message: string };

/**
 * Classifies the immediate response from rpc.Server.sendTransaction so that
 * callers never need to repeat the same status-dispatch logic.
 *
 * | status          | meaning                                               |
 * |-----------------|-------------------------------------------------------|
 * | PENDING         | Accepted — poll with the returned hash.               |
 * | DUPLICATE       | Already in the mempool — safe to poll the same hash.  |
 * | TRY_AGAIN_LATER | RPC back-pressure — do NOT poll; return a busy error. |
 * | ERROR           | Hard rejection — decode errorResult and fail.         |
 */
export function classifySendResult(
  res: rpc.Api.SendTransactionResponse,
): SendResult {
  switch (res.status) {
    case "PENDING":
    case "DUPLICATE":
      return { kind: "submitted", hash: res.hash };
    case "TRY_AGAIN_LATER":
      return {
        kind: "busy",
        message: "The network is busy — please try again in a moment.",
      };
    case "ERROR":
    default:
      return {
        kind: "error",
        message:
          res.errorResult?.toXDR("base64") ??
          "The RPC node rejected the transaction.",
      };
  }
}

export interface PollTransactionStatusOptions {
  server: rpc.Server;
  timeoutMs?: number;
  intervalMs?: number;
  parseError?: (error: string) => string;
  signal?: AbortSignal;
}

export function getRpcServer(custom?: rpc.Server, rpcUrl?: string): rpc.Server {
  if (custom) return custom;
  return getSorobanServer();
}

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  const error = new Error(
    signal.reason === undefined
      ? "The operation was aborted"
      : String(signal.reason),
  );
  error.name = "AbortError";
  return error;
}

function requestWithSignal<T>(
  request: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) {
    return request();
  }
  if (signal.aborted) {
    return Promise.reject(abortError(signal));
  }

  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };

    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve()
      .then(request)
      .then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error: unknown) => {
          cleanup();
          reject(error);
        },
      );
  });
}

function waitForInterval(intervalMs: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  if (signal.aborted) {
    return Promise.reject(abortError(signal));
  }

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, intervalMs);
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function pollTransactionStatus(
  txHash: string,
  {
    server,
    timeoutMs = 60_000,
    intervalMs = 1_500,
    parseError,
    signal,
  }: PollTransactionStatusOptions,
): Promise<rpc.Api.GetTransactionResponse> {
  const start = Date.now();
  if (signal?.aborted) {
    throw abortError(signal);
  }

  while (Date.now() - start < timeoutMs) {
    if (signal?.aborted) {
      throw abortError(signal);
    }

    const tx = await requestWithSignal(
      () => server.getTransaction(txHash),
      signal,
    );
    if (signal?.aborted) {
      throw abortError(signal);
    }

    if (tx.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return tx;
    }
    if (tx.status === rpc.Api.GetTransactionStatus.FAILED) {
      const errorDetail = tx.resultXdr?.toXDR("base64");
      const message = parseError
        ? parseError(errorDetail || "Unknown execution failure")
        : errorDetail || "Transaction execution failed";
      throw new Error(`Transaction failed on-chain: ${message}`);
    }

    await waitForInterval(intervalMs, signal);
  }

  throw new Error(`Transaction timed out while waiting for confirmation: ${txHash}`);
}
