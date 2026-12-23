import { marketsCache, MARKETS_TTL } from "@/lib/api/cache";
import { fetchMarkets } from "@/lib/api/lending";
import { apiRateLimiter, getClientIp } from "@/lib/api/rate-limit";
import { errorResponse, jsonResponse, mapApiError, withRequestId } from "@/lib/api/response";
import {
  MARKETS_CACHE_CONTROL,
  MarketsResponseSchema,
  type MarketsResponse,
} from "@/lib/api/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withRequestId(async (request: Request, _context: unknown, requestId: string): Promise<Response> => {
  const rate = apiRateLimiter.check(getClientIp(request));
  if (!rate.allowed) {
    return errorResponse("RATE_LIMITED", "Too many requests", 429, {
      "Retry-After": String(rate.retryAfterSec),
    }, requestId);
  }

  try {
    const { value: snapshot, isStale } = await marketsCache.getOrLoadWithMeta(
      "markets",
      MARKETS_TTL,
      fetchMarkets,
    );

    const body: MarketsResponse = {
      markets: snapshot.markets.map((market) => ({
        symbol: market.symbol,
        name: market.name,
        supplyApy: market.supplyApy,
        borrowApy: market.borrowApy,
        utilizationBps: market.utilizationBps.toString(),
        supplyCap: market.supplyCap.toString(),
        borrowCap: market.borrowCap.toString(),
        oraclePrice: market.oraclePrice.toString(),
        ltvBps: market.ltvBps,
        liqThresholdBps: market.liqThresholdBps,
        active: market.active,
      })),
      fetchedAt: snapshot.fetchedAt,
    };

    let responseBody: MarketsResponse = body;
    if (process.env.NODE_ENV !== "production") {
      const parsed = MarketsResponseSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse(
          "UPSTREAM_ERROR",
          "Upstream market data failed validation",
          502,
          {},
          requestId,
        );
      }
      responseBody = parsed.data;
    }

    return jsonResponse(
      responseBody,
      200,
      MARKETS_CACHE_CONTROL,
      request,
      requestId,
      isStale ? { "X-Cache": "stale" } : undefined,
    );
  } catch (error) {
    return mapApiError(error, requestId);
  }
});
