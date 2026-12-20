/**
 * One rule for every address the API calls because somebody supplied it
 * (RANCH-79): a knowledge page, a sitemap, a peer's card and interface, a
 * tool server and the sign-in endpoints its documents announce, a template
 * repository, an archive link.
 *
 * The rule: https only, no credentials in the address, and every address the
 * name resolves to is a public one. Two exceptions, and no third:
 *   - a host the Owner named on the internal host list
 *     (`security.internal_hosts`) is called over http or https wherever it
 *     resolves: the installation's own services live on private names;
 *   - a run from source (no baked `RANCH_VERSION`, `isReleasedBuild`) may
 *     call the developer's own machine, loopback, over plain http. Any other
 *     private address goes on the list in a run from source too.
 *
 * What was verified before this was written (T109), with a script that pins
 * a name that does not exist onto a closed loopback port and reads which
 * error comes back, on Node 24, on Bun 1.4.3 and on Bun 1.4.4, the version
 * of the API image:
 *   - `node:http` and `node:https` honour a pinned `lookup` on all three:
 *     the lookup is called once and the connection goes to the address it
 *     answered (ECONNREFUSED on the pinned address, not ENOTFOUND). So the
 *     address that was checked is the address that is called, with no
 *     second resolution in between, and TLS still checks the certificate
 *     against the name. `outsideFetch` below is built on that.
 *   - The tool protocol SDK (1.10.0) does NOT take a fetch for its requests:
 *     the streamable HTTP transport calls the global `fetch` for every POST
 *     and for its event stream, and the SSE transport takes one only for
 *     the event stream. So the tool server probe does not use the SDK's
 *     transports: `mcpServer/data/mcpProbe.transport.ts` speaks the two
 *     of them over `outsideFetch`, pinned like every other call.
 *
 * A refusal says what was refused and what to do about it, and never what a
 * name resolved to: "did not resolve to a public address" is one sentence
 * for a name that does not exist and for a name that answers inside the
 * network, so the check cannot be used to map that network.
 *
 * Pure: no framework, no settings, no slice. `OutsideAddressService` beside
 * this file reads the policy and is what the slices inject.
 */
import * as dns from 'node:dns/promises';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import { Readable, Transform, pipeline } from 'node:stream';
import * as zlib from 'node:zlib';
import { SHOWN_SCHEME_CHARS, cutRemoteText, shownHost } from '../remoteText';

/** The code every refusal of this rule carries. */
export const OUTSIDE_ADDRESS_REFUSED = 'OUTSIDE_ADDRESS_REFUSED';

export const OutsideAddressReasons = {
  /** Not an https address (or not an address at all). */
  Scheme: 'scheme',
  /** A user name or a password inside the address. */
  Credentials: 'credentials',
  /** A name that is local by its spelling. */
  PrivateHost: 'private_host',
  /** An address literal that is not a public one. */
  PrivateAddress: 'private_address',
  /** The name did not resolve to public addresses only. */
  Unresolved: 'unresolved',
  /** A redirect that is not followed, or that leads somewhere refused. */
  Redirect: 'redirect',
} as const;

export type OutsideAddressReasonTypes =
  (typeof OutsideAddressReasons)[keyof typeof OutsideAddressReasons];

/** Where the Owner allows a host; every hint names the same place. */
const INTERNAL_HOSTS_HINT =
  'If it is a host of this installation, the Owner can allow it under ' +
  'Settings → Internal hosts.';

/**
 * A refused address. `message` is for the person who supplied it, `reason`
 * for code; `logDetail` tells a lookup that failed from one that answered
 * inside, for the API's own log and never for an answer.
 */
export class OutsideAddressRefused extends Error {
  readonly code = OUTSIDE_ADDRESS_REFUSED;

  constructor(
    readonly reason: OutsideAddressReasonTypes,
    message: string,
    /** The host the refusal is about, lower-case; '' when there is none. */
    readonly host: string = '',
    readonly logDetail: 'lookup_failed' | 'not_public' | null = null,
  ) {
    super(message);
    this.name = 'OutsideAddressRefused';
  }
}

