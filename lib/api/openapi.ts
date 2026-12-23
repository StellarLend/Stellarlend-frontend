import { z } from "zod";
import {
  ApiErrorBodySchema,
  ApiErrorCodeSchema,
  DecimalStringSchema,
  PositionResponseSchema,
  ProtocolResponseSchema,
} from "./schema";

export const OPENAPI_CACHE_CONTROL = "public, max-age=3600";

type SchemaObject = Record<string, unknown>;

export interface OpenApiResponse {
  description: string;
  headers?: Record<string, SchemaObject>;
  content?: {
    "application/json"?: {
      schema?: SchemaObject;
    };
  };
}

export interface OpenApiOperation {
  operationId: string;
  summary: string;
  description: string;
  tags: string[];
  parameters: SchemaObject[];
  responses: Record<string, OpenApiResponse>;
}

export interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: { url: string; description: string }[];
  tags: { name: string; description: string }[];
  paths: Record<string, { get: OpenApiOperation }>;
  components: {
    schemas: Record<string, SchemaObject>;
    parameters: Record<string, SchemaObject>;
  };
}

const MarketSchema = z.object({
  symbol: z.string(),
  name: z.string(),
  supplyApy: z.number(),
  borrowApy: z.number(),
  utilizationBps: DecimalStringSchema,
  supplyCap: DecimalStringSchema,
  borrowCap: DecimalStringSchema,
  oraclePrice: DecimalStringSchema,
  ltvBps: z.number(),
  liqThresholdBps: z.number(),
  active: z.boolean(),
});

const MarketsResponseSchema = z.object({
  markets: z.array(MarketSchema),
  fetchedAt: z.iso.datetime(),
});

function toComponentSchema(schema: z.ZodType): SchemaObject {
  return z.toJSONSchema(schema) as unknown as SchemaObject;
}

function cacheControlHeader(description: string): SchemaObject {
  return {
    description,
    schema: { type: "string" },
  };
}

function etagHeader(): SchemaObject {
  return {
    description:
      "Weak ETag validator for the response body. Send this value in `If-None-Match` to enable conditional requests.",
    schema: { type: "string", pattern: '^W/"[0-9a-f]{16}"$' },
  };
}

function requestIdHeader(): SchemaObject {
  return {
    description:
      "Request correlation identifier. A valid incoming `x-request-id` is echoed; otherwise a UUID is generated.",
    schema: { type: "string", minLength: 8, maxLength: 64, pattern: "^[A-Za-z0-9-]{8,64}$" },
  };
}

function successResponse(
  description: string,
  schemaRef: string,
  cacheDescription: string,
): OpenApiResponse {
  return {
    description,
    headers: {
      "Cache-Control": cacheControlHeader(cacheDescription),
      ETag: etagHeader(),
      "x-request-id": requestIdHeader(),
      "X-Cache": {
        description:
          "Set to `stale` when the response was served from a stale cache entry after an upstream failure.",
        schema: { type: "string", enum: ["stale"] },
      },
    },
    content: {
      "application/json": { schema: { $ref: schemaRef } },
    },
  };
}

function notModifiedResponse(): OpenApiResponse {
  return {
    description:
      "Not Modified. Returned when the `If-None-Match` request header matches the current weak ETag.",
    headers: {
      "Cache-Control": cacheControlHeader("Same cache policy as the corresponding 200 response."),
      ETag: etagHeader(),
      "x-request-id": requestIdHeader(),
    },
  };
}

function errorResponse(description: string, withRetryAfter = false): OpenApiResponse {
  const headers: Record<string, SchemaObject> = {
    "Cache-Control": {
      description: "Error responses are never cached (`no-store`).",
      schema: { type: "string", enum: ["no-store"] },
    },
    "x-request-id": requestIdHeader(),
  };

  if (withRetryAfter) {
    headers["Retry-After"] = {
      description: "Whole seconds to wait before retrying the request.",
      schema: { type: "string", pattern: "^\\d+$" },
    };
  }

  return {
    description,
    headers,
    content: {
      "application/json": { schema: { $ref: "#/components/schemas/ApiErrorBody" } },
    },
  };
}

const commonParameters: SchemaObject[] = [
  { $ref: "#/components/parameters/If-None-Match" },
  { $ref: "#/components/parameters/x-request-id" },
];

