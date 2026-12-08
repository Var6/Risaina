import { NextResponse } from 'next/server';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import { exportResponse } from '@/lib/server/export';

/**
 * Dashboard → RSVPs → "Export CSV" (stage 5): streams GET /celebrations/:id/rsvps/export.csv to the browser as a
 * download, signed in with the session cookie (proxy.ts refreshes it first, as for every /dashboard path). The
 * file comes from the API as is.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!OBJECT_ID.test(id)) return NextResponse.redirect(new URL('/dashboard', request.url), 303);

  const res = await actionFetch<Response>(`/celebrations/${id}/rsvps/export.csv`, {
    raw: true,
    accept: 'text/csv',
    timeoutMs: 60_000,
  });
  if (res.ok) return exportResponse(res.data, `rsvps-${id.slice(-6)}.csv`);

  if (res.status === 401) {
    const signin = new URL('/signin', request.url);
    signin.searchParams.set('next', `/dashboard/${id}/rsvps`);
    return NextResponse.redirect(signin, 303);
  }
  const back = new URL(`/dashboard/${id}/rsvps`, request.url);
  back.searchParams.set('export', res.status === 0 ? 'asleep' : res.status === 404 ? 'missing' : 'failed');
  return NextResponse.redirect(back, 303);
}
