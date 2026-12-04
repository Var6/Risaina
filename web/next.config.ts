import type { NextConfig } from 'next';

const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.risaina.app';

const nextConfig: NextConfig = {
  // The classic caching model (no Cache Components): public celebration pages use `revalidate` ISR and the
  // signed-in dashboard renders per request. See README "Caching".
  poweredByHeader: false,
  async redirects() {
    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www.risaina.app' }],
        destination: 'https://risaina.app/:path*',
        permanent: true,
      },
      { source: '/play', destination: PLAY_URL, permanent: false },
      { source: '/login', destination: '/signin', permanent: false },
      { source: '/register', destination: '/signup', permanent: false },
    ];
  },
  async rewrites() {
    // afterFiles rewrites run before dynamic routes, so these never reach /[slug].
    return [
      { source: '/privacy', destination: '/legal/privacy.html' },
      { source: '/terms', destination: '/legal/terms.html' },
      { source: '/delete-account', destination: '/legal/delete-account.html' },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        source: '/.well-known/assetlinks.json',
        headers: [{ key: 'Content-Type', value: 'application/json' }],
      },
      {
        source: '/assets/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }],
      },
      {
        source: '/legal/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=3600' }],
      },
    ];
  },
};

export default nextConfig;
