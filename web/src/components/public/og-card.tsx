import { ImageResponse } from 'next/og';

/**
 * The Open Graph card WhatsApp and others show for an invitation link: the couple's names and the date.
 * Drawn with next/og's bundled font and no emoji (emoji would be fetched from a network service).
 */
export const OG_SIZE = { width: 1200, height: 630 };

const PLUM = '#1b111b';
const WINE = '#51263d';
const BLUSH = '#e6bfcb';
const IVORY = '#fff8f2';
const CHAMPAGNE = '#cdb38a';

export function invitationCard({ over, names, line1, line2 }: { over: string; names: string; line1?: string | null; line2?: string | null }) {
  const nameSize = names.length > 34 ? 64 : names.length > 22 ? 84 : 104;
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '64px 80px',
          background: `linear-gradient(160deg, ${WINE} 0%, ${PLUM} 75%)`,
          color: IVORY,
          textAlign: 'center',
        }}
      >
        <div style={{ display: 'flex', fontSize: 28, letterSpacing: 8, textTransform: 'uppercase', color: CHAMPAGNE }}>{over}</div>
        <div style={{ display: 'flex', marginTop: 28, fontSize: nameSize, lineHeight: 1.05, color: BLUSH, maxWidth: 1040 }}>{names}</div>
        <div style={{ display: 'flex', width: 160, height: 2, marginTop: 36, background: CHAMPAGNE }} />
        {line1 ? <div style={{ display: 'flex', marginTop: 32, fontSize: 40 }}>{line1}</div> : null}
        {line2 ? <div style={{ display: 'flex', marginTop: 12, fontSize: 30, color: '#bba7b6' }}>{line2}</div> : null}
      </div>
    ),
    OG_SIZE,
  );
}

/** For a link that has nothing published behind it: a plain Risaina card. */
export function fallbackCard() {
  return invitationCard({ over: 'Risaina', names: 'You’re invited', line1: null, line2: null });
}