export interface IOutsideAddressPolicy {
  /** The Owner's list: lower-case `host` or `host:port`. */
  internalHosts: readonly string[];
  /** No baked version: the developer's own machine is allowed over http. */
  runFromSource: boolean;
}

export interface IOutsideAddressShape {
  url: URL;
  /** Lower-case, without brackets and without a trailing dot. */
  host: string;
  /** The host is on the Owner's list. */
  internal: boolean;
  /**
   * A run from source only: the name is judged when it is called, and
   * passes if it resolves to this machine (any scheme) or to public
   * addresses (https).
   */
  judgedAtCall: boolean;
}

export interface IOutsideAddress {
  address: string;
  family: 4 | 6;
}

export interface IResolvedOutsideAddress extends IOutsideAddressShape {
  /** Every address the name resolved to; each one passed the rule. */
  addresses: IOutsideAddress[];
}

export type OutsideLookupFn = (
  host: string,
) => Promise<Array<{ address: string; family: number }>>;

const systemLookup: OutsideLookupFn = (host) => dns.lookup(host, { all: true });

// ── Addresses ────────────────────────────────────────────────

function v4Octets(address: string): number[] | null {
  if (net.isIP(address) !== 4) return null;
  return address.split('.').map(Number);
}

/** The eight groups of an IPv6 address, or null. */
function v6Groups(address: string): number[] | null {
  const bare = address.split('%', 1)[0];
  if (net.isIP(bare) !== 6) return null;
  let text = bare.toLowerCase();
  // A dotted tail (`::ffff:10.0.0.1`) is two groups.
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const tail = v4Octets(dotted[2]);
    if (!tail) return null;
    text =
      dotted[1] +
      ((tail[0] << 8) | tail[1]).toString(16) +
      ':' +
      ((tail[2] << 8) | tail[3]).toString(16);
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const groups = [
    ...head,
    ...new Array<string>(missing).fill('0'),
    ...tail,
  ].map((group) => parseInt(group, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

/** 127.0.0.0/8 and ::1: the machine the process runs on. */
export function isLoopbackAddress(address: string): boolean {
  const v4 = v4Octets(address);
  if (v4) return v4[0] === 127;
  const v6 = v6Groups(address);
  return Boolean(v6 && v6.slice(0, 7).every((g) => g === 0) && v6[7] === 1);
}

/**
 * Whether an address literal is one of the public internet. The list is the
 * union of the three checks this file replaces, and what all three missed:
 * multicast and reserved space, the benchmark and protocol-assignment
 * blocks, and the IPv6 forms that carry an IPv4 address inside a prefix that
 * looks public (6to4, Teredo) or under the translation prefix.
 */
export function isPublicAddress(address: string): boolean {
  const v4 = v4Octets(address);
  if (v4) {
    const [a, b, c] = v4;
    return !(
      a === 0 || // "this network"
      a === 10 || // private
      a === 127 || // loopback
      (a === 100 && b >= 64 && b <= 127) || // shared address space
      (a === 169 && b === 254) || // link-local, cloud metadata
      (a === 172 && b >= 16 && b <= 31) || // private
      (a === 192 && b === 0 && c === 0) || // protocol assignments
      (a === 192 && b === 0 && c === 2) || // documentation
      (a === 192 && b === 88 && c === 99) || // 6to4 relay
      (a === 192 && b === 168) || // private
      (a === 198 && (b === 18 || b === 19)) || // benchmarking
      (a === 198 && b === 51 && c === 100) || // documentation
      (a === 203 && b === 0 && c === 113) || // documentation
      a >= 224 // multicast, reserved, broadcast
    );
  }
  const v6 = v6Groups(address);
  if (!v6) return false;
  // Global unicast (2000::/3) only: loopback, link-local, unique-local,
  // mapped IPv4, the translation prefix and multicast all fall outside it.
  if (v6[0] < 0x2000 || v6[0] > 0x3fff) return false;
  // Inside it, the prefixes that are not a host of the public internet:
  // protocol assignments with Teredo (2001::/23), documentation
  // (2001:db8::/32) and 6to4 (2002::/16), which embeds an IPv4 address.
  if (v6[0] === 0x2001 && v6[1] <= 0x01ff) return false;
  if (v6[0] === 0x2001 && v6[1] === 0x0db8) return false;
  if (v6[0] === 0x2002) return false;
  // The second documentation prefix (3fff::/20).
  if (v6[0] === 0x3fff && v6[1] <= 0x0fff) return false;
  return true;
}

// ── Names ────────────────────────────────────────────────────

function bareHost(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

function isLoopbackName(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost');
}

/**
 * A name that cannot be a host of the public internet by its spelling: the
 * local names, a single label (a cluster service, a machine on the LAN),
 * and digits that are not an address (`fetch` would still connect to some
 * of those spellings).
 */
function isPrivateName(host: string): boolean {
  return (
    isLoopbackName(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.') ||
    /^[\d.]+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host)
  );
}

function defaultPort(protocol: string): string {
  return protocol === 'https:' ? '443' : '80';
}

// An underscore is not a DNS label character and is common in the service
// names of a compose stack, which is what this list is for.
const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9_-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9_-]*[a-z0-9])?)*$/;

/** `host`, `host:port`, an address, `[v6]:port`: the parts, or null. */
function splitHostEntry(entry: string): { host: string; port: string } | null {
  const text = entry.trim().toLowerCase();
  if (!text) return null;
  let host = text;
  let port = '';
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
  if (bracketed) {
    host = bracketed[1];
    port = bracketed[2] ?? '';
    if (net.isIP(host) !== 6) return null;
  } else if (net.isIP(text) === 6) {
    host = text;
  } else {
    const colon = text.lastIndexOf(':');
    if (colon !== -1) {
      host = text.slice(0, colon);
      port = text.slice(colon + 1);
      if (!/^\d+$/.test(port)) return null;
    }
    if (net.isIP(host) === 0 && !HOST_NAME.test(host)) return null;
  }
  if (port && (Number(port) < 1 || Number(port) > 65535)) return null;
  return { host, port };
}

/**
 * Why a value is not an entry of the internal host list, in words for the
 * Owner who typed it; null when it is one. An entry is a host name or an
 * address, optionally with a port: no scheme, no path, no wildcard and no
 * range, so that one entry allows one host and can be read as such.
 */
export function internalHostRefusal(entry: unknown): string | null {
  if (typeof entry !== 'string' || !entry.trim()) {
    return 'An entry is a host name or an address, optionally with a port.';
  }
  const text = entry.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    return `«${text}» carries a scheme. Name the host alone, for example wiki.example.com or wiki.example.com:8080.`;
  }
  if (text.includes('*') || text.includes('/')) {
    return `«${text}» is a pattern, a range or a path. An entry names one host, for example wiki.example.com or 10.0.0.7:9000.`;
  }
  if (!splitHostEntry(text)) {
    return `«${text}» is not a host name or an address with an optional port.`;
  }
  return null;
}