export function buildOpenApiDocument(): OpenApiDocument {
  return {
    openapi: "3.1.0",
    info: {
      title: "StellarLend Public Read API",
      version: "1.0.0",
      description:
        "Read-only, rate-limited JSON endpoints for StellarLend protocol state. Responses include weak ETag validators supporting conditional GETs via If-None-Match (304 Not Modified) and x-request-id headers for tracing. All i128 values are encoded as decimal strings.",
    },
    servers: [{ url: "/", description: "Current origin" }],
    tags: [
      {
        name: "Public",
        description: "Public read endpoints for protocol metrics, positions, and markets.",
      },
    ],
    paths: {
      "/api/v1/protocol": {
        get: {
          operationId: "getProtocol",
          summary: "Get protocol-wide metrics",
          description:
            "Returns protocol-wide supply, borrow, utilization, and ledger information from the in-memory TTL cache.",
          tags: ["Public"],
          parameters: [...commonParameters],
          responses: {
            "200": successResponse(
              "Protocol metrics.",
              "#/components/schemas/ProtocolResponse",
              "Cached for 15 seconds at the edge with stale-while-revalidate.",
            ),
            "304": notModifiedResponse(),
            "429": errorResponse(
              "Too Many Requests. The per-client rate limit has been exhausted.",
              true,
            ),
            "500": errorResponse("Internal Server Error. An unexpected error occurred."),
            "502": errorResponse("Bad Gateway. Failed to read from Soroban RPC."),
            "503": errorResponse("Service Unavailable. The lending contract is not configured."),
          },
        },
      },
      "/api/v1/positions/{address}": {
        get: {
          operationId: "getPosition",
          summary: "Get a position by Stellar address",
          description:
            "Returns collateral, debt, and health factor for a Stellar G-address from the in-memory TTL cache.",
          tags: ["Public"],
          parameters: [
            {
              name: "address",
              in: "path",
              required: true,
              description: "Stellar ed25519 public key (G-address) of the account.",
              schema: {
                type: "string",
                pattern: "^G[A-Z2-7]{55}$",
                examples: ["GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH"],
              },
            },
            ...commonParameters,
          ],
          responses: {
            "200": successResponse(
              "Position summary.",
              "#/components/schemas/PositionResponse",
              "Cached for 10 seconds at the edge with stale-while-revalidate.",
            ),
            "304": notModifiedResponse(),
            "400": errorResponse("Bad Request. The address is not a valid Stellar G-address."),
            "429": errorResponse(
              "Too Many Requests. The per-client rate limit has been exhausted.",
              true,
            ),
            "500": errorResponse("Internal Server Error. An unexpected error occurred."),
            "502": errorResponse("Bad Gateway. Failed to read from Soroban RPC."),
            "503": errorResponse("Service Unavailable. The lending contract is not configured."),
          },
        },
      },
      "/api/v1/markets": {
        get: {
          operationId: "getMarkets",
          summary: "Get market snapshots",
          description:
            "Returns per-market supply and borrow APY, utilization, caps, oracle price, LTV, liquidation threshold, and active status.",
          tags: ["Public"],
          parameters: [...commonParameters],
          responses: {
            "200": successResponse(
              "Market snapshots.",
              "#/components/schemas/MarketsResponse",
              "Cached for 15 seconds at the edge with stale-while-revalidate.",
            ),
            "304": notModifiedResponse(),
            "429": errorResponse(
              "Too Many Requests. The per-client rate limit has been exhausted.",
              true,
            ),
            "500": errorResponse("Internal Server Error. An unexpected error occurred."),
            "502": errorResponse("Bad Gateway. Failed to read from Soroban RPC."),
            "503": errorResponse("Service Unavailable. The lending contract is not configured."),
          },
        },
      },
    },
    components: {
      schemas: {
        DecimalString: toComponentSchema(DecimalStringSchema),
        ApiErrorCode: toComponentSchema(ApiErrorCodeSchema),
        ApiErrorBody: toComponentSchema(ApiErrorBodySchema),
        ProtocolResponse: toComponentSchema(ProtocolResponseSchema),
        PositionResponse: toComponentSchema(PositionResponseSchema),
        MarketsResponse: toComponentSchema(MarketsResponseSchema),
      },
      parameters: {
        "If-None-Match": {
          name: "If-None-Match",
          in: "header",
          required: false,
          description:
            "Weak ETag from a previous response. Returns 304 Not Modified when it matches.",
          schema: { type: "string" },
        },
        "x-request-id": {
          name: "x-request-id",
          in: "header",
          required: false,
          description:
            "Optional correlation identifier. Must match `^[A-Za-z0-9-]{8,64}$` to be echoed; otherwise a UUID is generated.",
          schema: { type: "string", minLength: 8, maxLength: 64, pattern: "^[A-Za-z0-9-]{8,64}$" },
        },
      },
    },
  };
}

export const openApiDocument = buildOpenApiDocument();
