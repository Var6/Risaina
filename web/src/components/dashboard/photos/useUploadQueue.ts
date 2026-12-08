'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { fileProblem, mediaErrorMessage, type OwnerMedia, uploadReducer, uploadsBusy } from '@/lib/media-admin';
import { uploadFile, type UploadTarget } from './uploadFile';

let counter = 0;

/**
 * Several files, uploaded one after another (Vercel and a phone's connection both prefer that), each with its own row:
 * progress while it uploads, then "Added ✓" or what went wrong. Rows that worked fade into the list; errors stay
 * until dismissed.
 */
export function useUploadQueue({
  target,
  allowPdf = false,
  room,
  onUploaded,
  onStatus,
}: {
  target: UploadTarget;
  allowPdf?: boolean;
  /** How many more the album takes; files beyond it get an error row at once. */
  room: number;
  onUploaded: (media: OwnerMedia) => void;
  onStatus?: (text: string) => void;
}) {
  const [rows, dispatch] = useReducer(uploadReducer, []);
  const running = useRef(false);
  const queue = useRef<Array<{ key: string; file: File }>>([]);
  const router = useRouter();
  const latest = useRef({ target, onUploaded, onStatus });
  useEffect(() => {
    latest.current = { target, onUploaded, onStatus };
  });

  const drain = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    let added = 0;
    while (queue.current.length > 0) {
      const { key, file } = queue.current.shift()!;
      const result = await uploadFile(file, latest.current.target, {
        onPhase: (phase) => dispatch({ type: 'phase', key, phase }),
        onProgress: (progress) => dispatch({ type: 'progress', key, progress }),
      });
      if (result.ok) {
        added += 1;
        dispatch({ type: 'phase', key, phase: 'done' });
        latest.current.onUploaded(result.data);
      } else {
        if (result.status === 401) {
          router.push(`/signin?next=${encodeURIComponent(window.location.pathname)}`);
          break;
        }
        const action = latest.current.target.album === 'invitation' ? 'invitation' : 'upload';
        dispatch({ type: 'fail', key, error: mediaErrorMessage(result.error, result.status, action) });
        // The site is full: the rest would fail the same way.
        if (result.error.code === 'storage_full' || result.error.code === 'media_limit') {
          for (const rest of queue.current) dispatch({ type: 'fail', key: rest.key, error: mediaErrorMessage(result.error, result.status, action) });
          queue.current = [];
        }
      }
    }
    running.current = false;
    if (added > 0) {
      const noun = latest.current.target.album === 'invitation' ? 'item' : 'photo';
      latest.current.onStatus?.(added === 1 ? `Your ${noun} is added.` : `${added} ${noun}s are added.`);
      // The "Added ✓" rows step aside after a moment; error rows stay.
      setTimeout(() => dispatch({ type: 'clearDone' }), 2500);
    }
  }, [router]);

  const addFiles = useCallback(
    (files: FileList | File[] | null | undefined) => {
      const list = Array.from(files ?? []);
      if (list.length === 0) return;
      const fresh: Array<{ key: string; name: string; file: File; problem: string | null }> = list.map((file, index) => ({
        key: `u${++counter}`,
        name: file.name || 'Photo',
        file,
        problem: fileProblem(file, allowPdf) ?? (index >= room ? 'There’s no room for this one: the album is full.' : null),
      }));
      dispatch({ type: 'add', rows: fresh.map(({ key, name }) => ({ key, name })) });
      for (const item of fresh) {
        if (item.problem) dispatch({ type: 'fail', key: item.key, error: item.problem });
        else queue.current.push({ key: item.key, file: item.file });
      }
      void drain();
    },
    [allowPdf, room, drain],
  );

  return { rows, busy: uploadsBusy(rows), addFiles, dismiss: (key: string) => dispatch({ type: 'dismiss', key }) };
}
