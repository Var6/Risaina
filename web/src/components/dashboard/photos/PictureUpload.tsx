'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { deleteMedia } from '@/app/dashboard/media-actions';
import type { OwnerMedia } from '@/lib/media-admin';
import { usePendingAction } from '../usePendingAction';
import { FilePicker, UploadRows } from './MediaParts';
import styles from './photos.module.css';
import { useUploadQueue } from './useUploadQueue';

/** What a registry item or goal form needs to offer "Upload a picture" (stage 10). */
export interface PictureSlot {
  celebrationId: string;
  slug: string;
  album: 'registry' | 'goal';
  /** The item or goal; null while it is being added (it needs an id first). */
  ownerRef: string | null;
  current: OwnerMedia | null;
  onChange: (media: OwnerMedia | null) => void;
}

/**
 * "Upload a picture", next to the picture link field of a registry item or a money goal. An upload replaces the link
 * (the API keeps one or the other, never both): `onUploaded` lets the form clear its link field to match.
 */
export function PictureUpload({ slot, name, onUploaded }: { slot: PictureSlot; name: string; onUploaded: () => void }) {
  const id = useId();
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { pending, run } = usePendingAction();
  const removeRef = useRef<HTMLButtonElement>(null);
  const queue = useUploadQueue({
    target: { celebrationId: slot.celebrationId, slug: slot.slug, album: slot.album, ownerRef: slot.ownerRef ?? undefined },
    room: 1,
    onUploaded: (media) => {
      slot.onChange(media);
      onUploaded();
      setFailed(null);
      setMessage({ kind: 'success', text: 'Your picture is saved. It replaces the picture link.' });
    },
  });

  useEffect(() => {
    if (confirm) removeRef.current?.focus();
  }, [confirm]);

  if (!slot.ownerRef) {
    return <p className="hint">You can upload a picture once it’s added. A picture link works now.</p>;
  }

  const current = slot.current;
  const src = current ? (current.thumbUrl ?? current.url) : null;

  function remove() {
    if (!current) return;
    setMessage(null);
    run(async () => {
      const res = await deleteMedia(slot.celebrationId, current.id, { slug: slot.slug });
      setConfirm(false);
      if (!res.ok) {
        setMessage({ kind: 'error', text: res.message });
        return;
      }
      slot.onChange(null);
      setMessage({ kind: 'success', text: 'The uploaded picture is removed.' });
    });
  }

  return (
    <fieldset className="fieldset stack-sm" aria-labelledby={`${id}-legend`} aria-busy={queue.busy || pending}>
      <legend id={`${id}-legend`} className="label">
        Or upload a picture <span className="optional">(optional)</span>
      </legend>
      <div className={styles.picture}>
        {src && failed !== src ? (
          // A signed link to the couple's own upload: a plain <img>, no referrer.
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.pictureImage} src={src} alt={`The uploaded picture for ${name}`} referrerPolicy="no-referrer" onError={() => setFailed(src)} />
        ) : (
          <div className={styles.pictureEmpty} aria-hidden="true">
            {current ? 'Picture saved' : 'No upload'}
          </div>
        )}
        <div className="stack-sm">
          <FilePicker
            label={current ? 'Replace picture' : 'Upload a picture'}
            hint="A photo of the gift from your phone works well. It’s made smaller first."
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*"
            disabled={queue.busy || pending}
            onFiles={(files) => {
              setMessage(null);
              queue.addFiles(files ? Array.from(files).slice(0, 1) : null);
            }}
          />
          {current && !confirm ? (
            <div>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirm(true)} disabled={pending}>
                Remove the uploaded picture
              </button>
            </div>
          ) : null}
          {confirm ? (
            <div className={styles.actions} role="group" aria-label="Remove the uploaded picture?">
              <span className="hint">Remove it?</span>
              <button ref={removeRef} type="button" className="btn btn-danger btn-small" onClick={remove} disabled={pending}>
                Remove
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirm(false)}>
                Keep
              </button>
            </div>
          ) : null}
        </div>
      </div>
      <UploadRows rows={queue.rows} onDismiss={queue.dismiss} />
      {message ? (
        <div className={`alert ${message.kind === 'error' ? 'alert-error' : 'alert-success'}`} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </div>
      ) : null}
    </fieldset>
  );
}
