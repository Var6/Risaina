/** The cache tag on a celebration's public API reads; the dashboard actions expire it after each change. */
export function publicTag(slug: string): string {
  return `celebration:${slug}`;
}
