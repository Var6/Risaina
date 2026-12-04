/**
 * A link to /privacy, /terms or /delete-account. These are static HTML files (public/legal) reached through
 * rewrites in next.config.ts, not app routes, so they need a full page load rather than <Link>.
 */
export function LegalLink({ href, children }: { href: '/privacy' | '/terms' | '/delete-account'; children: React.ReactNode }) {
  return <a href={href}>{children}</a>;
}