/** An entry in the one spelling the list is compared in; null if not one. */
export function normalizeInternalHost(entry: unknown): string | null {
  if (typeof entry !== 'string' || internalHostRefusal(entry)) return null;
  const parts = splitHostEntry(entry);
  if (!parts) return null;
  const host = net.isIP(parts.host) === 6 ? `[${parts.host}]` : parts.host;
  return parts.port ? `${host}:${parts.port}` : host;
}

/**
 * The stored list as the rule reads it. Tolerant on purpose: a row somebody
 * wrote past the write check must not stop every outside call, so what is
 * not an entry is dropped and the rest holds.
 */
export function parseInternalHosts(value: unknown): string[] {
  let list: unknown = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  for (const entry of list) {
    const normal = normalizeInternalHost(entry);
    if (normal) seen.add(normal);
  }
  return [...seen];
}

/**
 * The entry that would allow this address: its host, with the port when the
 * address names one. Null for something that is not an http(s) address.
 */
export function internalHostOf(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(String(rawUrl).trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = bareHost(url.hostname);
  if (!host) return null;
  const shown = net.isIP(host) === 6 ? `[${host}]` : host;
  return url.port ? `${shown}:${url.port}` : shown;
}

function onInternalList(
  policy: IOutsideAddressPolicy,
  host: string,
  port: string,
): boolean {
  const shown = net.isIP(host) === 6 ? `[${host}]` : host;
  return policy.internalHosts.some(
    (entry) => entry === shown || entry === `${shown}:${port}`,
  );
}

// ── The check ────────────────────────────────────────────────

const HTTPS_ONLY = 'Only https addresses are accepted';

function refuseScheme(url: URL | null, host: string): OutsideAddressRefused {
  if (!url) {
    return new OutsideAddressRefused(
      OutsideAddressReasons.Scheme,
      `This is not a web address. ${HTTPS_ONLY}.`,
    );
  }
  if (url.protocol === 'http:') {
    return new OutsideAddressRefused(
      OutsideAddressReasons.Scheme,
      `${HTTPS_ONLY}, and «${shownHost(host)}» was given over plain http. ${INTERNAL_HOSTS_HINT}`,
      host,
    );
  }
  return new OutsideAddressRefused(
    OutsideAddressReasons.Scheme,
    `${HTTPS_ONLY}, and this one starts with «${cutRemoteText(url.protocol, SHOWN_SCHEME_CHARS)}».`,
    host,
  );
}

/**
 * Save time: what can be told from the address as typed. Scheme,
 * credentials, the host as a literal. No network.
 */
export function checkOutsideAddressShape(
  raw: string | URL,
  policy: IOutsideAddressPolicy,
): IOutsideAddressShape {
  let url: URL;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw refuseScheme(null, '');
  }
  const host = bareHost(url.hostname);
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !host) {
    throw refuseScheme(url, host);
  }
  if (url.username || url.password) {
    throw new OutsideAddressRefused(
      OutsideAddressReasons.Credentials,
      `The address of «${shownHost(host)}» carries a user name or a password. Give the address without them.`,
      host,
    );
  }

  const port = url.port || defaultPort(url.protocol);
  if (onInternalList(policy, host, port)) {
    return { url, host, internal: true, judgedAtCall: false };
  }

  const literal = net.isIP(host) !== 0;
  const loopback = literal ? isLoopbackAddress(host) : isLoopbackName(host);
  // The developer's own machine, in a run from source, over either scheme.
  if (policy.runFromSource && loopback) {
    return { url, host, internal: false, judgedAtCall: false };
  }
  // A name in a run from source may still be this machine under another
  // name (`host.k3d.internal`): only its resolution can say.
  if (policy.runFromSource && !literal) {
    return { url, host, internal: false, judgedAtCall: true };
  }

  if (url.protocol !== 'https:') throw refuseScheme(url, host);
  if (literal) {
    if (!isPublicAddress(host)) {
      throw new OutsideAddressRefused(
        OutsideAddressReasons.PrivateAddress,
        `«${shownHost(host)}» is not a public address. ${INTERNAL_HOSTS_HINT}`,
        host,
      );
    }
    return { url, host, internal: false, judgedAtCall: false };
  }
  if (isPrivateName(host)) {
    throw new OutsideAddressRefused(
      OutsideAddressReasons.PrivateHost,
      `«${shownHost(host)}» is a local or private name. ${INTERNAL_HOSTS_HINT}`,
      host,
    );
  }
  return { url, host, internal: false, judgedAtCall: false };
}

