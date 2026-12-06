import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxyHeaders, webProxySecret } from '@/lib/server/proxy-headers';
import { backendFetch } from '@/lib/session/backend';

describe('proxyHeaders', () => {
  it('adds the client IP and the secret when a secret is set', () => {
    expect(proxyHeaders('203.0.113.7', 's3cret')).toEqual({
      'x-risaina-client-ip': '203.0.113.7',
      'x-risaina-proxy': 's3cret',
    });
  });

  it('adds nothing without a secret or without an IP', () => {
    expect(proxyHeaders('203.0.113.7', null)).toEqual({});
    expect(proxyHeaders(null, 's3cret')).toEqual({});
    expect(proxyHeaders('  ', 's3cret')).toEqual({});
  });

  it('drops a value that could split headers', () => {
    expect(proxyHeaders('1.2.3.4\r\nx-evil: 1', 's3cret')).toEqual({});
  });

  it('reads WEB_PROXY_SECRET, treating blank as unset', () => {
    expect(webProxySecret({ WEB_PROXY_SECRET: ' abc ' })).toBe('abc');
    expect(webProxySecret({ WEB_PROXY_SECRET: '' })).toBeNull();
    expect(webProxySecret({})).toBeNull();
  });
});

describe('backendFetch and the proxy secret', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function sentHeaders(clientIp: string | null): Promise<Record<string, string>> {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true }));
    await backendFetch('/health', { clientIp, fetchImpl: fetchImpl as unknown as typeof fetch });
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    return init.headers as Record<string, string>;
  }

  it('sends X-Risaina-Client-IP and X-Risaina-Proxy, and keeps X-Forwarded-For, when the secret is set', async () => {
    vi.stubEnv('WEB_PROXY_SECRET', 'shared-secret');
    const headers = await sentHeaders('198.51.100.4');
    expect(headers['x-forwarded-for']).toBe('198.51.100.4');
    expect(headers['x-risaina-client-ip']).toBe('198.51.100.4');
    expect(headers['x-risaina-proxy']).toBe('shared-secret');
  });

  it('sends only X-Forwarded-For when the secret is unset', async () => {
    vi.stubEnv('WEB_PROXY_SECRET', '');
    const headers = await sentHeaders('198.51.100.4');
    expect(headers['x-forwarded-for']).toBe('198.51.100.4');
    expect(headers['x-risaina-client-ip']).toBeUndefined();
    expect(headers['x-risaina-proxy']).toBeUndefined();
  });

  it('never sends the secret on its own, without a visitor IP', async () => {
    vi.stubEnv('WEB_PROXY_SECRET', 'shared-secret');
    const headers = await sentHeaders(null);
    expect(headers['x-risaina-proxy']).toBeUndefined();
  });
});
