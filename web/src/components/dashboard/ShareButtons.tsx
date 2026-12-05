'use client';

import { useSyncExternalStore } from 'react';
import { whatsappShareUrl } from '@/lib/join';
import { CopyButton } from './CopyButton';

const noop = () => () => {};

/** Copy, WhatsApp, and the phone's own share sheet where the browser has one. */
export function ShareButtons({ url, text, title, copyLabel }: { url: string; text: string; title: string; copyLabel?: string }) {
  // Known only in the browser; the server renders without the share-sheet button.
  const canShare = useSyncExternalStore(
    noop,
    () => typeof navigator !== 'undefined' && typeof navigator.share === 'function',
    () => false,
  );

  async function share() {
    try {
      await navigator.share({ title, text, url });
    } catch {
      // Closing the share sheet is not an error.
    }
  }

  return (
    <div className="row" style={{ gap: 8 }}>
      <CopyButton text={url} label={copyLabel} />
      <a className="btn btn-secondary btn-small" href={whatsappShareUrl(text)} target="_blank" rel="noopener noreferrer">
        WhatsApp<span className="visually-hidden"> (opens in a new tab)</span>
      </a>
      {canShare ? (
        <button type="button" className="btn btn-secondary btn-small" onClick={share}>
          Share…
        </button>
      ) : null}
    </div>
  );
}
