import { rpc } from "@stellar/stellar-sdk";
import { config } from "./config";

export class RpcError extends Error {
  readonly status?: number;
  readonly code?: number | string;
  readonly isSimulationError: boolean;
  readonly url?: string;

  constructor(
    message: string,
    options?: {
      status?: number;
      code?: number | string;
      isSimulationError?: boolean;
      url?: string;
      cause?: unknown;
    }
  ) {
    super(message);
    this.name = "RpcError";
    this.status = options?.status;
    this.code = options?.code;
    this.isSimulationError = Boolean(options?.isSimulationError);
    this.url = options?.url;
    if (options?.cause) {
      this.cause = options?.cause;
    }
  }
}

export function validateRpcUrl(urlStr: string, isProduction = process.env.NODE_ENV === "production"): string {
  const trimmed = urlStr.trim();
  if (!trimmed) {
    throw new Error("RPC URL must not be empty");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid RPC URL: "${trimmed}"`);
  }

  if (isProduction && parsed.protocol !== "https:") {
    if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
      throw new Error(`Non-HTTPS RPC URL in production: "${trimmed}"`);
    }
  }

  return trimmed;
}

/**
 * Splits a comma separated list of RPC URLs (e.g. NEXT_PUBLIC_SOROBAN_RPC_FALLBACK_URLS)
 * into trimmed, de-duplicated entries, preserving order. Empty entries are dropped.
 * Trailing slashes are ignored when comparing so "https://a.example/" and
 * "https://a.example" count as the same endpoint. Does not validate the URLs.
 */
export function parseRpcFallbackUrls(raw?: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const part of raw.split(",")) {
    const url = part.trim().replace(/\/+$/, "");
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

export interface CreateRpcOptions {
  urls: string[];
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  isProduction?: boolean;
}

export interface JsonRpcRequest {
  jsonrpc?: "2.0";
  id?: number | string;
  method: string;
  params?: unknown;
}

export interface JsonRpcResponse<T = unknown> {
  jsonrpc: "2.0";
  id: number | string;
  result?: T;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export function createRpc(options: CreateRpcOptions) {
  const isProduction = options.isProduction ?? (process.env.NODE_ENV === "production");
  const timeoutMs = options.timeoutMs ?? 8000;
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  if (!options.urls || options.urls.length === 0) {
    throw new Error("createRpc requires at least one URL");
  }

  // Validate all URLs upfront
  const validatedUrls = options.urls.map((u) => validateRpcUrl(u, isProduction));

  // Index of the endpoint that last answered successfully. Requests try it first
  // (so a healthy fallback "sticks" for the session instead of re-probing a dead
  // primary on every call); if it fails we fall back to the configured order:
  // primary first, then the remaining fallbacks.
  let activeIndex = 0;

  function attemptOrder(): number[] {
    const order = [activeIndex];
    for (let i = 0; i < validatedUrls.length; i++) {
      if (i !== activeIndex) order.push(i);
    }
    return order;
  }

  async function request<T = unknown>(
    body: JsonRpcRequest | Record<string, unknown>,
    init?: { signal?: AbortSignal }
  ): Promise<T> {
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      ...body,
    });

    const errors: Array<{ url: string; error: unknown }> = [];

    const order = attemptOrder();

    for (let attempt = 0; attempt < order.length; attempt++) {
      const i = order[attempt];
      const currentUrl = validatedUrls[i];
      const isLast = attempt === order.length - 1;

      const timeoutController = new AbortController();
      const timer = setTimeout(() => {
        timeoutController.abort(new Error(`RPC request timeout after ${timeoutMs}ms`));
      }, timeoutMs);

      // Handle external signal cancellation
      const onExternalAbort = () => {
        timeoutController.abort(init?.signal?.reason);
      };
      if (init?.signal) {
        if (init.signal.aborted) {
          clearTimeout(timer);
          throw init.signal.reason || new Error("Request aborted");
        }
        init.signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      try {
        const response = await fetchFn(currentUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: payload,
          signal: timeoutController.signal,
        });

        clearTimeout(timer);
        if (init?.signal) {
          init.signal.removeEventListener("abort", onExternalAbort);
        }

        // 4xx client errors should NOT fail over to next RPC endpoint
        if (response.status >= 400 && response.status < 500) {
          const errorText = await response.text().catch(() => "");
          throw new RpcError(`HTTP ${response.status}: ${errorText || response.statusText}`, {
            status: response.status,
            url: currentUrl,
          });
        }

        // 5xx server error -> fail over to next URL
        if (response.status >= 500) {
          const errorText = await response.text().catch(() => "");
          const serverError = new RpcError(`HTTP ${response.status}: ${errorText || response.statusText}`, {
            status: response.status,
            url: currentUrl,
          });
          errors.push({ url: currentUrl, error: serverError });
          if (!isLast) continue;
          throw serverError;
        }

        const data = (await response.json()) as JsonRpcResponse<T>;

        if (data.error) {
          // JSON-RPC level error (e.g. simulation error, contract execution error)
          // Contract/simulation errors should NOT fail over or retry
          const isSimError =
            data.error.code === -32000 || // common Soroban simulation error code
            (typeof data.error.message === "string" &&
              (data.error.message.includes("simulation") ||
                data.error.message.includes("contract") ||
                data.error.message.includes("TransactionFailed") ||
                data.error.message.includes("HostError")));

          throw new RpcError(data.error.message || "RPC JSON-RPC Error", {
            code: data.error.code,
            isSimulationError: isSimError,
            url: currentUrl,
          });
        }

        // Remember the endpoint that worked so later requests start here.
        activeIndex = i;
        return data.result as T;
      } catch (err: unknown) {
        clearTimeout(timer);
        if (init?.signal) {
          init.signal.removeEventListener("abort", onExternalAbort);
        }

        // If explicitly caller-aborted, rethrow immediately
        if (init?.signal?.aborted) {
          throw err;
        }

        // If 4xx or simulation error, do not fail over
        if (err instanceof RpcError && ((err.status && err.status >= 400 && err.status < 500) || err.isSimulationError)) {
          throw err;
        }

        errors.push({ url: currentUrl, error: err });

        if (isLast) {
          // All URLs failed
          const message = `All RPC endpoints failed (${validatedUrls.length} total). Last error: ${
            err instanceof Error ? err.message : String(err)
          }`;
          throw new RpcError(message, {
            url: currentUrl,
            cause: errors,
          });
        }
        // Fail over to next URL
      }
    }

    throw new RpcError("All RPC endpoints failed");
  }

  return {
    urls: validatedUrls,
    /** The endpoint that currently receives requests first (last known healthy). */
    get activeUrl(): string {
      return validatedUrls[activeIndex];
    },
    request,
  };
}

// ---------------------------------------------------------------------------
// Failover-aware Soroban RPC entry point
// ---------------------------------------------------------------------------

/**
 * Returns the full ordered list of RPC URLs: [primary, ...fallbacks].
 * Reads from `config` lazily so it always reflects the runtime environment.
 */
function getRpcUrls(): string[] {
  const fallbacks = Array.isArray(config.rpcFallbacks) ? config.rpcFallbacks : [];
  return [config.rpc, ...fallbacks];
}

/**
 * Whether an error warrants failing over to the next endpoint:
 * - Network errors and timeouts → retry on fallback
 * - HTTP 5xx → retry on fallback
 * - HTTP 4xx → real client error, return immediately
 * - Simulation / contract errors → real answer, return immediately
 */
function isFailoverError(err: unknown): boolean {
  if (err instanceof RpcError) {
    // 4xx client errors are real answers
    if (err.status !== undefined && err.status >= 400 && err.status < 500) return false;
    // Simulation/contract errors are real answers
    if (err.isSimulationError) return false;
  }
  return true;
}

/** Sticky active-endpoint index shared for the lifetime of the module (session). */
let _activeIndex = 0;

/**
 * Returns the URL of the endpoint that most recently answered successfully.
 * Useful for diagnostics and logging.
 */
export function getActiveRpcUrl(): string {
  const urls = getRpcUrls();
  const idx = Math.min(_activeIndex, urls.length - 1);
  return urls[idx] ?? urls[0];
}

/** Resets the sticky endpoint back to the primary. Exposed for tests. */
export function resetActiveRpcIndex(): void {
  _activeIndex = 0;
}

function buildAttemptOrder(urlCount: number): number[] {
  const order = [_activeIndex];
  for (let i = 0; i < urlCount; i++) {
    if (i !== _activeIndex) order.push(i);
  }
  return order;
}

/**
 * Executes `op` against each RPC endpoint in sticky-failover order.
 *
 * - `idempotent: true`  → safe to retry on the next endpoint after a network/5xx error
 *   (reads: simulateTransaction, getEvents, getLatestLedger, getAccount,
 *   getTransaction, getLedgerEntries, getHealth, getNetwork).
 * - `idempotent: false` → `sendTransaction` is NOT retried after the request
 *   may have reached the first endpoint (prevents double-submit).
 *
 * Failover classification matches `createRpc`:
 * - Network errors, timeouts, HTTP 5xx → try the next endpoint (idempotent only)
 * - HTTP 4xx, simulation/contract errors → throw immediately
 */
export async function withRpcFailover<T>(
  op: (server: rpc.Server) => Promise<T>,
  options: { idempotent: boolean } = { idempotent: true }
): Promise<T> {
  const urls = getRpcUrls();
  if (urls.length === 0) {
    throw new RpcError("No RPC URLs configured");
  }

  const order = buildAttemptOrder(urls.length);
  const errors: Array<{ url: string; error: unknown }> = [];

  for (let attempt = 0; attempt < order.length; attempt++) {
    const i = order[attempt];
    const url = urls[i];
    const isLast = attempt === order.length - 1;

    const server = new rpc.Server(url, { allowHttp: url.startsWith("http://") });

    try {
      const result = await op(server);
      // Success: make this endpoint sticky.
      _activeIndex = i;
      return result;
    } catch (err: unknown) {
      // For non-idempotent ops (sendTransaction), never retry — the request
      // may have already reached the endpoint.
      if (!options.idempotent) {
        throw err;
      }

      // If this is a 4xx or simulation error, it is a real answer — do not failover.
      if (!isFailoverError(err)) {
        throw err;
      }

      errors.push({ url, error: err });

      if (isLast) {
        const message = `All RPC endpoints failed (${urls.length} total). Last error: ${
          err instanceof Error ? err.message : String(err)
        }`;
        throw new RpcError(message, { url, cause: errors });
      }
      // Otherwise, continue to next URL in order.
    }
  }

  throw new RpcError("All RPC endpoints failed");
}

/**
 * Returns a Proxy-based `rpc.Server` wrapper whose read methods go through
 * `withRpcFailover`. `sendTransaction` is explicitly excluded from failover to
 * prevent double-submission.
 *
 * Read methods that are proxied through failover:
 *   simulateTransaction, prepareTransaction, getEvents, getLatestLedger,
 *   getAccount, getTransaction, getLedgerEntries, getHealth, getNetwork
 *
 * Non-idempotent methods proxied WITHOUT retry:
 *   sendTransaction
 *
 * All other properties and methods are forwarded to the primary server as-is.
 */
export function getSorobanServer(): rpc.Server {
  const urls = getRpcUrls();
  const primaryUrl = urls[0] ?? "https://soroban-testnet.stellar.org";
  const primary = new rpc.Server(primaryUrl, { allowHttp: primaryUrl.startsWith("http://") });

  // Methods that are safe to retry on a different endpoint.
  const readMethods = new Set([
    "simulateTransaction",
    "prepareTransaction",
    "getEvents",
    "getLatestLedger",
    "getAccount",
    "getTransaction",
    "getLedgerEntries",
    "getHealth",
    "getNetwork",
  ]);

  // sendTransaction must NOT be retried — the request may have reached the node.
  const writeOnlyMethods = new Set(["sendTransaction"]);

  return new Proxy(primary, {
    get(target, prop) {
      const method = typeof prop === "string" ? prop : null;

      if (method && readMethods.has(method)) {
        return (...args: unknown[]) =>
          withRpcFailover(
            (server) => (server[prop as keyof rpc.Server] as (...a: unknown[]) => Promise<unknown>)(...args),
            { idempotent: true }
          );
      }

      if (method && writeOnlyMethods.has(method)) {
        return (...args: unknown[]) =>
          withRpcFailover(
            (server) => (server[prop as keyof rpc.Server] as (...a: unknown[]) => Promise<unknown>)(...args),
            { idempotent: false }
          );
      }

      const value = target[prop as keyof rpc.Server];
      if (typeof value === "function") {
        return value.bind(target);
      }
      return value;
    },
  });
}
