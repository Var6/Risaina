'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { formatRupees, rupeesToPaise } from '@/lib/money';
import { REGISTRY_LIMITS } from '@/lib/registry';
import {
  checkItemForm,
  ITEM_FIELD_ORDER,
  type ItemBody,
  type ItemFieldErrors,
  type ItemFormValues,
  previewImageUrl,
} from '@/lib/registry-admin';
import { sameApartFromImage } from '@/lib/media-admin';
import { PictureUpload, type PictureSlot } from '../photos/PictureUpload';
import styles from '@/app/dashboard/dashboard.module.css';

/** Add or edit one gift. Checks the fields like the API does before sending; the price is typed in rupees. */
export function ItemForm({
  initial,
  reserved = 0,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
  picture,
}: {
  initial: ItemFormValues;
  /** Units guests hold already: the quantity can't go below it. */
  reserved?: number;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (body: ItemBody) => void;
  onCancel: () => void;
  /** Stage 10: "Upload a picture" (absent on a server without photo uploads). */
  picture?: PictureSlot;
}) {
  const id = useId();
  const [values, setValues] = useState<ItemFormValues>(initial);
  const [seenInitial, setSeenInitial] = useState(initial);
  const [errors, setErrors] = useState<ItemFieldErrors>({});
  const [imageFailed, setImageFailed] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // Newer details from the server (after a version conflict): show them. Compared by content, so the list
  // re-rendering around the form (an uploaded picture, a status line) never wipes what's being typed.
  if (initial !== seenInitial && !sameApartFromImage(initial, seenInitial)) {
    setSeenInitial(initial);
    setValues(initial);
  }

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  function set<K extends keyof ItemFormValues>(key: K, value: ItemFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const result = checkItemForm(values, { reserved });
    if (!result.ok) {
      setErrors(result.errors);
      const first = ITEM_FIELD_ORDER.find((k) => result.errors[k]);
      if (first) document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    onSubmit(result.body);
  }

  const field = (key: keyof ItemFormValues, hint = false) => {
    const described = [hint ? `${id}-${key}-hint` : null, errors[key] ? `${id}-${key}-error` : null].filter(Boolean).join(' ');
    return {
      id: `${id}-${key}`,
      'aria-invalid': errors[key] ? true : undefined,
      'aria-describedby': described || undefined,
    };
  };
  const fieldError = (key: keyof ItemFormValues) =>
    errors[key] ? (
      <p className="field-error" id={`${id}-${key}-error`}>
        {errors[key]}
      </p>
    ) : null;

  const preview = previewImageUrl(values.imageUrl);
  const priceRead = rupeesToPaise(values.price);

  return (
    <form className="form" onSubmit={submit} noValidate aria-busy={pending}>
      <div className="field">
        <label className="label" htmlFor={`${id}-name`}>
          Gift
        </label>
        <input
          ref={nameRef}
          className="input"
          value={values.name}
          maxLength={REGISTRY_LIMITS.name}
          placeholder="Pressure cooker, dinner set, a cosy blanket…"
          onChange={(e) => set('name', e.target.value)}
          {...field('name')}
        />
        {fieldError('name')}
      </div>

      <div className="field-row">
        <div className="field">
          <label className="label" htmlFor={`${id}-price`}>
            Price in rupees <span className="optional">(optional)</span>
          </label>
          <input
            className="input"
            inputMode="decimal"
            value={values.price}
            maxLength={16}
            placeholder="2,500"
            onChange={(e) => set('price', e.target.value)}
            {...field('price', true)}
          />
          <p className="hint" id={`${id}-price-hint`}>
            {priceRead.ok && priceRead.paise !== null ? `Guests see ${formatRupees(priceRead.paise)}.` : 'A rough price helps guests choose.'}
          </p>
          {fieldError('price')}
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-quantity`}>
            How many would you like?
          </label>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={Math.max(1, reserved)}
            max={REGISTRY_LIMITS.quantityRequired}
            value={values.quantity}
            onChange={(e) => set('quantity', e.target.value)}
            {...field('quantity', reserved > 0)}
          />
          {reserved > 0 ? (
            <p className="hint" id={`${id}-quantity-hint`}>
              Guests have reserved {reserved} so far.
            </p>
          ) : null}
          {fieldError('quantity')}
        </div>
      </div>

      <div className="field">
        <label className="label" htmlFor={`${id}-imageUrl`}>
          Picture link <span className="optional">(optional)</span>
        </label>
        <input
          className="input"
          type="url"
          inputMode="url"
          value={values.imageUrl}
          maxLength={REGISTRY_LIMITS.url}
          placeholder="https://…"
          onChange={(e) => {
            set('imageUrl', e.target.value);
            setImageFailed(null);
          }}
          {...field('imageUrl', true)}
        />
        <div className={styles.preview}>
          {preview && imageFailed !== preview ? (
            // The couple's own external link, shown as guests will see it: a plain <img>, no referrer.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className={styles.previewImage}
              src={preview}
              alt={`Preview of the picture for ${values.name.trim() || 'this gift'}`}
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(preview)}
            />
          ) : (
            <div className={styles.previewEmpty} aria-hidden="true">
              {preview ? 'Can’t load' : 'No picture'}
            </div>
          )}
          <p className="hint" id={`${id}-imageUrl-hint`} aria-live="polite">
            {preview && imageFailed === preview
              ? 'We couldn’t load a picture from this link. Right-click the picture in the shop and choose “Copy image address”.'
              : 'In the shop, right-click (or long-press) the product picture and copy the image address. Risaina links to it and never copies it.'}
          </p>
        </div>
        {fieldError('imageUrl')}
      </div>

      {picture ? (
        <PictureUpload
          slot={picture}
          name={values.name.trim() || 'this gift'}
          onUploaded={() => {
            // The API keeps the upload or the link, never both: the link is cleared to match.
            setValues((v) => ({ ...v, imageUrl: '' }));
            setImageFailed(null);
          }}
        />
      ) : null}

      <div className="field">
        <label className="label" htmlFor={`${id}-productUrl`}>
          Shop link <span className="optional">(optional)</span>
        </label>
        <input
          className="input"
          type="url"
          inputMode="url"
          value={values.productUrl}
          maxLength={REGISTRY_LIMITS.url}
          placeholder="https://…"
          onChange={(e) => set('productUrl', e.target.value)}
          {...field('productUrl', true)}
        />
        <p className="hint" id={`${id}-productUrl-hint`}>
          Where guests can buy it. They see “View in shop”.
        </p>
        {fieldError('productUrl')}
      </div>

      <div className="field">
        <label className="label" htmlFor={`${id}-description`}>
          Note for guests <span className="optional">(optional)</span>
        </label>
        <textarea
          className="textarea"
          style={{ minHeight: 88 }}
          value={values.description}
          maxLength={REGISTRY_LIMITS.description}
          placeholder="Colour, size or model you’d like…"
          onChange={(e) => set('description', e.target.value)}
          {...field('description')}
        />
        {fieldError('description')}
      </div>

      <label className="check">
        <input type="checkbox" checked={values.hidden} onChange={(e) => set('hidden', e.target.checked)} />
        <span className="check-text">
          <strong>Hide from guests for now</strong>
          <span className="hint">It stays here, with any reservations, but guests won’t see it.</span>
        </span>
      </label>

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className={styles.guestActions}>
        <button type="submit" className="btn btn-primary btn-small" disabled={pending}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {submitLabel}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
      </div>
    </form>
  );
}
