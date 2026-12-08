import { lookup as dnsLookup } from 'node:dns/promises';
import https from 'node:https';
import { isIP, isIPv4, isIPv6, type LookupFunction } from 'node:net';

/**
 * Link checks for the external links a wedding site uses (stage 10): is this https URL still there,
 * and is it an image when the couple added it as a picture? Only the status line and headers are read,
 * never the body, and nothing is downloaded or re-hosted.
 *
 * The URL comes from a user, so the check is built against SSRF (server-side request forgery):
 * - only `https:` on port 443, with no user name or password in the URL;
 * - the name is resolved first and EVERY answer must be a public address (no loopback, private,
 *   link-local, CGNAT, multicast, unspecified, reserved, IPv6 ULA or site-local, nor an IPv4-mapped,
 *   NAT64 or 6to4 form of one);
 * - the connection goes to the vetted address: `https.request` gets a `lookup` that answers with it,
 *   so a second DNS answer (DNS rebinding) can't swap it. SNI and Host stay the original name, so the
 *   certificate is checked against the name the couple gave;
 * - every redirect hop (at most 3) is checked by the same rules;
 * - one 5 s deadline covers the whole check; the socket is destroyed as soon as the headers arrive;
 * - a fixed User-Agent, and no cookies or referrer.
 * The resolver and the requester are injected, so tests never touch the real network.
 */

export type LinkStatus = 'ok' | 'broken' | 'not_image' | 'blocked' | 'unchecked';
export const LINK_STATUSES: readonly LinkStatus[] = ['ok', 'broken', 'not_image', 'blocked', 'unchecked'];
/** An external picture with one of these is left out of public pages (the cover falls back to the template). */
export const HIDDEN_IMAGE_STATUSES: ReadonlySet<string> = new Set(['broken', 'not_image', 'blocked']);

export interface LinkCheckResult {
  status: Exclude<LinkStatus, 'unchecked'>;
  /** The last HTTP status seen; null when no answer came (DNS failure, timeout, blocked). */
  httpStatus: number | null;
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}
/** Every address a name resolves to (like dns.lookup with all: true). Throws when it doesn't resolve. */
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface LinkRequest {
  url: URL;
  method: 'HEAD' | 'GET';
  /** The vetted address to connect to; the URL's host stays the SNI and Host name. */
  address: ResolvedAddress;
  headers: Record<string, string>;
  signal: AbortSignal;
}
export interface LinkResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
}
/** Sends one request and resolves with the status and headers only (the body is never read). */
export type Requester = (req: LinkRequest) => Promise<LinkResponse>;

export interface LinkChecker {
  check(url: string, opts: { expectImage: boolean }): Promise<LinkCheckResult>;
}

export const LINK_CHECK_USER_AGENT = 'RisainaLinkCheck/1.0';
export const LINK_CHECK_TIMEOUT_MS = 5_000;
export const LINK_CHECK_MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

// --- addresses --------------------------------------------------------------------------------------

function parseIPv4(ip: string): number[] | null {
  if (!isIPv4(ip)) return null;
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? parts : null;
}

/** Eight 16-bit groups, or null. Accepts `::` and an embedded dotted IPv4 tail; a zone id is dropped. */
export function parseIPv6(input: string): number[] | null {
  const ip = input.split('%')[0] ?? '';
  if (!isIPv6(ip)) return null;
  let head = ip;
  const tail: number[] = [];
  const lastColon = ip.lastIndexOf(':');
  const maybeV4 = ip.slice(lastColon + 1);
  if (maybeV4.includes('.')) {
    const v4 = parseIPv4(maybeV4);
    if (!v4) return null;
    tail.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
    head = ip.slice(0, lastColon + 1);
    // Drop the ':' before the IPv4 part, unless it is the second half of a '::'.
    if (!head.endsWith('::')) head = head.slice(0, -1);
  }
  const toGroups = (s: string): number[] => (s === '' ? [] : s.split(':').map((g) => Number.parseInt(g, 16)));
  let groups: number[];
  if (head.includes('::')) {
    const [l = '', r = ''] = head.split('::');
    const left = toGroups(l);
    const right = toGroups(r);
    const missing = 8 - tail.length - left.length - right.length;
    if (missing < 0) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right, ...tail];
  } else {
    groups = [...toGroups(head), ...tail];
  }
  if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null;
  return groups;
}

function v4InRange(ip: number[], base: [number, number, number, number], bits: number): boolean {
  const toInt = (p: number[]) => ((p[0]! << 24) | (p[1]! << 16) | (p[2]! << 8) | p[3]!) >>> 0;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (toInt(ip) & mask) >>> 0 === (toInt(base) & mask) >>> 0;
}

