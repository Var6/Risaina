'use client';

import { useId, useRef, useState } from 'react';
import { setInvitationMode } from '@/app/dashboard/media-actions';
import type { InvitationMode } from '@/lib/media';
import { MEDIA_LIMITS } from '@/lib/media';
import { type MediaRead, type OwnerMedia, PUBLIC_PHOTOS_NOTE, roomLeft, UNSUPPORTED_TEXT, upsertMedia } from '@/lib/media-admin';
import { usePendingAction } from '../usePendingAction';
import { AddLinkForm, FilePicker, type MediaScope, MediaList, UploadRows } from './MediaParts';
import styles from './photos.module.css';
import { useUploadQueue } from './useUploadQueue';

const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/*,application/pdf';

/**
 * The events editor's "Invitation" (stage 10): the design's own invitation, or the couple's: pictures, a PDF, or a
 * link to a picture or a page (Canva, Google Drive…). Up to 6, in their order. Saved as it goes, apart from the event
 * form above it; a mode change hands the event's new version to that form so its Save doesn't clash.
 */
export function InvitationSection({
  celebrationId,
  slug,
  eventId,
  initialMode,
  read,
  onVersion,
}: {
  celebrationId: string;
  slug: string;
  eventId: string;
  initialMode: InvitationMode;
  read: MediaRead;
  onVersion: (version: number) => void;
}) {
  const id = useId();
  const [mode, setMode] = useState<InvitationMode>(initialMode);
  // What the couple picked; "Your own" waits here until there's something to show.
  const [want, setWant] = useState<InvitationMode>(initialMode);
  const [items, setItems] = useState<OwnerMedia[]>(read.kind === 'ok' ? read.items : []);
  const [status, setStatus] = useState('');
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [showLink, setShowLink] = useState(false);
  const { pending, run } = usePendingAction();
  const scope: MediaScope = { celebrationId, slug, quiet: true };
  const room = roomLeft('invitation', items.length);
  const autoSaving = useRef(false);

  function saveMode(next: InvitationMode, after?: () => void) {
    setMessage(null);
    run(async () => {
      const res = await setInvitationMode(celebrationId, eventId, next, { slug, quiet: true });
      autoSaving.current = false;
      if (!res.ok) {
        setWant(mode);
        setMessage({ kind: 'error', text: res.message });
        return;
      }
      setMode(next);
      if (res.data.version !== null) onVersion(res.data.version);
      const text = next === 'media' ? 'Guests now see your own invitation for this event.' : 'Guests now see the design’s invitation for this event.';
      setMessage({ kind: 'success', text });
      setStatus(text);
      after?.();
    });
  }

  function pick(next: InvitationMode) {
    setWant(next);
    setMessage(null);
    if (next === mode) return;
    if (next === 'media' && items.length === 0) return; // Saved once the first item is in.
    saveMode(next);
  }

  /** A new item; the first one of "Your own invitation" switches it on. */
  function added(media: OwnerMedia) {
    setItems((list) => upsertMedia(list, media));
    if (want === 'media' && mode === 'template' && !autoSaving.current) {
      autoSaving.current = true;
      saveMode('media');
    }
  }

  const queue = useUploadQueue({
    target: { celebrationId, slug, album: 'invitation', eventId },
    allowPdf: true,
    room,
    onUploaded: added,
    onStatus: setStatus,
  });

  // With every item deleted, guests see the design's invitation again (the API keeps the choice for the next item).
  const showing: InvitationMode = mode === 'media' && items.length > 0 ? 'media' : 'template';

  if (read.kind === 'unsupported') {
    return (
      <section className="card stack-sm" aria-labelledby={`${id}-title`} id="invitation">
        <h2 id={`${id}-title`} className="card-title">
          Invitation
        </h2>
        <p className="hint">{UNSUPPORTED_TEXT}</p>
      </section>
    );
  }

  return (
    <section className="card stack-sm" aria-labelledby={`${id}-title`} id="invitation" aria-busy={pending}>
      <h2 id={`${id}-title`} className="card-title">
        Invitation
      </h2>
      <p className="hint">Saved as you go: no need to press Save event for this part.</p>
      <p className="visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
      {read.kind === 'error' ? (
        <div className="alert alert-error" role="alert">
          {read.message}
        </div>
      ) : null}

      <fieldset className={`fieldset ${styles.choice}`}>
        <legend className="label">What guests see for this event</legend>
        <label className="check">
          <input type="radio" name={`${id}-mode`} checked={want === 'template'} onChange={() => pick('template')} disabled={pending} />
          <span className="check-text">
            <strong>The design’s invitation</strong>
            <span className="hint">The event’s details in your site’s design, the colours and fonts you chose.</span>
          </span>
        </label>
        <label className="check">
          <input type="radio" name={`${id}-mode`} checked={want === 'media'} onChange={() => pick('media')} disabled={pending || read.kind !== 'ok'} />
          <span className="check-text">
            <strong>Your own invitation</strong>
            <span className="hint">
              Pictures or a PDF of your card, or a link to it on Canva or Google Drive. Guests see it above the event’s details.
            </span>
          </span>
        </label>
      </fieldset>

      {want === 'media' && showing === 'template' ? (
        <p className="alert alert-warning" role="status" style={{ margin: 0 }}>
          Add a picture, a PDF or a link below. Guests see your own invitation as soon as the first one is in.
        </p>
      ) : null}
      {want === 'template' && items.length > 0 ? (
        <p className="hint">
          Your own invitation ({items.length} {items.length === 1 ? 'item' : 'items'}) is kept. Choose it again whenever you like.
        </p>
      ) : null}

      {want === 'media' && read.kind === 'ok' ? (
        <div className="stack-sm">
          <p className="hint">
            {PUBLIC_PHOTOS_NOTE} Up to {MEDIA_LIMITS.invitationItems}, shown in this order. ({items.length} of {MEDIA_LIMITS.invitationItems})
          </p>
          <FilePicker
            label="Upload pictures or a PDF"
            hint={room > 0 ? 'Photos are made smaller first. PDFs can be up to 4 MB.' : 'This invitation is full. Delete one to add another.'}
            accept={ACCEPT}
            multiple
            disabled={room === 0}
            onFiles={queue.addFiles}
          />
          <UploadRows rows={queue.rows} onDismiss={queue.dismiss} />
          <div>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              aria-expanded={showLink}
              aria-controls={`${id}-link`}
              onClick={() => setShowLink((v) => !v)}
              disabled={room === 0}
            >
              {showLink ? 'Close' : 'Add a picture or page link'}
            </button>
          </div>
          <div id={`${id}-link`} hidden={!showLink}>
            {showLink ? (
              <AddLinkForm
                scope={scope}
                album="invitation"
                eventId={eventId}
                allowPage
                disabled={room === 0}
                urlLabel="Link"
                urlHint="For Canva, use Share → View-only link. Risaina links to it and never copies it."
                captionLabel="Caption"
                submitLabel="Add link"
                onAdded={added}
                onStatus={setStatus}
              />
            ) : null}
          </div>
          <MediaList scope={scope} album="invitation" eventId={eventId} items={items} onItems={setItems} onStatus={setStatus} noun="Item" />
        </div>
      ) : null}

      {message ? (
        <div className={`alert ${message.kind === 'error' ? 'alert-error' : 'alert-success'}`} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </div>
      ) : null}
    </section>
  );
}
