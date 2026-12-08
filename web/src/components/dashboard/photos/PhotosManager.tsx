'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { removeCover } from '@/app/dashboard/media-actions';
import { MEDIA_LIMITS } from '@/lib/media';
import { type OwnerMedia, PHOTO_SIZE_TEXT, PUBLIC_PHOTOS_NOTE, roomLeft, upsertMedia } from '@/lib/media-admin';
import { usePendingAction } from '../usePendingAction';
import { AddLinkForm, FilePicker, LinkCheckBadge, type MediaScope, MediaList, UploadRows } from './MediaParts';
import styles from './photos.module.css';
import { useUploadQueue } from './useUploadQueue';

const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/*';

/**
 * Dashboard → Photos (stage 10): the cover, the gallery and the album links. Everything is saved as soon as it is
 * done; the lists here are the couple's own copy, kept in step with each answer from the API.
 */
export function PhotosManager({
  celebrationId,
  slug,
  published,
  initialCover,
  initialGallery,
  initialAlbumLinks,
}: {
  celebrationId: string;
  slug: string;
  published: boolean;
  initialCover: OwnerMedia | null;
  initialGallery: OwnerMedia[];
  initialAlbumLinks: OwnerMedia[];
}) {
  const [status, setStatus] = useState('');
  const scope: MediaScope = { celebrationId, slug };

  return (
    <div className="stack">
      <p className={`alert alert-warning ${styles.note}`}>
        <span aria-hidden="true">👀</span>
        <span>
          {PUBLIC_PHOTOS_NOTE}{' '}
          {published ? 'They show on your site as soon as you add them.' : 'They show once you publish your site.'}
        </span>
      </p>
      <p className="visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
      <CoverCard scope={scope} initial={initialCover} onStatus={setStatus} />
      <GalleryCard scope={scope} initial={initialGallery} onStatus={setStatus} />
      <AlbumLinksCard scope={scope} initial={initialAlbumLinks} onStatus={setStatus} />
    </div>
  );
}

// --- cover ----------------------------------------------------------------------------------------------

function CoverCard({ scope, initial, onStatus }: { scope: MediaScope; initial: OwnerMedia | null; onStatus: (text: string) => void }) {
  const id = useId();
  const [cover, setCover] = useState<OwnerMedia | null>(initial);
  const [showLink, setShowLink] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const { pending, run } = usePendingAction();
  const resetRef = useRef<HTMLButtonElement>(null);
  const queue = useUploadQueue({
    target: { celebrationId: scope.celebrationId, slug: scope.slug, album: 'cover' },
    room: 1,
    onUploaded: (media) => {
      setCover(media);
      setFailed(null);
      setMessage({ kind: 'success', text: 'Your cover photo is saved.' });
    },
    onStatus: () => onStatus('Your cover photo is saved.'),
  });

  useEffect(() => {
    if (confirmReset) resetRef.current?.focus();
  }, [confirmReset]);

  function reset() {
    setMessage(null);
    run(async () => {
      const res = await removeCover(scope.celebrationId, { slug: scope.slug });
      setConfirmReset(false);
      if (!res.ok) {
        setMessage({ kind: 'error', text: res.message });
        return;
      }
      setCover(null);
      setMessage({ kind: 'success', text: 'Your site uses the design’s own artwork again.' });
      onStatus('Your site uses the design’s own artwork again.');
    });
  }

  const src = cover?.type === 'image' ? cover.url : null;

  return (
    <section className="card stack-sm" aria-labelledby={`${id}-title`} id="cover">
      <h2 id={`${id}-title`} className="card-title">
        Cover photo
      </h2>
      <p className="hint">The big picture at the top of your site. Without one, your site shows the design’s own artwork.</p>
      <div className={styles.coverBox}>
        {src && failed !== src ? (
          // A signed link to the couple's upload, or their own picture link: a plain <img>, no referrer.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className={styles.coverImage}
            src={src}
            alt="Your cover photo"
            referrerPolicy="no-referrer"
            width={cover?.width ?? 1600}
            height={cover?.height ?? 900}
            onError={() => setFailed(src)}
          />
        ) : (
          <div className={styles.coverEmpty} aria-hidden="true">
            {cover ? 'We couldn’t load this picture' : 'Using your design’s own artwork'}
          </div>
        )}
        {cover?.kind === 'external' ? <LinkCheckBadge scope={scope} item={cover} onChange={setCover} /> : null}
      </div>

      <UploadRows rows={queue.rows} onDismiss={queue.dismiss} />
      <FilePicker
        label={cover ? 'Upload a different photo' : 'Upload a cover photo'}
        hint={PHOTO_SIZE_TEXT}
        accept={PHOTO_ACCEPT}
        disabled={queue.busy || pending}
        onFiles={(files) => {
          setMessage(null);
          queue.addFiles(files ? Array.from(files).slice(0, 1) : null);
        }}
      />
      <div className={styles.actions}>
        <button type="button" className="btn btn-ghost btn-small" aria-expanded={showLink} aria-controls={`${id}-link`} onClick={() => setShowLink((v) => !v)}>
          {showLink ? 'Close' : 'Use a picture link instead'}
        </button>
        {cover && !confirmReset ? (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmReset(true)} disabled={pending}>
            Use the design’s artwork
          </button>
        ) : null}
      </div>
      {confirmReset ? (
        <div className={styles.actions} role="group" aria-label="Remove your cover photo?">
          <span className="hint">Remove your cover photo? {cover?.kind === 'upload' ? 'The uploaded picture is deleted.' : ''}</span>
          <button ref={resetRef} type="button" className="btn btn-danger btn-small" onClick={reset} disabled={pending}>
            Remove it
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmReset(false)}>
            Keep it
          </button>
        </div>
      ) : null}
      <div id={`${id}-link`} hidden={!showLink}>
        {showLink ? (
          <AddLinkForm
            scope={scope}
            album="cover"
            urlLabel="Picture link"
            urlHint="The address of the picture itself (right-click it and choose “Copy image address”). Risaina links to it and never copies it."
            captionLabel="Description"
            submitLabel="Use this picture"
            onAdded={(media) => {
              setCover(media);
              setFailed(null);
              setShowLink(false);
              setMessage({ kind: 'success', text: 'Your cover photo is saved.' });
            }}
            onStatus={onStatus}
          />
        ) : null}
      </div>
      {message ? (
        <div className={`alert ${message.kind === 'error' ? 'alert-error' : 'alert-success'}`} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </div>
      ) : null}
    </section>
  );
}

