import { getSiteUrl } from "@/lib/site";

function toOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * Allows same-origin browser requests and non-browser requests that send no
 * fetch metadata, while rejecting cross-origin origins and fetch sites.
 */
export function isSameOrigin(request: Request): boolean {
  const allowedOrigins = new Set<string>();
  const requestOrigin = toOrigin(request.url);
  if (requestOrigin) allowedOrigins.add(requestOrigin);
  try {
    const siteOrigin = toOrigin(getSiteUrl());
    if (siteOrigin) allowedOrigins.add(siteOrigin);
  } catch {
    // Invalid site URL config should not turn every report into a 403.
  }

  const origin = request.headers.get("origin");
  if (origin !== null) {
    const normalized = toOrigin(origin);
    if (!normalized || !allowedOrigins.has(normalized)) return false;
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite.trim().toLowerCase() !== "same-origin") {
    return false;
  }

  return true;
}
