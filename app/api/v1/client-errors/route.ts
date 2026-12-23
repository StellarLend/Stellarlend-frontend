import { z } from "zod";
import { jsonResponse, withRateLimit } from "@/lib/api/response";
import { isSameOrigin } from "@/lib/api/origin";
import { errorResponse, jsonResponse, withRequestId } from "@/lib/api/response";
import { redactStellarIds, sanitizeContext } from "@/lib/report-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8192; // 8 KB cap
const MAX_NAME_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_STACK_LENGTH = 4000;
const MAX_CONTEXT_KEYS = 20;
const MAX_CONTEXT_KEY_LENGTH = 200;

const ClientErrorPayloadSchema = z.object({
  name: z.string().min(1).max(MAX_NAME_LENGTH),
  message: z.string().max(MAX_MESSAGE_LENGTH),
  stack: z.string().max(MAX_STACK_LENGTH).optional(),
  context: z
    .record(z.string().max(MAX_CONTEXT_KEY_LENGTH), z.unknown())
    .refine((ctx) => Object.keys(ctx).length <= MAX_CONTEXT_KEYS, {
      message: "Too many context keys",
    })
    .optional()
    .default({}),
  timestamp: z.string().max(100).optional(),
});

export const POST = withRateLimit(async (request: Request, _context: unknown, requestId: string): Promise<Response> => {
export const POST = withRequestId(async (request, _context, requestId): Promise<Response> => {
  if (!isSameOrigin(request)) {
    return errorResponse("FORBIDDEN", "Forbidden", 403, {}, requestId);
  }

    return errorResponse(
      "RATE_LIMITED",
      "Too many requests",
      429,
      { "Retry-After": String(rate.retryAfterSec) },
      requestId,
    );
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return errorResponse("PAYLOAD_TOO_LARGE", "Payload too large", 413, {}, requestId);
  }

  let bodyText = "";
  try {
    bodyText = await request.text();
  } catch {
    return errorResponse("INVALID_REQUEST", "Invalid request body", 400, {}, requestId);
  }

  if (Buffer.byteLength(bodyText, "utf8") > MAX_BODY_BYTES) {
    return errorResponse("PAYLOAD_TOO_LARGE", "Payload too large", 413, {}, requestId);
  }

  let json: unknown;
  try {
    json = JSON.parse(bodyText);
  } catch {
    return errorResponse("INVALID_REQUEST", "Invalid JSON", 400, {}, requestId);
  }

  const parsed = ClientErrorPayloadSchema.safeParse(json);
  if (!parsed.success) {
    return errorResponse("INVALID_REQUEST", "Invalid request payload", 400, {}, requestId);
  }

  const { name, message, stack, context, timestamp } = parsed.data;

  // Server-side re-sanitisation of addresses/secrets
  const sanitizedMessage = redactStellarIds(message);
  const sanitizedStack = stack ? redactStellarIds(stack) : undefined;
  const sanitizedCtx = sanitizeContext(context);

  const structuredLog = {
    type: "client_error",
    requestId,
    name,
    message: sanitizedMessage,
    stack: sanitizedStack,
    context: sanitizedCtx,
    timestamp: timestamp ?? new Date().toISOString(),
  };

  // Structured single line log
  console.error(JSON.stringify(structuredLog));

  return jsonResponse({ received: true }, 200, "no-store", request, requestId);
});
