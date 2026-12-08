import { NextResponse } from 'next/server';
import { giftsApi } from '@/lib/gifts-admin';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import { exportResponse } from '@/lib/server/export';

/**
 * Dashboard → Money gifts → "Export CSV" (stages 7–8): streams GET /celebrations/:id/gifts/pledges/export.csv to the
 * browser as a download, signed in with the session cookie. The API builds the file (BOM, quoting, the formula
 * guard); it is passed through as is.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!OBJECT_ID.test(id)) return NextResponse.redirect(new URL('/dashboard', request.url), 303);

  const res = await actionFetch<Response>(giftsApi.exportCsv(id), { raw: true, accept: 'text/csv', timeoutMs: 60_000 });
  if (res.ok) return exportResponse(res.data, `money-gifts-${id.slice(-6)}.csv`);

  if (res.status === 401) {
    const signin = new URL('/signin', request.url);
    signin.searchParams.set('next', `/dashboard/${id}/gifts`);
    return NextResponse.redirect(signin, 303);
  }
  const back = new URL(`/dashboard/${id}/gifts`, request.url);
  back.searchParams.set('export', res.status === 0 ? 'asleep' : res.status === 404 ? 'missing' : 'failed');
  return NextResponse.redirect(back, 303);
}
