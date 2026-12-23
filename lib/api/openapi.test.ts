// @vitest-environment node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { GET } from "@/app/api/v1/openapi.json/route";
import {
  OPENAPI_CACHE_CONTROL,
  buildOpenApiDocument,
  openApiDocument,
} from "./openapi";
import { checkApiRateLimit, resetApiRateLimiter } from "./rate-limit";
import {
  ApiErrorBodySchema,
  DecimalStringSchema,
  PositionResponseSchema,
  ProtocolResponseSchema,
} from "./schema";

const SNAPSHOT_PATH = fileURLToPath(new URL("./openapi.snapshot.json", import.meta.url));

afterEach(() => {
  resetApiRateLimiter();
});

describe("OpenAPI document", () => {
  it("targets OpenAPI 3.1.0", () => {
    expect(openApiDocument.openapi).toBe("3.1.0");
  });

  it("describes the public read paths with an address parameter pattern", () => {
    expect(Object.keys(openApiDocument.paths)).toEqual([
      "/api/v1/protocol",
      "/api/v1/positions/{address}",
      "/api/v1/markets",
    ]);

    const positionParameters =
      openApiDocument.paths["/api/v1/positions/{address}"].get.parameters;
    const addressParameter = positionParameters.find(
      (parameter) => parameter.name === "address" && parameter.in === "path",
    );
    expect(addressParameter?.required).toBe(true);
    expect(addressParameter?.schema).toEqual({
      type: "string",
      pattern: "^G[A-Z2-7]{55}$",
      examples: ["GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH"],
    });
  });

  it("describes success, conditional, client error, rate limit, and upstream responses with headers", () => {
    for (const path of Object.keys(openApiDocument.paths)) {
      const responses = openApiDocument.paths[path].get.responses;

      expect(responses["200"].headers?.ETag).toBeDefined();
      expect(responses["200"].headers?.["x-request-id"]).toBeDefined();
      expect(responses["304"].headers?.ETag).toBeDefined();
      expect(responses["304"].headers?.["If-None-Match"]).toBeUndefined();
      expect(responses["429"].headers?.["Retry-After"]).toBeDefined();
      expect(responses["502"].content?.["application/json"]?.schema).toEqual({
        $ref: "#/components/schemas/ApiErrorBody",
      });
      expect(responses["503"].content?.["application/json"]?.schema).toEqual({
        $ref: "#/components/schemas/ApiErrorBody",
      });
    }

    const positionResponses =
      openApiDocument.paths["/api/v1/positions/{address}"].get.responses;
    expect(positionResponses["400"].content?.["application/json"]?.schema).toEqual({
      $ref: "#/components/schemas/ApiErrorBody",
    });

    expect(openApiDocument.components.parameters["If-None-Match"]).toMatchObject({
      name: "If-None-Match",
      in: "header",
    });
    expect(openApiDocument.components.parameters["x-request-id"]).toMatchObject({
      name: "x-request-id",
      in: "header",
    });
  });

  it("generates component schemas from the zod schemas", () => {
    const { schemas } = openApiDocument.components;

    expect(schemas.DecimalString).toEqual(z.toJSONSchema(DecimalStringSchema));
    expect(schemas.ApiErrorBody).toEqual(z.toJSONSchema(ApiErrorBodySchema));
    expect(schemas.ProtocolResponse).toEqual(z.toJSONSchema(ProtocolResponseSchema));
    expect(schemas.PositionResponse).toEqual(z.toJSONSchema(PositionResponseSchema));
  });

  it("matches the checked-in snapshot", () => {
    const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
    expect(openApiDocument).toEqual(snapshot);
    expect(buildOpenApiDocument()).toEqual(snapshot);
  });
});

describe("GET /api/v1/openapi.json", () => {
  it("serves the document with long-lived public caching and without rate limiting", async () => {
    const ip = "203.0.113.250";
    const request = new Request("http://localhost/api/v1/openapi.json", {
      headers: { "x-forwarded-for": ip, "x-request-id": "openapi-test-request" },
    });

    for (let index = 0; index < 200; index += 1) {
      checkApiRateLimit(request);
    }
    expect(checkApiRateLimit(request).allowed).toBe(false);

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(OPENAPI_CACHE_CONTROL);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(response.headers.get("ETag")).toBeTruthy();
    expect(response.headers.get("x-request-id")).toBe("openapi-test-request");
    await expect(response.json()).resolves.toEqual(openApiDocument);
  });
});