function refuseUnresolved(
  host: string,
  logDetail: 'lookup_failed' | 'not_public',
): OutsideAddressRefused {
  return new OutsideAddressRefused(
    OutsideAddressReasons.Unresolved,
    `«${shownHost(host)}» did not resolve to a public address, so it is not called. Check the name. ${INTERNAL_HOSTS_HINT}`,
    host,
    logDetail,
  );
}

/**
 * Call time: the shape check, then every address the name resolves to. The
 * answer carries those addresses, and the caller connects to them and to
 * nothing it resolves again.
 */
export async function resolveOutsideAddress(
  raw: string | URL,
  policy: IOutsideAddressPolicy,
  lookup: OutsideLookupFn = systemLookup,
): Promise<IResolvedOutsideAddress> {
  const shape = checkOutsideAddressShape(raw, policy);
  const kind = net.isIP(shape.host);
  if (kind !== 0) {
    // A literal was judged by the shape check (or is on the list).
    return {
      ...shape,
      addresses: [{ address: shape.host, family: kind === 6 ? 6 : 4 }],
    };
  }

  let answers: Array<{ address: string; family: number }>;
  try {
    answers = await lookup(shape.host);
  } catch {
    throw refuseUnresolved(shape.host, 'lookup_failed');
  }
  const addresses: IOutsideAddress[] = (answers ?? [])
    .filter((a) => a && net.isIP(a.address) !== 0)
    .map((a) => ({
      address: a.address,
      family: net.isIP(a.address) === 6 ? 6 : 4,
    }));
  if (addresses.length === 0) {
    throw refuseUnresolved(shape.host, 'lookup_failed');
  }
  if (shape.internal) return { ...shape, addresses };

  const allPublic = addresses.every((a) => isPublicAddress(a.address));
  if (policy.runFromSource) {
    if (addresses.every((a) => isLoopbackAddress(a.address))) {
      return { ...shape, addresses };
    }
    // Judged here because the shape check could not: a name over plain
    // http that is not this machine.
    if (shape.url.protocol !== 'https:') {
      throw refuseScheme(shape.url, shape.host);
    }
    if (shape.judgedAtCall && allPublic && isPrivateName(shape.host)) {
      // A private spelling that answers publicly is still not a host of
      // the public internet by its name; say so as a released build would.
      throw new OutsideAddressRefused(
        OutsideAddressReasons.PrivateHost,
        `«${shownHost(shape.host)}» is a local or private name. ${INTERNAL_HOSTS_HINT}`,
        shape.host,
      );
    }
  }
  if (!allPublic) throw refuseUnresolved(shape.host, 'not_public');
  return { ...shape, addresses };
}

