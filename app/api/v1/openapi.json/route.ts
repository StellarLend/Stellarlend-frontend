import { OPENAPI_CACHE_CONTROL, openApiDocument } from "@/lib/api/openapi";
import { jsonResponse, withRequestId } from "@/lib/api/response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withRequestId(
  async (request: Request, _context: unknown, requestId: string): Promise<Response> => {
    return jsonResponse(openApiDocument, 200, OPENAPI_CACHE_CONTROL, request, requestId);
  },
);