/** IPv4 ranges a link check must never reach: every special-purpose block, not only RFC 1918. */
const BLOCKED_V4: [[number, number, number, number], number][] = [
  [[0, 0, 0, 0], 8], // "this network", unspecified
  [[10, 0, 0, 0], 8], // private
  [[100, 64, 0, 0], 10], // CGNAT (shared address space)
  [[127, 0, 0, 0], 8], // loopback
  [[169, 254, 0, 0], 16], // link-local (cloud metadata lives here)
  [[172, 16, 0, 0], 12], // private
  [[192, 0, 0, 0], 24], // IETF protocol assignments
  [[192, 0, 2, 0], 24], // documentation (TEST-NET-1)
  [[192, 88, 99, 0], 24], // 6to4 relay anycast (deprecated)
  [[192, 168, 0, 0], 16], // private
  [[198, 18, 0, 0], 15], // benchmarking
  [[198, 51, 100, 0], 24], // documentation (TEST-NET-2)
  [[203, 0, 113, 0], 24], // documentation (TEST-NET-3)
  [[224, 0, 0, 0], 4], // multicast
  [[240, 0, 0, 0], 4], // reserved, and 255.255.255.255 broadcast
];

function isBlockedV4(ip: number[]): boolean {
  return BLOCKED_V4.some(([base, bits]) => v4InRange(ip, base, bits));
}

function embeddedV4(g: number[], hi: number, lo: number): number[] {
  return [g[hi]! >> 8, g[hi]! & 0xff, g[lo]! >> 8, g[lo]! & 0xff];
}

function isBlockedV6(g: number[]): boolean {
  // IPv4-mapped ::ffff:a.b.c.d: judged as the IPv4 address it is.
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return isBlockedV4(embeddedV4(g, 6, 7));
  }
  // NAT64 64:ff9b::/96: judged as the embedded IPv4 address.
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return isBlockedV4(embeddedV4(g, 6, 7));
  }
  // Only global unicast 2000::/3 is reachable. That rules out :: and ::1, IPv4-compatible ::/96, the
  // discard prefix 100::/64, local-use NAT64 64:ff9b:1::/48, ULA fc00::/7, link-local fe80::/10,
  // site-local fec0::/10 and multicast ff00::/8.
  if ((g[0]! & 0xe000) !== 0x2000) return true;
  if (g[0] === 0x2001 && g[1]! < 0x200) return true; // 2001::/23 IETF special purpose (Teredo, ORCHID, …)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (g[0] === 0x2002) return true; // 6to4 (deprecated; it embeds an IPv4 address)
  if (g[0] === 0x3fff && g[1]! < 0x1000) return true; // 3fff::/20 documentation
  return false;
}

/**
 * Whether a link check may connect to this address. Anything that isn't a well-formed public IPv4 or
 * IPv6 address is blocked, so a parsing surprise fails closed.
 */
export function isPublicAddress(address: string): boolean {
  const v4 = parseIPv4(address);
  if (v4) return !isBlockedV4(v4);
  const v6 = parseIPv6(address);
  if (v6) return !isBlockedV6(v6);
  return false;
}

// --- URLs -------------------------------------------------------------------------------------------

/** https on 443 with no credentials; the URL to check, or null when it fails the rules. */
export function checkableUrl(raw: string | URL): URL | null {
  let url: URL;
  try {
    url = typeof raw === 'string' ? new URL(raw) : raw;
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.port !== '' && url.port !== '443') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '' || url.href.length > 2000) return null;
  return url;
}

/** The URL's host as a resolver or socket wants it (IPv6 literals lose their brackets). */
export function bareHost(url: URL): string {
  const h = url.hostname;
  return h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
}

// --- the default resolver and requester -------------------------------------------------------------

export const systemResolver: Resolver = async (hostname) => {
  const answers = await dnsLookup(hostname, { all: true, verbatim: true });
  return answers.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
};

/**
 * A `lookup` for net/tls that always answers with the vetted address, whatever name it is asked about,
 * in both callback shapes (Node asks with `all: true` when it tries address families in turn).
 */
export function pinnedLookup(address: ResolvedAddress): LookupFunction {
  return ((_hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    if (options?.all) callback(null, [{ address: address.address, family: address.family }]);
    else callback(null, address.address, address.family);
  }) as unknown as LookupFunction;
}

