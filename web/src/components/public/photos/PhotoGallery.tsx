'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { imageBox, type PublicPhoto, photoSrcSet } from '@/lib/media';
import { THUMB_MAX_SIDE } from '@/lib/image-resize';
import styles from './photos.module.css';

/** The next index in the lightbox, wrapping around at either end. */
export function stepIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

/**
 * The gallery: a grid of thumbnails (lazy, with their size set so the page doesn't jump), each opening a lightbox with
 * the full photo. No library: a modal `<dialog>` keeps focus inside and closes on Esc; the arrow keys, the buttons and
 * a swipe move between photos; focus goes back to the photo it came from. Only the lightbox loads full-size photos.
 */
export function PhotoGallery({
  photos,
  limit,
  morePath,
  coupleLine,
}: {
  photos: PublicPhoto[];
  /** Show only the first few, with "See all photos" (the site page). */
  limit?: number;
  morePath?: string | null;
  coupleLine: string;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const tileRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastOpened = useRef<number | null>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const shown = limit ? photos.slice(0, limit) : photos;
  const count = photos.length;

  const close = useCallback(() => {
    dialogRef.current?.close();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open !== null && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      document.documentElement.style.overflow = 'hidden';
    }
  }, [open]);

  function onClosed() {
    document.documentElement.style.overflow = '';
    const back = lastOpened.current;
    setOpen(null);
    // Back to the photo the lightbox was opened from (or the last one shown, if it is in the grid).
    if (back !== null) tileRefs.current[Math.min(back, shown.length - 1)]?.focus();
  }

  function go(delta: number) {
    setOpen((i) => {
      if (i === null) return i;
      const next = stepIndex(i, delta, count);
      lastOpened.current = next;
      return next;
    });
  }

  if (count === 0) return null;
  const current = open !== null ? photos[open] : null;
  const label = (photo: PublicPhoto, i: number) => photo.caption || `Photo ${i + 1} of ${count}${coupleLine ? `, ${coupleLine}` : ''}`;

  return (
    <>
      <ul className={styles.grid}>
        {shown.map((photo, i) => {
          const box = imageBox(photo.width, photo.height, THUMB_MAX_SIDE);
          return (
            <li key={photo.id}>
              <button
                ref={(el) => {
                  tileRefs.current[i] = el;
                }}
                type="button"
                className={styles.tile}
                onClick={() => {
                  lastOpened.current = i;
                  setOpen(i);
                }}
                aria-label={`Open ${label(photo, i)}`}
                aria-haspopup="dialog"
              >
                {/* The couple's photo (a signed link) or their external picture: a plain <img>, no referrer. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.thumbUrl ?? photo.url}
                  alt=""
                  width={box.width}
                  height={box.height}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                />
              </button>
            </li>
          );
        })}
      </ul>
      {limit && count > shown.length && morePath ? (
        <p className={styles.more}>
          <Link className="btn btn-secondary" href={morePath}>
            See all {count} photos
          </Link>
        </p>
      ) : null}

      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-label="Photos"
        // Esc closes a modal dialog natively; onClose tidies up and puts focus back.
        onClose={onClosed}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            go(1);
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            go(-1);
          }
        }}
      >
        {current && open !== null ? (
          <>
            <div className={styles.bar}>
              <span className={styles.counter} aria-live="polite">
                {open + 1} of {count}
              </span>
              <button type="button" className={styles.lightButton} onClick={close} autoFocus>
                Close<span className="visually-hidden"> photos</span> ✕
              </button>
            </div>
            <div
              className={styles.stage}
              onPointerDown={(e) => {
                swipe.current = { x: e.clientX, y: e.clientY };
              }}
              onPointerUp={(e) => {
                const start = swipe.current;
                swipe.current = null;
                if (!start) return;
                const dx = e.clientX - start.x;
                const dy = e.clientY - start.y;
                if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={current.id}
                src={current.url}
                srcSet={photoSrcSet(current)}
                sizes="100vw"
                alt={current.caption || `Photo ${open + 1} of ${count}`}
                width={imageBox(current.width, current.height).width}
                height={imageBox(current.width, current.height).height}
                decoding="async"
                referrerPolicy="no-referrer"
                draggable={false}
              />
            </div>
            <div>
              {current.caption ? <p className={styles.caption}>{current.caption}</p> : null}
              {count > 1 ? (
                <div className={styles.nav}>
                  <button type="button" className={styles.lightButton} onClick={() => go(-1)}>
                    ← Previous<span className="visually-hidden"> photo</span>
                  </button>
                  <button type="button" className={styles.lightButton} onClick={() => go(1)}>
                    Next<span className="visually-hidden"> photo</span> →
                  </button>
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </dialog>
    </>
  );
}
