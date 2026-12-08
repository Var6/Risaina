'use client';

import { useId, useMemo, useState } from 'react';
import { EMBED_THEMES, type EmbedTheme, embedUrl, iframeSnippet, qrFileName, qrPngScale, qrSvgMarkup } from '@/lib/embed';
import { whatsappShareUrl } from '@/lib/join';
import { qrMatrix } from '@/lib/qr';
import { CopyButton } from './CopyButton';
import styles from '@/components/dashboard/photos/photos.module.css';

const THEME_LABELS: Record<EmbedTheme, string> = { auto: 'Follows the visitor’s setting', light: 'Light', dark: 'Dark' };

function download(href: string, name: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Share and embed (stage 10): the site link, the WhatsApp message, the code for a small invitation card on another
 * website, and a QR code to print on cards (PNG or SVG, drawn on this device). Reuses the copy and WhatsApp buttons of
 * the rest of the dashboard.
 */
export function SharePanel({
  site,
  slug,
  names,
  message,
  published,
  events,
}: {
  site: string;
  slug: string;
  names: { a: string; b: string };
  /** The WhatsApp message, with the link in it. */
  message: string;
  published: boolean;
  events: Array<{ slug: string; title: string }>;
}) {
  const id = useId();
  const url = `${site.replace(/\/+$/, '')}/${slug}`;
  const [theme, setTheme] = useState<EmbedTheme>('auto');
  const [event, setEvent] = useState('');
  const [qrError, setQrError] = useState<string | null>(null);
  const snippet = iframeSnippet({ site, slug, names, event: event || null, theme });
  const widget = embedUrl(site, slug, { event: event || null, theme });
  const qr = useMemo(() => qrMatrix(url), [url]);
  const svgMarkup = useMemo(() => qrSvgMarkup(url), [url]);

  function downloadSvg() {
    download(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`, qrFileName(slug, 'svg'));
  }

  function downloadPng() {
    setQrError(null);
    const scale = qrPngScale(qr.size);
    const box = qr.size + 8;
    const canvas = document.createElement('canvas');
    canvas.width = box * scale;
    canvas.height = box * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setQrError('Your browser couldn’t draw the picture. Try the SVG instead.');
      return;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#1b111b';
    for (let row = 0; row < qr.size; row++) {
      for (let col = 0; col < qr.size; col++) {
        if (qr.isDark(row, col)) ctx.fillRect((col + 4) * scale, (row + 4) * scale, scale, scale);
      }
    }
    canvas.toBlob((blob) => {
      if (!blob) {
        setQrError('Your browser couldn’t make the picture. Try the SVG instead.');
        return;
      }
      const href = URL.createObjectURL(blob);
      download(href, qrFileName(slug, 'png'));
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    }, 'image/png');
  }

  return (
    <section className="card stack-sm" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="card-title">
        Share and embed
      </h2>
      {!published ? <p className="hint">These start working for guests once you publish your site.</p> : null}

      <div className="stack-sm">
        <h3 className="label" style={{ margin: 0 }}>
          Your site link
        </h3>
        <div className={styles.actions}>
          <CopyButton text={url} />
          <a className="btn btn-secondary btn-small" href={whatsappShareUrl(message)} target="_blank" rel="noopener noreferrer">
            WhatsApp<span className="visually-hidden"> (opens in a new tab)</span>
          </a>
          <CopyButton text={message} label="Copy message" copiedText="Message copied" />
        </div>
        <p className="hint" style={{ overflowWrap: 'anywhere' }}>
          {message}
        </p>
      </div>

      <div className="stack-sm">
        <h3 className="label" style={{ margin: 0 }}>
          QR code for printed cards
        </h3>
        <svg
          className={styles.qrPreview}
          viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`}
          shapeRendering="crispEdges"
          role="img"
          aria-label={`QR code for ${url.replace(/^https?:\/\//, '')}`}
        >
          <rect x={-4} y={-4} width={qr.size + 8} height={qr.size + 8} fill="#ffffff" />
          <path d={qr.path} fill="#1b111b" />
        </svg>
        <div className={styles.actions}>
          <button type="button" className="btn btn-secondary btn-small" onClick={downloadPng}>
            Download PNG
          </button>
          <button type="button" className="btn btn-secondary btn-small" onClick={downloadSvg}>
            Download SVG
          </button>
        </div>
        <p className="hint">PNG for most uses; SVG stays sharp at any size, for a printer.</p>
        {qrError ? (
          <p className="field-error" role="alert">
            {qrError}
          </p>
        ) : null}
      </div>

      <div className="stack-sm">
        <h3 className="label" style={{ margin: 0 }}>
          Invitation card for another website
        </h3>
        <p className="hint">
          Paste this code into a blog or website to show your names, the date, a countdown and a button to your site. It
          shows nothing private.
        </p>
        <div className="field-row">
          <div className="field">
            <label className="label" htmlFor={`${id}-event`}>
              Event
            </label>
            <select id={`${id}-event`} className="select" value={event} onChange={(e) => setEvent(e.target.value)}>
              <option value="">The next one</option>
              {events.map((e) => (
                <option key={e.slug} value={e.slug}>
                  {e.title}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor={`${id}-theme`}>
              Colours
            </label>
            <select id={`${id}-theme`} className="select" value={theme} onChange={(e) => setTheme(e.target.value as EmbedTheme)}>
              {EMBED_THEMES.map((t) => (
                <option key={t} value={t}>
                  {THEME_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="visually-hidden" htmlFor={`${id}-snippet`}>
          Code to paste
        </label>
        <textarea id={`${id}-snippet`} className={`textarea ${styles.snippet}`} readOnly value={snippet} onFocus={(e) => e.currentTarget.select()} />
        <div className={styles.actions}>
          <CopyButton text={snippet} label="Copy code" copiedText="Code copied" />
          {published ? (
            <a className="btn btn-ghost btn-small" href={widget} target="_blank" rel="noopener noreferrer">
              See the card<span className="visually-hidden"> (opens in a new tab)</span> ↗
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
