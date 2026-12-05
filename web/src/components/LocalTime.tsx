'use client';

/**
 * A moment shown in the visitor's own time zone and language ("5 Dec, 7:40 pm"). The server renders it in
 * its zone and the browser corrects it, so the text may differ between the two: that is expected.
 */
export function LocalTime({ iso, className }: { iso: string; className?: string }) {
  const date = new Date(iso);
  const text = Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      }).format(date);
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {text}
    </time>
  );
}
