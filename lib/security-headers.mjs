/**
 * Static security headers shared by next.config.mjs and middleware.ts.
 *
 * Kept as plain ESM so next.config.mjs can import it without TypeScript.
 * The nonce-based Content-Security-Policy is request-specific and is added
 * separately by middleware.ts.
 */
export const SECURITY_HEADERS = Object.freeze([
  {
    // HTTP Strict Transport Security — 2 years, include subdomains, preload-eligible
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    // Prevent MIME-type sniffing
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    // Belt-and-suspenders anti-framing (complements CSP frame-ancestors)
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    // Limit referrer information sent on navigation
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    // Deny all browser APIs this dapp does not use
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  {
    // Disable DNS prefetching of links on the page to reduce
    // information leakage and improve privacy
    key: "X-DNS-Prefetch-Control",
    value: "off",
  },
  {
    // Isolate browsing context group while allowing popups (e.g. Albedo/xBull wallets)
    // to communicate back via window.opener / postMessage
    key: "Cross-Origin-Opener-Policy",
    value: "same-origin-allow-popups",
  },
  {
    // Prevent cross-origin documents from loading this app's resources
    key: "Cross-Origin-Resource-Policy",
    value: "same-origin",
  },
].map((header) => Object.freeze(header)));
