import { once } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkableUrl,
  checkLink,
  createHttpsRequester,
  isPublicAddress,
  LINK_CHECK_USER_AGENT,
  type LinkCheckDeps,
  type LinkRequest,
  type LinkResponse,
  parseIPv6,
  pinnedLookup,
  type Requester,
  type Resolver,
  requestOptions,
} from '../src/lib/link-check.js';

/**
 * Stage 10 link checks (contract §5), the SSRF-sensitive part. No test here touches the real network:
 * the resolver and requester are injected, and the one socket test talks to a server on 127.0.0.1.
 */

describe('the address classifier', () => {
  const blocked = [
    // IPv4: loopback, private, link-local, CGNAT, "this network", multicast, reserved, broadcast
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.1',
    '192.168.255.255',
    '169.254.169.254',
    '169.254.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '0.0.0.0',
    '0.1.2.3',
    '224.0.0.1',
    '239.255.255.255',
    '240.0.0.1',
    '255.255.255.255',
    '192.0.2.10',
    '198.51.100.7',
    '203.0.113.9',
    '198.18.0.1',
    // IPv6: loopback, unspecified, ULA, link-local, site-local, multicast, documentation
    '::1',
    '::',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'fe80::1%eth0',
    'febf::1',
    'fec0::1',
    'ff02::1',
    '2001:db8::1',
    '2001::1', // Teredo
    '2002:c0a8:0101::1', // 6to4
    '100::1', // discard
    '64:ff9b:1::1', // local-use NAT64
    // IPv4-mapped, IPv4-compatible and NAT64 forms of blocked IPv4
    '::ffff:10.0.0.1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:192.168.1.1',
    '::ffff:a00:1', // ::ffff:10.0.0.1 in hex
    '::ffff:7f00:1', // ::ffff:127.0.0.1 in hex
    '::127.0.0.1',
    '64:ff9b::10.0.0.1',
    '64:ff9b::7f00:1',
    // not an address at all
    'localhost',
    '',
    '1.2.3',
    '999.1.1.1',
  ];
  const allowed = [
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.15.255.255', // just below 172.16/12
    '172.32.0.1', // just above
    '100.63.255.255', // just below 100.64/10
    '100.128.0.1', // just above
    '169.253.255.255',
    '11.0.0.1',
    '223.255.255.255',
    '2606:4700:4700::1111',
    '2a00:1450:4001:82a::200e',
    '2001:4860:4860::8888',
    '::ffff:8.8.8.8',
    '::ffff:808:808', // ::ffff:8.8.8.8 in hex
    '64:ff9b::8.8.8.8',
  ];
  for (const ip of blocked) {
    it(`blocks ${ip || '(empty)'}`, () => expect(isPublicAddress(ip)).toBe(false));
  }
  for (const ip of allowed) {
    it(`allows ${ip}`, () => expect(isPublicAddress(ip)).toBe(true));
  }

  it('parses IPv6 with :: and an IPv4 tail into eight groups', () => {
    expect(parseIPv6('::ffff:10.0.0.1')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0a00, 0x0001]);
    expect(parseIPv6('64:ff9b::1.2.3.4')).toEqual([0x64, 0xff9b, 0, 0, 0, 0, 0x0102, 0x0304]);
    expect(parseIPv6('2001:db8::')).toEqual([0x2001, 0xdb8, 0, 0, 0, 0, 0, 0]);
    expect(parseIPv6('1:2:3:4:5:6:7:8')).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(parseIPv6('1.2.3.4')).toBeNull();
    expect(parseIPv6('::g')).toBeNull();
  });
});

describe('URL rules', () => {
  it('only https on 443, with no credentials', () => {
    expect(checkableUrl('https://photos.example.com/a.jpg')?.hostname).toBe('photos.example.com');
    expect(checkableUrl('https://photos.example.com:443/a.jpg')).not.toBeNull();
    for (const bad of [
      'http://photos.example.com/a.jpg',
      'https://photos.example.com:8443/a.jpg',
      'https://user:pw@photos.example.com/a.jpg',
      'https://user@photos.example.com/a.jpg',
      'ftp://photos.example.com/a.jpg',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'not a url',
      `https://example.com/${'a'.repeat(2001)}`,
    ]) {
      expect(checkableUrl(bad), bad).toBeNull();
    }
  });
});

// --- checkLink with an injected resolver and requester ---------------------------------------------

type Route = { status: number; headers?: Record<string, string> } | Error | 'hang';

