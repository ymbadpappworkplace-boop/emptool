// Pages get a strict, per-request nonce Content-Security-Policy from proxy.js.
// API responses are JSON and never render, so their policy allows nothing at all.
const apiCsp = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// Security headers applied to every response.
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=(), display-capture=(), browsing-topics=(), interest-cohort=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'Origin-Agent-Cluster', value: '?1' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  // An internal tool: keep the sign-in page and everything else out of search engines.
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

module.exports = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The app has no <Image>, so the image optimizer (the target of several Next.js advisories) stays off.
  images: { unoptimized: true },
  // No source maps in the browser: they would publish the original source.
  productionBrowserSourceMaps: false,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Personal data: never cache.
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }, { key: 'Content-Security-Policy', value: apiCsp }] },
    ];
  },
};