// --- gallery ----------------------------------------------------------------------------------------------

function GalleryCard({ scope, initial, onStatus }: { scope: MediaScope; initial: OwnerMedia[]; onStatus: (text: string) => void }) {
  const id = useId();
  const [items, setItems] = useState<OwnerMedia[]>(initial);
  const [showLink, setShowLink] = useState(false);
  const room = roomLeft('gallery', items.length);
  const queue = useUploadQueue({
    target: { celebrationId: scope.celebrationId, slug: scope.slug, album: 'gallery' },
    room,
    onUploaded: (media) => setItems((list) => upsertMedia(list, media)),
    onStatus,
  });

  return (
    <section className="card stack-sm" aria-labelledby={`${id}-title`} id="gallery">
      <div className="row-between">
        <h2 id={`${id}-title`} className="card-title">
          Photo gallery
        </h2>
        <span className="hint">
          {items.length} of {MEDIA_LIMITS.gallery}
        </span>
      </div>
      <p className="hint">Your favourite photos. Guests see the first 9 on your site and can open them all.</p>

      <FilePicker
        label="Upload photos"
        hint={room > 0 ? `${PHOTO_SIZE_TEXT} Pick several at once if you like.` : 'Your gallery is full. Delete a few photos to add more.'}
        accept={PHOTO_ACCEPT}
        multiple
        disabled={room === 0}
        onFiles={queue.addFiles}
      />
      <UploadRows rows={queue.rows} onDismiss={queue.dismiss} />

      <div>
        <button type="button" className="btn btn-ghost btn-small" aria-expanded={showLink} aria-controls={`${id}-link`} onClick={() => setShowLink((v) => !v)} disabled={room === 0}>
          {showLink ? 'Close' : 'Add a photo by link'}
        </button>
      </div>
      <div id={`${id}-link`} hidden={!showLink}>
        {showLink ? (
          <AddLinkForm
            scope={scope}
            album="gallery"
            disabled={room === 0}
            urlLabel="Picture link"
            urlHint="The address of the picture itself, not of a page or an album. Risaina links to it and never copies it."
            captionLabel="Caption"
            submitLabel="Add photo"
            onAdded={(media) => setItems((list) => upsertMedia(list, media))}
            onStatus={onStatus}
          />
        ) : null}
      </div>

      {items.length === 0 ? (
        <p className="muted" style={{ textAlign: 'center', padding: '16px 8px', margin: 0 }}>
          No photos yet.
        </p>
      ) : (
        <MediaList scope={scope} album="gallery" items={items} onItems={setItems} onStatus={onStatus} noun="Photo" />
      )}
    </section>
  );
}

// --- album links ----------------------------------------------------------------------------------------------

function AlbumLinksCard({ scope, initial, onStatus }: { scope: MediaScope; initial: OwnerMedia[]; onStatus: (text: string) => void }) {
  const id = useId();
  const [items, setItems] = useState<OwnerMedia[]>(initial);
  const room = roomLeft('album_link', items.length);
  return (
    <section className="card stack-sm" aria-labelledby={`${id}-title`} id="album-links">
      <div className="row-between">
        <h2 id={`${id}-title`} className="card-title">
          Album links
        </h2>
        <span className="hint">
          {items.length} of {MEDIA_LIMITS.albumLinks}
        </span>
      </div>
      <p className="hint">
        Got the whole album on Google Photos, iCloud or a photographer’s site? Add a button to it. Make sure the album is shared so
        anyone with the link can open it.
      </p>
      {room > 0 ? (
        <AddLinkForm
          scope={scope}
          album="album_link"
          urlLabel="Album link"
          urlHint="Copy the share link from Google Photos, iCloud, Dropbox or your photographer."
          captionLabel="Button text"
          captionRequired
          submitLabel="Add album link"
          onAdded={(media) => setItems((list) => upsertMedia(list, media))}
          onStatus={onStatus}
        />
      ) : (
        <p className="hint">You’ve added {MEDIA_LIMITS.albumLinks} album links, the most a site can have.</p>
      )}
      <MediaList
        scope={scope}
        album="album_link"
        items={items}
        onItems={setItems}
        onStatus={onStatus}
        noun="Link"
        captionLabel="Button text"
        captionMax={MEDIA_LIMITS.albumTitle}
        showUrl
      />
    </section>
  );
}