// ── The request ──────────────────────────────────────────────

export interface IOutsideRequest {
  url: URL;
  method: string;
  /** Lower-case names. */
  headers: Record<string, string>;
  body: Buffer | null;
  /** The addresses that passed the check: the only ones to connect to. */
  addresses: IOutsideAddress[];
  signal: AbortSignal | null;
}

export interface IOutsideAnswer {
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  body: Readable | null;
}

export type OutsideTransportFn = (
  request: IOutsideRequest,
) => Promise<IOutsideAnswer>;

export interface IOutsideFetchExtras {
  /**
   * How many redirects to follow, each under the whole rule. Default 0: a
   * 3xx is handed back as it is, and the caller says what it means.
   */
  maxRedirects?: number;
  /** The whole exchange, redirects and body included. */
  timeoutMs?: number;
  /** Reading the answer fails past this many bytes. */
  maxBytes?: number;
}

export type OutsideFetchInit = Omit<RequestInit, 'body'> &
  IOutsideFetchExtras & {
    body?: string | URLSearchParams | Uint8Array | ArrayBuffer | null;
  };

export interface IOutsideFetchDeps {
  lookup?: OutsideLookupFn;
  transport?: OutsideTransportFn;
}

/** No body by definition: `Response` refuses one for these. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** The addresses in the order to try them: IPv4 first. */
function v4First(addresses: IOutsideAddress[]): IOutsideAddress[] {
  return [
    ...addresses.filter((a) => a.family === 4),
    ...addresses.filter((a) => a.family !== 4),
  ];
}

/**
 * The transport: `node:http(s)` with the name pinned to the checked
 * addresses through the request's own `lookup`. The certificate is still
 * checked against the name. One connection per request and none kept, so no
 * socket outlives the check that allowed it.
 */
