// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/v1/client-errors/route";
import { resetApiRateLimiter } from "./rate-limit";
import { resetApiRateLimiter } from "./rate-limit";
import { ApiErrorBodySchema } from "./schema";

function errorRequest(
  body: string,
  headers: Record<string, string> = {},
  ip = "203.0.113.50",
): Request {
  return new Request("http://localhost/api/v1/client-errors", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
      ...headers,
    },
    body,
  });
}

describe("/api/v1/client-errors route", () => {
  beforeEach(() => {
    resetApiRateLimiter();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects oversize body with a 413 error envelope", async () => {
    const hugeMessage = "A".repeat(9000); // > 8 KB
    const res = await POST(
      errorRequest(JSON.stringify({ name: "HugeError", message: hugeMessage })),
    );

    expect(res.status).toBe(413);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("120");
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("119");
    expect(res.headers.get("X-RateLimit-Reset")).toBeTruthy();
    const body = ApiErrorBodySchema.parse(await res.json());
    expect(body.error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("redacts G-address in message and logs the request id", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const address = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

    const req = errorRequest(
      JSON.stringify({
        name: "TestLeak",
        message: `Failed account ${address}`,
      }),
      { "x-request-id": "req-test-12345678" },
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(consoleSpy).toHaveBeenCalledTimes(1);

    const logged = consoleSpy.mock.calls[0][0];
    expect(logged).not.toContain(address);
    expect(logged).toContain("GA5Z...KZVN");
    expect(JSON.parse(logged).requestId).toBe("req-test-12345678");
  });

  it("rejects cross-origin Origin headers with 403 FORBIDDEN", async () => {
    const res = await POST(
      errorRequest(
        JSON.stringify({ name: "Evil", message: "spam" }),
        { Origin: "https://evil.test" },
      ),
    );

    expect(res.status).toBe(403);
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(ApiErrorBodySchema.parse(await res.json()).error.code).toBe("FORBIDDEN");
  });

  it("rejects cross-site Sec-Fetch-Site with 403 FORBIDDEN", async () => {
    const res = await POST(
      errorRequest(
        JSON.stringify({ name: "Evil", message: "spam" }),
        { "Sec-Fetch-Site": "cross-site" },
      ),
    );

    expect(res.status).toBe(403);
    expect(ApiErrorBodySchema.parse(await res.json()).error.code).toBe("FORBIDDEN");
  });

  it("accepts same-origin Origin and returns the request id", async () => {
    const res = await POST(
      errorRequest(
        JSON.stringify({ name: "SameOrigin", message: "ok" }),
        { Origin: "http://localhost", "Sec-Fetch-Site": "same-origin" },
      ),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(await res.json()).toEqual({ received: true });
  });

  it("returns 400 INVALID_REQUEST for invalid JSON without schema details", async () => {
    const res = await POST(errorRequest("{not json"));

    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toContain("issues");
    expect(ApiErrorBodySchema.parse(JSON.parse(text)).error.code).toBe("INVALID_REQUEST");
  });

  it("rejects a 3000-char message with 400 INVALID_REQUEST and no issues", async () => {
    const res = await POST(
      errorRequest(JSON.stringify({ name: "LongError", message: "A".repeat(3000) })),
    );

    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toContain("issues");
    expect(ApiErrorBodySchema.parse(JSON.parse(text)).error.code).toBe("INVALID_REQUEST");
  });

  it("enforces name, stack, and context key limits", async () => {
    const longName = await POST(
      errorRequest(JSON.stringify({ name: "N".repeat(201), message: "ok" })),
    );
    expect(longName.status).toBe(400);

    const longStack = await POST(
      errorRequest(
        JSON.stringify({ name: "Err", message: "ok", stack: "S".repeat(4001) }),
      ),
    );
    expect(longStack.status).toBe(400);

    const context = Object.fromEntries(
      Array.from({ length: 21 }, (_, index) => [`key${index}`, "value"]),
    );
    const tooManyKeys = await POST(
      errorRequest(JSON.stringify({ name: "Err", message: "ok", context })),
    );
    expect(tooManyKeys.status).toBe(400);

    const twentyKeys = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [`key${index}`, "value"]),
    );
    const atLimit = await POST(
      errorRequest(JSON.stringify({ name: "Err", message: "ok", context: twentyKeys })),
    );
    expect(atLimit.status).toBe(200);
  });
});
