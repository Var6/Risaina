'use client';

import { useId, useMemo, useState, useSyncExternalStore } from 'react';
import { CopyButton } from '@/components/dashboard/CopyButton';
import type { InvitationShare } from '@/lib/invitation';
import { qrMatrix } from '@/lib/qr';
import { whatsappShareUrl } from '@/lib/share';
import styles from './public.module.css';

const noop = () => () => {};

/**
 * Copy link, WhatsApp, the phone's share sheet (where the browser has one) and a QR code drawn on the device.
 * Part of the page around the template, so every template gets it.
 */
export function ShareBar({ share, heading = 'Share this invitation' }: { share: InvitationShare; heading?: string }) {
  const id = useId();
  const [showQr, setShowQr] = useState(false);
  const canShare = useSyncExternalStore(
    noop,
    () => typeof navigator !== 'undefined' && typeof navigator.share === 'function',
    () => false,
  );

  async function openShareSheet() {
    try {
      await navigator.share({ title: share.title, text: share.text, url: share.url });
    } catch {
      // Closing the share sheet is not an error.
    }
  }

  return (
    <section className={styles.share} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.shareTitle}>
        {heading}
      </h2>
      <div className={styles.shareButtons}>
        <CopyButton text={share.url} />
        <a className="btn btn-secondary btn-small" href={whatsappShareUrl(share.text)} target="_blank" rel="noopener noreferrer">
          WhatsApp<span className="visually-hidden"> (opens in a new tab)</span>
        </a>
        {canShare ? (
          <button type="button" className="btn btn-secondary btn-small" onClick={openShareSheet}>
            Share…
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-secondary btn-small"
          aria-expanded={showQr}
          aria-controls={`${id}-qr`}
          onClick={() => setShowQr((v) => !v)}
        >
          {showQr ? 'Hide QR code' : 'QR code'}
        </button>
      </div>
      <div id={`${id}-qr`} hidden={!showQr}>
        {showQr ? <QrCode url={share.url} /> : null}
      </div>
    </section>
  );
}

function QrCode({ url }: { url: string }) {
  const { svg, dataUrl } = useMemo(() => {
    const { size, path } = qrMatrix(url);
    const box = size + 8;
    const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${box} ${box}" shape-rendering="crispEdges"><rect x="-4" y="-4" width="${box}" height="${box}" fill="#ffffff"/><path d="${path}" fill="#1b111b"/></svg>`;
    return { svg: { box, path }, dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}` };
  }, [url]);

  return (
    <figure className={styles.qr}>
      <svg
        viewBox={`-4 -4 ${svg.box} ${svg.box}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={`QR code for ${url.replace(/^https?:\/\//, '')}`}
        className={styles.qrImage}
      >
        <rect x={-4} y={-4} width={svg.box} height={svg.box} fill="#ffffff" />
        <path d={svg.path} fill="#1b111b" />
      </svg>
      <figcaption className="hint">Scan with a phone camera to open the invitation. Handy for printed cards.</figcaption>
      <a className="btn btn-ghost btn-small" href={dataUrl} download="invitation-qr.svg">
        Save QR image
      </a>
    </figure>
  );
}
