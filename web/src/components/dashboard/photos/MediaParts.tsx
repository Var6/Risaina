'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { addExternalMedia, checkMediaLink, deleteMedia, reorderMedia, updateMediaCaption } from '@/app/dashboard/media-actions';
import { formatBytes } from '@/lib/image-resize';
import { MEDIA_LIMITS, type MediaType } from '@/lib/media';
import {
  applyMediaOrder,
  captionProblem,
  type ExternalAlbum,
  externalUrlProblem,
  linkBadge,
  moveMediaId,
  moveMediaTo,
  type OwnerMedia,
  removeMedia,
  UPLOAD_PHASE_TEXT,
  type UploadRow,
} from '@/lib/media-admin';
import { usePendingAction } from '../usePendingAction';
import styles from './photos.module.css';

/** Where an action happens, for the server actions' refresh. */
export interface MediaScope {
  celebrationId: string;
  slug: string;
  /** The events editor: refresh the public pages without re-rendering the form next to it. */
  quiet?: boolean;
}

function hostOf(url: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// --- the link-check badge ------------------------------------------------------------------------------

/** "Link works" / "Link not working" for an external item, with "Check again". */
export function LinkCheckBadge({
  scope,
  item,
  onChange,
}: {
  scope: MediaScope;
  item: OwnerMedia;
  onChange: (item: OwnerMedia) => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const { pending, run } = usePendingAction();
  const badge = linkBadge(item.linkCheck, item.type);

  function check() {
    setMessage(null);
    run(async () => {
      const res = await checkMediaLink(scope.celebrationId, item.id);
      if (res.ok) {
        onChange(res.data);
        setMessage(`Checked just now: ${linkBadge(res.data.linkCheck, res.data.type).label.toLowerCase()}.`);
      } else {
        setMessage(res.message);
      }
    });
  }

  return (
    <div className="stack-sm" style={{ gap: 4 }}>
      <div className={styles.actions}>
        <span className={styles.badge} data-tone={badge.tone}>
          {badge.label}
        </span>
        <button type="button" className="btn btn-ghost btn-small" onClick={check} disabled={pending}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          Check again
        </button>
      </div>
      {badge.hint && badge.tone !== 'ok' ? <p className={styles.itemMeta}>{badge.hint}</p> : null}
      <p className={styles.itemMeta} aria-live="polite">
        {message}
      </p>
    </div>
  );
}

// --- the upload rows ----------------------------------------------------------------------------------

export function UploadRows({ rows, onDismiss }: { rows: UploadRow[]; onDismiss: (key: string) => void }) {
  if (rows.length === 0) return null;
  return (
    <ul className={styles.uploads} aria-label="Uploads">
      {rows.map((row) => (
        <li key={row.key} className={styles.upload} data-phase={row.phase}>
          <div className={styles.uploadHead}>
            <span className={styles.uploadName}>{row.name}</span>
            <span aria-live="polite">{row.phase === 'uploading' ? `${row.progress}%` : UPLOAD_PHASE_TEXT[row.phase]}</span>
          </div>
          {row.phase === 'uploading' || row.phase === 'saving' ? (
            <progress className={styles.progress} max={100} value={row.progress} aria-label={`Uploading ${row.name}`} />
          ) : null}
          {row.error ? (
            <div className={styles.uploadHead}>
              <span role="alert">{row.error}</span>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => onDismiss(row.key)}>
                Dismiss<span className="visually-hidden"> the error for {row.name}</span>
              </button>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// --- picking files --------------------------------------------------------------------------------------

/** A button that opens the file picker, inside a box that also takes files dropped on it (on a computer). */
export function FilePicker({
  label,
  hint,
  accept,
  multiple = false,
  disabled = false,
  onFiles,
}: {
  label: string;
  hint?: string;
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: FileList | null) => void;
}) {
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div
      className={styles.dropZone}
      data-over={over}
      onDragOver={(e) => {
        if (disabled || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (disabled || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(false);
        onFiles(e.dataTransfer.files);
      }}
    >
      <label className={`btn btn-secondary btn-small ${styles.dragHandle}`} aria-disabled={disabled || undefined}>
        {label}
        <input
          ref={inputRef}
          type="file"
          className="visually-hidden"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          onChange={(e) => {
            onFiles(e.target.files);
            if (inputRef.current) inputRef.current.value = '';
          }}
        />
      </label>
      {hint ? <p className={styles.itemMeta}>{hint}</p> : null}
    </div>
  );
}

// --- adding by link ----------------------------------------------------------------------------------------

export function AddLinkForm({
  scope,
  album,
  eventId,
  disabled,
  urlLabel,
  urlHint,
  captionLabel,
  submitLabel,
  allowPage = false,
  captionRequired = false,
  onAdded,
  onStatus,
}: {
  scope: MediaScope;
  album: ExternalAlbum;
  eventId?: string;
  disabled?: boolean;
  urlLabel: string;
  urlHint: string;
  captionLabel: string;
  submitLabel: string;
  /** Invitations: a picture link or a page link (Canva, Google Drive…). */
  allowPage?: boolean;
  captionRequired?: boolean;
  onAdded: (item: OwnerMedia) => void;
  onStatus?: (text: string) => void;
}) {
  const id = useId();
  const [url, setUrl] = useState('');
  const [caption, setCaption] = useState('');
  const [type, setType] = useState<MediaType>(album === 'album_link' ? 'link' : 'image');
  const [errors, setErrors] = useState<{ url?: string; caption?: string; form?: string }>({});
  const { pending, run } = usePendingAction();
  const captionMax = album === 'album_link' ? MEDIA_LIMITS.albumTitle : MEDIA_LIMITS.caption;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const next: typeof errors = {};
    const urlProblem = externalUrlProblem(url);
    if (urlProblem) next.url = urlProblem;
    const capProblem = captionProblem(caption, captionMax);
    if (capProblem) next.caption = capProblem;
    if (captionRequired && !caption.trim()) next.caption = 'Give it a short title, like “Full album on Google Photos”.';
    setErrors(next);
    if (next.url) return document.getElementById(`${id}-url`)?.focus();
    if (next.caption) return document.getElementById(`${id}-caption`)?.focus();
    run(async () => {
      const res = await addExternalMedia(
        scope.celebrationId,
        { album, url, type, caption, eventId },
        { slug: scope.slug, quiet: scope.quiet },
      );
      if (!res.ok) {
        setErrors({ form: res.message });
        return;
      }
      setUrl('');
      setCaption('');
      onAdded(res.data);
      onStatus?.('Added. We’ll check the link in a moment.');
    });
  }

  return (
    <form className="form" onSubmit={submit} noValidate aria-busy={pending}>
      {allowPage ? (
        <fieldset className={`fieldset ${styles.choice}`}>
          <legend className="label">What kind of link?</legend>
          <label className="check">
            <input type="radio" name={`${id}-type`} checked={type === 'image'} onChange={() => setType('image')} />
            <span className="check-text">
              <strong>A picture</strong>
              <span className="hint">The address of the image itself. Guests see it on the page.</span>
            </span>
          </label>
          <label className="check">
            <input type="radio" name={`${id}-type`} checked={type === 'link'} onChange={() => setType('link')} />
            <span className="check-text">
              <strong>A page</strong>
              <span className="hint">Canva, Google Drive or anywhere else. Guests get a button that opens it.</span>
            </span>
          </label>
        </fieldset>
      ) : null}
      <div className="field">
        <label className="label" htmlFor={`${id}-url`}>
          {urlLabel}
        </label>
        <input
          id={`${id}-url`}
          className="input"
          type="url"
          inputMode="url"
          value={url}
          maxLength={MEDIA_LIMITS.url}
          placeholder="https://…"
          onChange={(e) => {
            setUrl(e.target.value);
            if (errors.url) setErrors((x) => ({ ...x, url: undefined }));
          }}
          aria-invalid={errors.url ? true : undefined}
          aria-describedby={`${id}-url-hint${errors.url ? ` ${id}-url-error` : ''}`}
        />
        <p className="hint" id={`${id}-url-hint`}>
          {urlHint}
        </p>
        {errors.url ? (
          <p className="field-error" id={`${id}-url-error`}>
            {errors.url}
          </p>
        ) : null}
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-caption`}>
          {captionLabel} {captionRequired ? null : <span className="optional">(optional)</span>}
        </label>
        <input
          id={`${id}-caption`}
          className="input"
          value={caption}
          maxLength={captionMax}
          onChange={(e) => {
            setCaption(e.target.value);
            if (errors.caption) setErrors((x) => ({ ...x, caption: undefined }));
          }}
          aria-invalid={errors.caption ? true : undefined}
          aria-describedby={errors.caption ? `${id}-caption-error` : undefined}
        />
        {errors.caption ? (
          <p className="field-error" id={`${id}-caption-error`}>
            {errors.caption}
          </p>
        ) : null}
      </div>
      {errors.form ? (
        <div className="alert alert-error" role="alert">
          {errors.form}
        </div>
      ) : null}
      <div className={styles.actions}>
        <button type="submit" className="btn btn-secondary btn-small" disabled={pending || disabled}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

// --- the list ---------------------------------------------------------------------------------------------

function itemName(item: OwnerMedia, index: number, noun: string): string {
  return item.caption?.trim() || `${noun} ${index + 1}`;
}

function kindLine(item: OwnerMedia): string {
  if (item.kind === 'external') {
    const host = hostOf(item.url);
    return item.type === 'link' ? `Page link${host ? ` · ${host}` : ''}` : `Picture link${host ? ` · ${host}` : ''}`;
  }
  const what = item.type === 'pdf' ? 'PDF' : 'Uploaded photo';
  return item.sizeBytes ? `${what} · ${formatBytes(item.sizeBytes)}` : what;
}

/**
 * An album's items in order: a picture (or 📄 / 🔗), the caption (or title) to edit, "Move up" / "Move down" buttons
 * (drag and drop too, on a computer), Delete with a confirm, and for links their check badge. Every change is saved at
 * once; a reorder shows straight away and goes back if the server refuses it.
 */
export function MediaList({
  scope,
  album,
  eventId,
  items,
  onItems,
  onStatus,
  noun,
  captionLabel = 'Caption',
  captionMax = MEDIA_LIMITS.caption,
  showUrl = false,
}: {
  scope: MediaScope;
  album: 'gallery' | 'album_link' | 'invitation';
  eventId?: string;
  items: OwnerMedia[];
  onItems: (next: (items: OwnerMedia[]) => OwnerMedia[]) => void;
  onStatus: (text: string) => void;
  /** "Photo", "Link", "Item": for names like "Photo 3" and the buttons' labels. */
  noun: string;
  captionLabel?: string;
  captionMax?: number;
  showUrl?: boolean;
}) {
  const id = useId();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [focusAfterMove, setFocusAfterMove] = useState<{ id: string; dir: 'up' | 'down' } | null>(null);
  const { pending, run } = usePendingAction();
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const deleteRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!focusAfterMove) return;
    const { id: mediaId, dir } = focusAfterMove;
    const target = buttons.current[`${mediaId}:${dir}`] ?? buttons.current[`${mediaId}:${dir === 'up' ? 'down' : 'up'}`];
    target?.focus();
  }, [focusAfterMove, items]);

  useEffect(() => {
    if (confirming) deleteRefs.current[confirming]?.focus();
  }, [confirming]);

  const options = { slug: scope.slug, quiet: scope.quiet };

  function saveOrder(ids: string[], movedId: string, dir?: 'up' | 'down') {
    const before = items;
    setRowError(null);
    onItems((list) => applyMediaOrder(list, ids));
    if (dir) setFocusAfterMove({ id: movedId, dir });
    run(async () => {
      const res = await reorderMedia(scope.celebrationId, { album, eventId, ids }, options);
      if (!res.ok) {
        onItems(() => before);
        setRowError({ id: movedId, message: res.message });
        return;
      }
      if (res.data.length > 0) onItems(() => res.data);
      onStatus('The new order is saved.');
    });
  }

  function move(item: OwnerMedia, direction: -1 | 1) {
    const ids = moveMediaId(
      items.map((m) => m.id),
      item.id,
      direction,
    );
    if (ids) saveOrder(ids, item.id, direction === -1 ? 'up' : 'down');
  }

  function saveCaption(item: OwnerMedia) {
    const draft = drafts[item.id];
    if (draft === undefined) return;
    const problem = captionProblem(draft, captionMax);
    if (problem) {
      setRowError({ id: item.id, message: problem });
      return;
    }
    setRowError(null);
    run(async () => {
      const res = await updateMediaCaption(scope.celebrationId, item.id, draft, options);
      if (!res.ok) {
        setRowError({ id: item.id, message: res.message });
        return;
      }
      onItems((list) => list.map((m) => (m.id === item.id ? { ...res.data, order: m.order } : m)));
      setDrafts((d) => {
        const next = { ...d };
        delete next[item.id];
        return next;
      });
      onStatus(`${captionLabel} saved.`);
    });
  }

  function remove(item: OwnerMedia, name: string) {
    setRowError(null);
    run(async () => {
      const res = await deleteMedia(scope.celebrationId, item.id, options);
      setConfirming(null);
      if (!res.ok) {
        setRowError({ id: item.id, message: res.message });
        return;
      }
      onItems((list) => removeMedia(list, item.id));
      onStatus(`${name} is deleted.`);
    });
  }

  if (items.length === 0) return null;

  return (
    <ol className={styles.list} aria-busy={pending} aria-label={`${noun}s, in the order guests see them`}>
      {items.map((item, index) => {
        const name = itemName(item, index, noun);
        const draft = drafts[item.id];
        const captionValue = draft ?? item.caption ?? '';
        const picture = item.type === 'image' ? (item.thumbUrl ?? item.url) : null;
        return (
          <li
            key={item.id}
            className={styles.item}
            data-dragging={dragging === item.id}
            data-over={overIndex === index && dragging !== item.id}
            draggable={!pending}
            onDragStart={(e) => {
              // Only drags that start on the handle area: text in the caption box stays selectable.
              if ((e.target as HTMLElement).closest('input, textarea, button, a')) {
                e.preventDefault();
                return;
              }
              setDragging(item.id);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', item.id);
            }}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              setOverIndex(index);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOverIndex(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const from = dragging;
              setDragging(null);
              setOverIndex(null);
              if (!from) return;
              const ids = moveMediaTo(
                items.map((m) => m.id),
                from,
                index,
              );
              if (ids) saveOrder(ids, from);
            }}
          >
            {picture ? (
              // The couple's own photo (a signed link) or their external picture: a plain <img>, no referrer.
              // eslint-disable-next-line @next/next/no-img-element
              <img className={styles.thumb} src={picture} alt="" loading="lazy" referrerPolicy="no-referrer" width={72} height={72} />
            ) : (
              <span className={styles.thumbEmpty} aria-hidden="true">
                {item.type === 'pdf' ? '📄' : item.type === 'link' ? '🔗' : '🖼️'}
              </span>
            )}
            <div className={styles.itemBody}>
              <p className={styles.itemTitle}>
                <span className="visually-hidden">{`${index + 1} of ${items.length}: `}</span>
                {name}
              </p>
              <p className={styles.itemMeta}>{kindLine(item)}</p>
              {showUrl && item.url ? (
                <p className={styles.itemMeta}>
                  <a href={item.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                    {item.url.replace(/^https:\/\//, '')}
                    <span className="visually-hidden"> (opens in a new tab)</span>
                  </a>
                </p>
              ) : null}

              <div className={styles.captionRow}>
                <label className="visually-hidden" htmlFor={`${id}-${item.id}-caption`}>
                  {captionLabel} for {name}
                </label>
                <input
                  id={`${id}-${item.id}-caption`}
                  className="input"
                  value={captionValue}
                  maxLength={captionMax}
                  placeholder={`${captionLabel} (optional)`}
                  onChange={(e) => setDrafts((d) => ({ ...d, [item.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      saveCaption(item);
                    }
                  }}
                />
                {draft !== undefined && draft !== (item.caption ?? '') ? (
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => saveCaption(item)} disabled={pending}>
                    Save<span className="visually-hidden"> the {captionLabel.toLowerCase()} for {name}</span>
                  </button>
                ) : null}
              </div>

              {item.kind === 'external' ? (
                <LinkCheckBadge scope={scope} item={item} onChange={(next) => onItems((list) => list.map((m) => (m.id === next.id ? { ...next, order: m.order } : m)))} />
              ) : null}

              {rowError?.id === item.id ? (
                <div className="alert alert-error" role="alert">
                  {rowError.message}
                </div>
              ) : null}

              <div className={styles.actions}>
                {index > 0 ? (
                  <button
                    ref={(el) => {
                      buttons.current[`${item.id}:up`] = el;
                    }}
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => move(item, -1)}
                    disabled={pending}
                    aria-label={`Move ${name} up`}
                  >
                    ↑ Up
                  </button>
                ) : null}
                {index < items.length - 1 ? (
                  <button
                    ref={(el) => {
                      buttons.current[`${item.id}:down`] = el;
                    }}
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => move(item, 1)}
                    disabled={pending}
                    aria-label={`Move ${name} down`}
                  >
                    ↓ Down
                  </button>
                ) : null}
                {confirming === item.id ? (
                  <span className={styles.actions} role="group" aria-label={`Delete ${name}?`}>
                    <span className="hint">Delete {name}?</span>
                    <button
                      ref={(el) => {
                        deleteRefs.current[item.id] = el;
                      }}
                      type="button"
                      className="btn btn-danger btn-small"
                      onClick={() => remove(item, name)}
                      disabled={pending}
                    >
                      Delete
                    </button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(item.id)} disabled={pending}>
                    Delete<span className="visually-hidden"> {name}</span>
                  </button>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