const nodeTransport: OutsideTransportFn = (request) =>
  new Promise<IOutsideAnswer>((resolve, reject) => {
    const { url } = request;
    const secure = url.protocol === 'https:';
    const host = bareHost(url.hostname);
    const pinned = v4First(request.addresses);
    const req = (secure ? https : http).request(
      {
        protocol: url.protocol,
        hostname: host,
        port: url.port || defaultPort(url.protocol),
        path: `${url.pathname}${url.search}`,
        method: request.method,
        headers: { ...request.headers, connection: 'close' },
        agent: false,
        ...(secure && net.isIP(host) === 0 ? { servername: host } : {}),
        // The pin. Whatever the resolver would say now is not asked.
        lookup: (_host, options, callback) => {
          const all =
            typeof options === 'object' && options !== null && options.all;
          if (all) {
            (callback as unknown as (e: null, list: IOutsideAddress[]) => void)(
              null,
              pinned,
            );
          } else {
            (
              callback as unknown as (
                e: null,
                address: string,
                family: number,
              ) => void
            )(null, pinned[0].address, pinned[0].family);
          }
        },
      },
      (res) => {
        const headers: Array<[string, string]> = [];
        for (let i = 0; i + 1 < res.rawHeaders.length; i += 2) {
          headers.push([res.rawHeaders[i], res.rawHeaders[i + 1]]);
        }
        resolve({
          status: res.statusCode ?? 0,
          statusText: res.statusMessage ?? '',
          headers,
          body: res,
        });
      },
    );
    const { signal } = request;
    const abort = () => {
      const reason: unknown = signal?.reason;
      req.destroy(
        reason instanceof Error ? reason : new Error('The request was aborted'),
      );
    };
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    req.on('error', reject);
    req.on('close', () => signal?.removeEventListener('abort', abort));
    req.end(request.body ?? undefined);
  });

function headerRecord(init: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!init) return out;
  new Headers(init).forEach((value, name) => {
    out[name.toLowerCase()] = value;
  });
  return out;
}

function bodyBuffer(body: OutsideFetchInit['body']): Buffer | null {
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString());
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  throw new TypeError('An outside request carries text or bytes as its body');
}

function drain(answer: IOutsideAnswer): void {
  answer.body?.resume();
}

/** Reading an answer past the `maxBytes` its caller allowed. */
export class OutsideAnswerTooLarge extends Error {
  constructor(readonly maxBytes: number) {
    super(`The answer is larger than the ${maxBytes} bytes allowed`);
    this.name = 'OutsideAnswerTooLarge';
  }
}

function capped(maxBytes: number): Transform {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.length;
      if (total > maxBytes) {
        callback(new OutsideAnswerTooLarge(maxBytes));
        return;
      }
      callback(null, chunk);
    },
  });
}

function decoder(encoding: string): Transform | null {
  switch (encoding.trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip();
    case 'deflate':
      return zlib.createInflate();
    case 'br':
      return zlib.createBrotliDecompress();
    default:
      return null;
  }
}

function toResponse(
  answer: IOutsideAnswer,
  method: string,
  maxBytes: number | undefined,
): Response {
  if (answer.status < 200 || answer.status > 599) {
    drain(answer);
    throw new Error(`The answer carried the status ${answer.status}`);
  }
  const headers = new Headers();
  let encoding = '';
  for (const [name, value] of answer.headers) {
    if (name.toLowerCase() === 'content-encoding') encoding = value;
    try {
      headers.append(name, value);
    } catch {
      // A header the platform will not carry is left out, not fatal.
    }
  }
  const empty =
    !answer.body || method === 'HEAD' || NULL_BODY_STATUSES.has(answer.status);
  if (empty) {
    drain(answer);
    return new Response(null, {
      status: answer.status,
      statusText: answer.statusText,
      headers,
    });
  }

  const stages: Array<Readable | Transform> = [answer.body as Readable];
  const decode = encoding ? decoder(encoding) : null;
  if (decode) {
    stages.push(decode);
    // What is handed on is the decoded text: its length and its encoding
    // are no longer the ones the headers name.
    headers.delete('content-encoding');
    headers.delete('content-length');
  }
  if (maxBytes !== undefined) stages.push(capped(maxBytes));
  const body: Readable =
    stages.length === 1
      ? stages[0]
      : (pipeline(
          stages as [Readable, ...Transform[]],
          () => undefined,
        ) as unknown as Readable);
  return new Response(Readable.toWeb(body) as ReadableStream, {
    status: answer.status,
    statusText: answer.statusText,
    headers,
  });
}

/** The request headers a redirect to another host keeps. Lower-case. */
const CARRIED_TO_ANOTHER_HOST: ReadonlySet<string> = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'content-length',
  'content-type',
  'user-agent',
]);