function fakes(dns: Record<string, string[] | Error>, routes: Record<string, Route | Route[]>) {
  const calls: LinkRequest[] = [];
  const resolver: Resolver = async (host) => {
    const answer = dns[host];
    if (!answer) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
    if (answer instanceof Error) throw answer;
    return answer.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  const counters = new Map<string, number>();
  const requester: Requester = (req) => {
    calls.push(req);
    const key = `${req.method} ${req.url.href}`;
    const anyKey = req.url.href;
    let route = routes[key] ?? routes[anyKey];
    if (Array.isArray(route)) {
      const n = counters.get(key) ?? 0;
      counters.set(key, n + 1);
      route = route[Math.min(n, route.length - 1)];
    }
    if (!route) return Promise.resolve({ status: 404, headers: {} });
    if (route === 'hang') {
      return new Promise<LinkResponse>((_resolve, reject) => {
        req.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    if (route instanceof Error) return Promise.reject(route);
    return Promise.resolve({ status: route.status, headers: route.headers ?? {} });
  };
  const deps: LinkCheckDeps = { resolver, requester, timeoutMs: 5_000, maxRedirects: 3 };
  return { deps, calls };
}

const IMG = { 'content-type': 'image/jpeg' };

describe('checkLink', () => {
  it('ok: a HEAD answered 200 with an image type; pinned to the vetted address; fixed headers', async () => {
    const { deps, calls } = fakes(
      { 'cdn.example.com': ['93.184.216.34'] },
      { 'HEAD https://cdn.example.com/a.jpg': { status: 200, headers: IMG } },
    );
    expect(await checkLink('https://cdn.example.com/a.jpg', { expectImage: true }, deps)).toEqual({
      status: 'ok',
      httpStatus: 200,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.address).toEqual({ address: '93.184.216.34', family: 4 });
    expect(calls[0]!.headers).toEqual({ 'User-Agent': LINK_CHECK_USER_AGENT, Accept: '*/*' });
    expect(Object.keys(calls[0]!.headers).map((h) => h.toLowerCase())).not.toContain('cookie');
    expect(Object.keys(calls[0]!.headers).map((h) => h.toLowerCase())).not.toContain('referer');
  });

  it('not_image: a picture link that answers with an HTML page (a Google Photos page added as a photo)', async () => {
    const { deps } = fakes(
      { 'photos.app.goo.gl': ['142.250.1.1'] },
      {
        'HEAD https://photos.app.goo.gl/abc': {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        },
      },
    );
    expect(await checkLink('https://photos.app.goo.gl/abc', { expectImage: true }, deps)).toEqual({
      status: 'not_image',
      httpStatus: 200,
    });
    // the same page as a link is fine
    expect(await checkLink('https://photos.app.goo.gl/abc', { expectImage: false }, deps)).toEqual({
      status: 'ok',
      httpStatus: 200,
    });
  });

  it('broken: 4xx, 5xx, an unknown name, a refused connection', async () => {
    const { deps } = fakes(
      {
        'gone.example.com': ['93.184.216.34'],
        'down.example.com': ['93.184.216.34'],
        'refused.example.com': ['93.184.216.34'],
      },
      {
        'HEAD https://gone.example.com/x': { status: 404 },
        'HEAD https://down.example.com/x': { status: 503 },
        'HEAD https://refused.example.com/x': new Error('connect ECONNREFUSED'),
      },
    );
    expect(await checkLink('https://gone.example.com/x', { expectImage: false }, deps)).toEqual({
      status: 'broken',
      httpStatus: 404,
    });
    expect(await checkLink('https://down.example.com/x', { expectImage: false }, deps)).toEqual({
      status: 'broken',
      httpStatus: 503,
    });
    expect(await checkLink('https://nowhere.example.com/x', { expectImage: false }, deps)).toEqual({
      status: 'broken',
      httpStatus: null,
    });
    expect(await checkLink('https://refused.example.com/x', { expectImage: false }, deps)).toEqual({
      status: 'broken',
      httpStatus: null,
    });
  });

  it('broken: the whole check has one deadline (DNS and request together)', async () => {
    const slowDns: Resolver = () => new Promise(() => undefined);
    const { deps } = fakes({}, {});
    const started = Date.now();
    expect(
      await checkLink(
        'https://slow.example.com/x',
        { expectImage: false },
        { ...deps, resolver: slowDns, timeoutMs: 50 },
      ),
    ).toEqual({ status: 'broken', httpStatus: null });
    const hang = fakes(
      { 'hang.example.com': ['93.184.216.34'] },
      { 'HEAD https://hang.example.com/x': 'hang' },
    );
    expect(
      await checkLink('https://hang.example.com/x', { expectImage: false }, { ...hang.deps, timeoutMs: 50 }),
    ).toEqual({ status: 'broken', httpStatus: null });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('blocked: a name that resolves to a private address, or any private address among several', async () => {
    const { deps, calls } = fakes(
      {
        'intranet.example.com': ['10.0.0.5'],
        'mixed.example.com': ['93.184.216.34', '127.0.0.1'],
        'mapped.example.com': ['::ffff:169.254.169.254'],
        'ula.example.com': ['fd00::1'],
      },
      {},
    );
    for (const host of ['intranet', 'mixed', 'mapped', 'ula']) {
      expect(await checkLink(`https://${host}.example.com/x`, { expectImage: false }, deps), host).toEqual({
        status: 'blocked',
        httpStatus: null,
      });
    }
    expect(calls).toHaveLength(0); // never connected
  });

  it('blocked: IP literals, wrong schemes, ports and credentials, without a DNS lookup', async () => {
    const { deps, calls } = fakes({}, {});
    for (const url of [
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://[::ffff:10.0.0.1]/x',
      'https://169.254.169.254/latest/meta-data',
      'https://2130706433/x', // 127.0.0.1 as a number: the URL parser normalises it
      'https://0x7f.1/x',
      'http://cdn.example.com/x',
      'https://cdn.example.com:8443/x',
      'https://u:p@cdn.example.com/x',
    ]) {
      expect(await checkLink(url, { expectImage: false }, deps), url).toEqual({
        status: 'blocked',
        httpStatus: null,
      });
    }
    expect(calls).toHaveLength(0);
  });

  it('a public IP literal is checked without DNS', async () => {
    const { deps, calls } = fakes({}, { 'HEAD https://93.184.216.34/x': { status: 200 } });
    expect(await checkLink('https://93.184.216.34/x', { expectImage: false }, deps)).toEqual({
      status: 'ok',
      httpStatus: 200,
    });
    expect(calls[0]!.address).toEqual({ address: '93.184.216.34', family: 4 });
  });

  it('a HEAD answered 405 or 501 is retried once as a ranged GET', async () => {
    for (const refused of [405, 501]) {
      const { deps, calls } = fakes(
        { 'cdn.example.com': ['93.184.216.34'] },
        {
          'HEAD https://cdn.example.com/a.png': { status: refused },
          'GET https://cdn.example.com/a.png': { status: 206, headers: { 'content-type': 'image/png' } },
        },
      );
      expect(await checkLink('https://cdn.example.com/a.png', { expectImage: true }, deps)).toEqual({
        status: 'ok',
        httpStatus: 206,
      });
      expect(calls.map((c) => c.method)).toEqual(['HEAD', 'GET']);
      expect(calls[1]!.headers.Range).toBe('bytes=0-0');
    }
  });

  it('follows up to 3 redirects, re-checking every hop, and gives up after that', async () => {
    const { deps, calls } = fakes(
      {
        'a.example.com': ['93.184.216.34'],
        'b.example.com': ['93.184.216.35'],
        'c.example.com': ['93.184.216.36'],
      },
      {
        'HEAD https://a.example.com/1': { status: 301, headers: { location: 'https://b.example.com/2' } },
        'HEAD https://b.example.com/2': { status: 302, headers: { location: '/3' } },
        'HEAD https://b.example.com/3': { status: 307, headers: { location: 'https://c.example.com/4' } },
        'HEAD https://c.example.com/4': { status: 200, headers: IMG },
      },
    );
    expect(await checkLink('https://a.example.com/1', { expectImage: true }, deps)).toEqual({
      status: 'ok',
      httpStatus: 200,
    });
    expect(calls.map((c) => [c.url.href, c.address.address])).toEqual([
      ['https://a.example.com/1', '93.184.216.34'],
      ['https://b.example.com/2', '93.184.216.35'],
      ['https://b.example.com/3', '93.184.216.35'],
      ['https://c.example.com/4', '93.184.216.36'],
    ]);

    const loop = fakes(
      { 'loop.example.com': ['93.184.216.34'] },
      {
        'HEAD https://loop.example.com/x': {
          status: 302,
          headers: { location: 'https://loop.example.com/x' },
        },
      },
    );
    expect(await checkLink('https://loop.example.com/x', { expectImage: false }, loop.deps)).toEqual({
      status: 'broken',
      httpStatus: 302,
    });
    expect(loop.calls).toHaveLength(4); // the first request and 3 redirects
  });

  it('a redirect to a private address, to http or to another port is blocked', async () => {
    const { deps, calls } = fakes(
      { 'cdn.example.com': ['93.184.216.34'], 'evil.example.com': ['192.168.1.1'] },
      {
        'HEAD https://cdn.example.com/private': {
          status: 302,
          headers: { location: 'https://evil.example.com/' },
        },
        'HEAD https://cdn.example.com/literal': {
          status: 302,
          headers: { location: 'https://169.254.169.254/latest/meta-data' },
        },
        'HEAD https://cdn.example.com/http': {
          status: 301,
          headers: { location: 'http://cdn.example.com/x' },
        },
        'HEAD https://cdn.example.com/port': {
          status: 301,
          headers: { location: 'https://cdn.example.com:444/x' },
        },
      },
    );
    for (const path of ['private', 'literal', 'http', 'port']) {
      expect(await checkLink(`https://cdn.example.com/${path}`, { expectImage: false }, deps), path).toEqual({
        status: 'blocked',
        httpStatus: null,
      });
    }
    // only the first hop of each was requested; nothing went to the private target
    expect(calls.every((c) => c.address.address === '93.184.216.34')).toBe(true);
  });

  it('a redirect without a Location is broken', async () => {
    const { deps } = fakes(
      { 'cdn.example.com': ['93.184.216.34'] },
      { 'HEAD https://cdn.example.com/x': { status: 302 } },
    );
    expect(await checkLink('https://cdn.example.com/x', { expectImage: false }, deps)).toEqual({
      status: 'broken',
      httpStatus: 302,
    });
  });
});

// --- the real requester: pinning, SNI and Host ------------------------------------------------------

describe('the https requester', () => {
  const req = (over: Partial<LinkRequest> = {}): LinkRequest => ({
    url: new URL('https://pinned.example.test/path/a.jpg?w=1'),
    method: 'HEAD',
    address: { address: '127.0.0.1', family: 4 },
    headers: { 'User-Agent': LINK_CHECK_USER_AGENT, Accept: '*/*' },
    signal: new AbortController().signal,
    ...over,
  });

  it('keeps the original name for Host and SNI, connects to the vetted address, reuses no socket', () => {
    const o = requestOptions(req());
    expect(o).toMatchObject({
      protocol: 'https:',
      hostname: 'pinned.example.test',
      servername: 'pinned.example.test',
      port: 443,
      path: '/path/a.jpg?w=1',
      method: 'HEAD',
      agent: false,
    });
    expect(o.headers).toEqual({ 'User-Agent': LINK_CHECK_USER_AGENT, Accept: '*/*' });
    // an IP literal has no SNI
    const literal = requestOptions(req({ url: new URL('https://[2606:4700::1]/x') }));
    expect(literal.hostname).toBe('2606:4700::1');
    expect(literal).not.toHaveProperty('servername');
  });

  it('the pinned lookup answers with the vetted address whatever it is asked, in both callback shapes', () => {
    const lookup = pinnedLookup({ address: '93.184.216.34', family: 4 }) as unknown as (
      h: string,
      o: { all?: boolean },
      cb: (...args: unknown[]) => void,
    ) => void;
    const single: unknown[] = [];
    lookup('rebound.example.com', {}, (...args) => single.push(...args));
    expect(single).toEqual([null, '93.184.216.34', 4]);
    const all: unknown[] = [];
    lookup('rebound.example.com', { all: true }, (...args) => all.push(...args));
    expect(all).toEqual([null, [{ address: '93.184.216.34', family: 4 }]]);
  });

  describe('against a local socket', () => {
    let server: Server;
    let port = 0;
    const hellos: Buffer[] = [];
    beforeAll(async () => {
      server = createServer((socket: Socket) => {
        socket.once('data', (chunk: Buffer) => {
          hellos.push(chunk);
          socket.destroy(); // no TLS here: the request fails, which is all this test needs
        });
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      port = (server.address() as { port: number }).port;
    });
    afterAll(async () => {
      server.close();
    });

    it('connects to the pinned address for a name that does not resolve, sending that name as SNI', async () => {
      const requester = createHttpsRequester({ port });
      await expect(requester(req())).rejects.toThrow();
      expect(hellos).toHaveLength(1);
      // The TLS ClientHello carries the server name in clear: the original name, not the address.
      expect(hellos[0]!.includes(Buffer.from('pinned.example.test'))).toBe(true);
    });

    it('a failed connection makes the check broken, not an error', async () => {
      const result = await checkLink(
        'https://pinned.example.test/x',
        { expectImage: false },
        {
          // a test-only resolver: the name "resolves" to a public address, the requester goes to the local port
          resolver: async () => [{ address: '93.184.216.34', family: 4 }],
          requester: (r) =>
            createHttpsRequester({ port })({ ...r, address: { address: '127.0.0.1', family: 4 } }),
          timeoutMs: 2_000,
          maxRedirects: 3,
        },
      );
      expect(result).toEqual({ status: 'broken', httpStatus: null });
    });
  });
});
