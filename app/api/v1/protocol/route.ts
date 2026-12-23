import { protocolCache, PROTOCOL_TTL } from "@/lib/api/cache";
import { fetchProtocolMetrics } from "@/lib/api/lending";
import { jsonResponse, withRateLimit } from "@/lib/api/response";
import {
  PROTOCOL_CACHE_CONTROL,
  type ProtocolResponse,
} from "@/lib/api/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withRateLimit(async (request: Request, _context: unknown, requestId: string): Promise<Response> => {
  const { value: metrics, isStale } = await protocolCache.getOrLoadWithMeta(
    "protocol",
    PROTOCOL_TTL,
    fetchProtocolMetrics,
  );

  const body: ProtocolResponse = {
    totalSupply: metrics.totalSupply.toString(),
    totalBorrow: metrics.totalBorrow.toString(),
    utilizationBps: metrics.utilizationBps.toString(),
    ledger: metrics.ledger,
    fetchedAt: metrics.fetchedAt,
  };

  return jsonResponse(
    body,
    200,
    PROTOCOL_CACHE_CONTROL,
    request,
    requestId,
    isStale ? { "X-Cache": "stale" } : undefined,
  );
});
