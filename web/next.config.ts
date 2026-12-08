import type { NextConfig } from 'next';

const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.risaina.app';

/**
 * Framing (stage 10): every page sends `X-Frame-Options: DENY`, except the embed widget `/{slug}/embed`, which other
 * websites may show in an iframe (`Content-Security-Policy: frame-ancestors *`, no X-Frame-Options). The two
 * patterns are built from one slug pattern so every path gets exactly one of them (tests/embed.test.ts checks).
 * The site's own sections are never a slug, so `/dashboard/embed` or `/join/embed` can't be framed.
 */
const NOT_A_SLUG = ['api', 'auth', 'dashboard', 'i', 'join', 'signin', 'signup', 'legal', 'assets', 'templates', '_next'];
const EMBED_SLUG = `(?!(?:${NOT_A_SLUG.join('|')})(?:/|$))[^/]+`;
/** `/{slug}/embed` (and a trailing slash). */
export const EMBED_SOURCE = `/:slug(${EMBED_SLUG})/embed`;
/** Every other path, the home page included. */
export const NOT_EMBED_SOURCE = `/:path((?!${EMBED_SLUG}/embed/?$).*)`;

const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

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
      { source: '/:path*', headers: SECURITY_HEADERS },
      { source: NOT_EMBED_SOURCE, headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
      {
        // The embed widget (stage 10): any website may frame it. Public data only, no cookies; never indexed.
        source: EMBED_SOURCE,
        headers: [
          { key: 'Content-Security-Policy', value: 'frame-ancestors *' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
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
      {
        // The owner's preview of a site (stage 4): their own data, possibly an unpublished draft.
        source: '/dashboard/:id/preview',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'private, no-store' },
        ],
      },
      {
        // The "Coming soon" design previews (stage 11): sample data only, built once and cached; never indexed.
        source: '/templates/:id',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
      {
        // Personal invitation links carry their token in the address: never send it on as a referrer,
        // never index or cache the page. Listed last, so it overrides the site-wide Referrer-Policy.
        source: '/i/:token*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'private, no-store' },
        ],
      },
    ];
  },
};

export default nextConfig;