/** The options of the one request a hop makes; exported so tests can check SNI, Host and pinning. */
export function requestOptions(req: LinkRequest, port = 443): https.RequestOptions {
  const host = bareHost(req.url);
  return {
    protocol: 'https:',
    hostname: host, // the Host header and, for a name, the SNI
    ...(isIP(host) ? {} : { servername: host }),
    port,
    path: `${req.url.pathname}${req.url.search}`,
    method: req.method,
    headers: req.headers,
    lookup: pinnedLookup(req.address),
    agent: false, // a fresh connection: a pooled socket to another address is never reused
    signal: req.signal,
  };
}

/**
 * The real requester: one https request to the pinned address. Resolves on the response headers and
 * destroys the socket at once, so the body is never read. `port` exists for tests only.
 */
export function createHttpsRequester(opts: { port?: number } = {}): Requester {
  return (req) =>
    new Promise<LinkResponse>((resolve, reject) => {
      const r = https.request(requestOptions(req, opts.port ?? 443));
      r.once('response', (res) => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers });
        res.destroy();
        r.destroy();
      });
      r.once('error', reject);
      r.end();
    });
}

// --- the check --------------------------------------------------------------------------------------

export interface LinkCheckDeps {
  resolver: Resolver;
  requester: Requester;
  timeoutMs: number;
  maxRedirects: number;
}

function header(res: LinkResponse, name: string): string | null {
  const v = res.headers[name] ?? res.headers[name.toLowerCase()];
  if (Array.isArray(v)) return v[0] ?? null;
  return typeof v === 'string' ? v : null;
}

function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('timeout'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('timeout'));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

/** Checks one URL under the rules above. Never throws. */
export async function checkLink(
  rawUrl: string,
  opts: { expectImage: boolean },
  deps: LinkCheckDeps,
): Promise<LinkCheckResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  const { signal } = controller;
  const headers = { 'User-Agent': LINK_CHECK_USER_AGENT, Accept: '*/*' };
  try {
    let url = checkableUrl(rawUrl);
    for (let hop = 0; ; hop++) {
      if (!url) return { status: 'blocked', httpStatus: null };
      const host = bareHost(url);
      let addresses: ResolvedAddress[];
      if (isIP(host)) {
        addresses = [{ address: host, family: isIP(host) === 6 ? 6 : 4 }];
      } else {
        try {
          addresses = await abortable(deps.resolver(host), signal);
        } catch {
          return { status: 'broken', httpStatus: null }; // no such name, or the deadline passed
        }
      }
      if (addresses.length === 0) return { status: 'broken', httpStatus: null };
      // One bad answer blocks the whole name: a mixed answer is how rebinding attacks start.
      if (!addresses.every((a) => isPublicAddress(a.address))) return { status: 'blocked', httpStatus: null };
      const address = addresses[0]!;

      const send = (method: 'HEAD' | 'GET') =>
        abortable(
          deps.requester({
            url: url!,
            method,
            address,
            headers: method === 'GET' ? { ...headers, Range: 'bytes=0-0' } : headers,
            signal,
          }),
          signal,
        );
      let res = await send('HEAD');
      // Some servers refuse HEAD: one retry as a ranged GET (the body is still never read).
      if (res.status === 405 || res.status === 501) res = await send('GET');

      if (REDIRECTS.has(res.status)) {
        const location = header(res, 'location');
        if (!location || hop >= deps.maxRedirects) return { status: 'broken', httpStatus: res.status };
        let next: URL;
        try {
          next = new URL(location, url);
        } catch {
          return { status: 'broken', httpStatus: res.status };
        }
        url = checkableUrl(next);
        continue;
      }
      if (res.status >= 200 && res.status < 300) {
        if (opts.expectImage) {
          const type = (header(res, 'content-type') ?? '').trim().toLowerCase();
          if (!type.startsWith('image/')) return { status: 'not_image', httpStatus: res.status };
        }
        return { status: 'ok', httpStatus: res.status };
      }
      return { status: 'broken', httpStatus: res.status };
    }
  } catch {
    return { status: 'broken', httpStatus: null }; // timeout, refused, reset, TLS failure
  } finally {
    clearTimeout(timer);
  }
}

/** The production checker, or one with injected parts (tests). */
export function createLinkChecker(deps: Partial<LinkCheckDeps> = {}): LinkChecker {
  const full: LinkCheckDeps = {
    resolver: deps.resolver ?? systemResolver,
    requester: deps.requester ?? createHttpsRequester(),
    timeoutMs: deps.timeoutMs ?? LINK_CHECK_TIMEOUT_MS,
    maxRedirects: deps.maxRedirects ?? LINK_CHECK_MAX_REDIRECTS,
  };
  return { check: (url, opts) => checkLink(url, opts, full) };
}
