'use client';

import { browserPreparePhoto, PDF_MAX_BYTES } from '@/lib/image-resize';
import { isPdfFile, normalizeMedia, type OwnerMedia, type UploadAlbum } from '@/lib/media-admin';
import { readRsvpResponse, type RsvpSendResult } from '@/lib/rsvp';

export interface UploadTarget {
  celebrationId: string;
  album: UploadAlbum;
  /** To refresh the public pages right away. */
  slug: string;
  eventId?: string;
  ownerRef?: string;
  caption?: string;
}

export interface UploadCallbacks {
  onPhase?: (phase: 'preparing' | 'uploading' | 'saving') => void;
  onProgress?: (percent: number) => void;
}

const failure = (status: number, code: string): RsvpSendResult<never> => ({ ok: false, status, error: { code, message: code } });

/** POSTs the form with upload progress (fetch can't report it), and reads the `{ok, data}` answer. */
function send(url: string, form: FormData, onProgress?: (percent: number) => void): Promise<RsvpSendResult<{ media?: unknown }>> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('accept', 'application/json');
    xhr.withCredentials = true;
    xhr.timeout = 150_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.((event.loaded / event.total) * 100);
    };
    xhr.onload = () => {
      const response = new Response(xhr.responseText || 'null', {
        status: xhr.status || 500,
        headers: { 'content-type': 'application/json' },
      });
      void readRsvpResponse<{ media?: unknown }>(response).then(resolve);
    };
    xhr.onerror = () => resolve(failure(0, 'network_error'));
    xhr.ontimeout = () => resolve(failure(0, 'network_error'));
    xhr.send(form);
  });
}

/**
 * One file to the website's upload route: a photo is made smaller in the browser first (with its thumbnail and its
 * width and height); a PDF (invitations only) goes as it is. Returns the saved item, or an error code for
 * media-admin.ts mediaErrorMessage.
 */
export async function uploadFile(file: File, target: UploadTarget, callbacks: UploadCallbacks = {}): Promise<RsvpSendResult<OwnerMedia>> {
  const form = new FormData();
  form.set('album', target.album);
  form.set('slug', target.slug);
  if (target.eventId) form.set('eventId', target.eventId);
  if (target.ownerRef) form.set('ownerRef', target.ownerRef);
  if (target.caption?.trim()) form.set('caption', target.caption.trim());

  if (isPdfFile(file)) {
    if (target.album !== 'invitation') return failure(415, 'unsupported_media_type');
    if (file.size > PDF_MAX_BYTES) return failure(413, 'payload_too_large');
    form.set('file', file, 'invitation.pdf');
  } else {
    callbacks.onPhase?.('preparing');
    const photo = await browserPreparePhoto(file);
    if (!photo.ok) return failure(photo.reason === 'unreadable' ? 415 : 413, photo.reason === 'unreadable' ? 'unreadable_image' : 'payload_too_large');
    form.set('file', photo.full.blob, 'photo.jpg');
    form.set('thumb', photo.thumb.blob, 'photo.thumb.jpg');
    form.set('width', String(photo.full.width));
    form.set('height', String(photo.full.height));
  }

  callbacks.onPhase?.('uploading');
  let result = await send(`/dashboard/${target.celebrationId}/media/upload`, form, (percent) => {
    callbacks.onProgress?.(percent);
    if (percent >= 100) callbacks.onPhase?.('saving');
  });
  // Once more after a network failure, or when the website couldn't reach a sleeping API.
  if (!result.ok && (result.status === 0 || result.error.code === 'network_unavailable')) {
    callbacks.onProgress?.(0);
    result = await send(`/dashboard/${target.celebrationId}/media/upload`, form, callbacks.onProgress);
  }
  if (!result.ok) return result;
  const media = normalizeMedia(result.data.media);
  return media ? { ok: true, data: media } : failure(502, 'upload_incomplete');
}
