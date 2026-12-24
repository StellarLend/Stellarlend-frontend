import { rpc } from "@stellar/stellar-sdk";
import packageJson from "@/package.json";
import { config } from "@/lib/config";
import {
  checkApiRateLimit,
  rateLimitHeaders,
} from "@/lib/api/rate-limit";
import {
  errorResponse,
  jsonResponse,
  withRequestId,
} from "@/lib/api/response";
import type { HealthResponse } from "@/lib/api/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPC_TIMEOUT_MS = 2000;

async function probeLatestLedger(): Promise<number> {
  const server = new rpc.Server(config.rpc);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      server.getLatestLedger(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error("Soroban RPC health check timed out");
          error.name = "TimeoutError";
          reject(error);
        }, RPC_TIMEOUT_MS);
      }),
    ]);
    if (!Number.isSafeInteger(result.sequence) || result.sequence < 0) {
      throw new TypeError("Soroban RPC returned an invalid ledger sequence");
    }
    return result.sequence;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export const GET = withRequestId(async (
  request: Request,
  _context: unknown,
  requestId: string,
): Promise<Response> => {
  const deep = new URL(request.url).searchParams.get("deep") === "1";
  const version = process.env.VERCEL_GIT_COMMIT_SHA || packageJson.version;
  const configCheck = {
    ok: Boolean(config.rpc && config.networkPassphrase),
  };

  if (!deep) {
    const body: HealthResponse = {
      status: configCheck.ok ? "ok" : "degraded",
      version,
      checks: {
        config: configCheck,
        rpc: { ok: true },
      },
    };
    return jsonResponse(body, 200, "no-store", request, requestId);
  }

  const rate = checkApiRateLimit(request);
  const rateHeaders = rateLimitHeaders(rate);
  if (!rate.allowed) {
    return errorResponse(
      "RATE_LIMITED",
      "Too many requests",
      429,
      { ...rateHeaders, "Retry-After": String(rate.retryAfterSec) },
      requestId,
    );
  }

  try {
    const latestLedger = await probeLatestLedger();
    const body: HealthResponse = {
      status: configCheck.ok ? "ok" : "degraded",
      version,
      checks: {
        config: configCheck,
        rpc: { ok: true, latestLedger },
      },
    };
    return jsonResponse(body, 200, "no-store", request, requestId, rateHeaders);
  } catch (error) {
    const body: HealthResponse = {
      status: "degraded",
      version,
      checks: {
        config: configCheck,
        rpc: {
          ok: false,
          error: error instanceof Error ? error.name : "Error",
        },
      },
    };
    return jsonResponse(body, 503, "no-store", request, requestId, rateHeaders);
  }
});