function sameHost(a: URL, b: URL): boolean {
  return a.protocol === b.protocol && a.host === b.host;
}

/** The policy a redirect target is held to. */
function hopPolicy(
  policy: IOutsideAddressPolicy,
  from: URL,
  to: URL,
): IOutsideAddressPolicy {
  // Within one host the first address's standing carries on: a trailing
  // slash on an intranet page is not a new destination. Anywhere else the
  // target is an address a remote server chose, and neither the Owner's
  // list nor the developer's machine vouches for that.
  return sameHost(from, to)
    ? policy
    : { internalHosts: [], runFromSource: false };
}

function refuseRedirect(host: string, detail: string): OutsideAddressRefused {
  return new OutsideAddressRefused(
    OutsideAddressReasons.Redirect,
    `«${shownHost(host)}» ${detail}`,
    host,
  );
}

/**
 * `fetch` for an outside address: the address is checked, the connection is
 * made to the address that was checked, and a redirect is either handed
 * back (the default) or followed under the same rule, hop by hop.
 *
 * Throws `OutsideAddressRefused` before any request for an address that
 * fails the rule. Anything else it throws is a transport failure, as from
 * `fetch`.
 */
export async function outsideFetch(
  input: string | URL,
  init: OutsideFetchInit,
  policy: IOutsideAddressPolicy,
  deps: IOutsideFetchDeps = {},
): Promise<Response> {
  const lookup = deps.lookup ?? systemLookup;
  const transport = deps.transport ?? nodeTransport;
  const maxRedirects = Math.max(0, init.maxRedirects ?? 0);
  const signals = [
    ...(init.signal ? [init.signal] : []),
    ...(init.timeoutMs ? [AbortSignal.timeout(init.timeoutMs)] : []),
  ];
  const signal =
    signals.length === 0
      ? null
      : signals.length === 1
        ? signals[0]
        : AbortSignal.any(signals);

  const method = (init.method ?? 'GET').toUpperCase();
  const headers = headerRecord(init.headers);
  const body = bodyBuffer(init.body);
  if (body && headers['content-length'] === undefined) {
    headers['content-length'] = String(body.length);
  }

  let current = await resolveOutsideAddress(input, policy, lookup);
  const firstHost = current.host;
  for (let hop = 0; ; hop += 1) {
    if (signal?.aborted) {
      throw signal.reason instanceof Error
        ? signal.reason
        : new Error('The request was aborted');
    }
    const answer = await transport({
      url: current.url,
      method,
      headers: { ...headers },
      body,
      addresses: current.addresses,
      signal,
    });
    const location = answer.headers.find(
      ([name]) => name.toLowerCase() === 'location',
    )?.[1];
    const follow =
      maxRedirects > 0 &&
      REDIRECT_STATUSES.has(answer.status) &&
      (method === 'GET' || method === 'HEAD') &&
      Boolean(location);
    if (!follow) return toResponse(answer, method, init.maxBytes);

    drain(answer);
    if (hop >= maxRedirects) {
      throw refuseRedirect(
        firstHost,
        `redirects more than ${maxRedirects} times, so it is not followed further.`,
      );
    }
    let next: URL;
    try {
      next = new URL(location as string, current.url);
    } catch {
      throw refuseRedirect(
        firstHost,
        'redirects to an address that is not accepted, so the redirect is not followed.',
      );
    }
    try {
      const resolved = await resolveOutsideAddress(
        next,
        hopPolicy(policy, current.url, next),
        lookup,
      );
      if (!sameHost(current.url, next)) {
        // A credential given for one host is not carried to another,
        // whatever its header is called: a tool server's key travels under
        // a name of its owner's choosing. Only what says how to read the
        // request and its answer goes on.
        for (const name of Object.keys(headers)) {
          if (!CARRIED_TO_ANOTHER_HOST.has(name)) delete headers[name];
        }
      }
      current = resolved;
    } catch (err) {
      if (!(err instanceof OutsideAddressRefused)) throw err;
      // One sentence for every refused target: what the target resolved to
      // is not said here either.
      throw refuseRedirect(
        firstHost,
        'redirects to an address that is not accepted, so the redirect is not followed.',
      );
    }
  }
}
