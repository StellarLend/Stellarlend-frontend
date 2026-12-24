import createNextIntlPlugin from 'next-intl/plugin';
import withBundleAnalyzer from '@next/bundle-analyzer';
import { SECURITY_HEADERS } from './lib/security-headers.mjs';

const withNextIntl = createNextIntlPlugin();

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  /**
   * Static security headers applied to every route.
   *
   * These complement the nonce-based CSP set by middleware.ts:
   * - middleware handles the dynamic, per-request CSP for HTML pages
   * - headers() here handles static assets and provides belt-and-suspenders
   *   coverage for any route the middleware matcher misses
   */
  async headers() {
    return [
      {
        // Apply to all routes
        source: "/(.*)",
        headers: SECURITY_HEADERS.map(({ key, value }) => ({ key, value })),
      },
    ];
  },
};

// Named export so tests can inspect the static headers without the plugin wrappers.
export { nextConfig };

// Enable bundle analyzer when ANALYZE=true
const withAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
  openAnalyzer: false,
});

export default withAnalyzer(withNextIntl(nextConfig));
