import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * RANCH-79, D24. The outside-address rule holds only where a call goes
 * through it. These are the files that call an address somebody supplied:
 * a person in a form, or a document fetched from one. None of them may
 * open a connection of its own: no bare `fetch`, no `http(s).request`, no
 * client library that dials for itself. Each calls
 * `OutsideAddressService.fetch` (or `outsideFetch`), which checks the
 * address, dials the address it checked, and judges every redirect.
 *
 * A file that gets a new way to call out fails here, and the person adding
 * it reads this before deciding the rule does not apply.
 *
 * Not in the list, on purpose:
 * - `agent/file/file.tool.ts` dials for itself, pinned to the addresses
 *   the rule resolved (`archiveLinkAddress`); its own spec holds it;
 * - `agent/templateInstall/data/git.gateway.ts` hands the connection to
 *   `git`, pinned through `http.curloptResolve`; its own spec holds it;
 * - `skill/data/github.search.ts` and
 *   `agent/event/data/slackWebhook.notifier.ts` call hosts fixed in code;
 * - the search service, the workflow engine, object storage and the
 *   cluster API are this installation's own services, named by the Owner's
 *   settings or the environment, not by a person in a form.
 */
const SLICES = path.resolve(__dirname, '..', '..');

const UNDER_THE_RULE = [
  // A knowledge page.
  'reins/lightrag/data/lightragHttp.client.ts',
  // A sitemap and the sitemaps it names.
  'reins/source/data/sitemap.fetcher.ts',
  // A tool server: the probe's handshake and tool list.
  'mcpServer/data/mcpProbe.connector.ts',
  'mcpServer/data/mcpProbe.transport.ts',
  // A tool server's sign-in: the documents and the endpoints they name.
  'mcpServer/oauth/data/oauthDiscovery.ts',
  'mcpServer/oauth/data/mcpOauth.client.ts',
  // An outside agent: its card and the interface the card names.
  'agent/peer/domain/a2a.client.ts',
];

/**
 * The search service is called by the same client as a knowledge page: it
 * is the installation's own, at an address from the Owner's settings, and
 * goes through the client's `fetchImpl`. That one reference to the global
 * `fetch` (the default of the option) is the only one a file here may hold,
 * and this is the only file that may hold it.
 */
const CALLS_AN_OWN_SERVICE_TOO = 'reins/lightrag/data/lightragHttp.client.ts';
const OWN_SERVICE_DEFAULT = /fetchImpl\s*\?\?\s*fetch\b/g;

/**
 * Source text without its comments, so a sentence about `fetch(` is not a
 * call; with one kind of line end, whatever the checkout wrote.
 */
function code(source: string): string {
  return source
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

/** Every way a file could open a connection without the rule. */
function ownConnections(source: string, ownService = false): string[] {
  const stripped = code(source);
  const text = ownService
    ? stripped.replace(OWN_SERVICE_DEFAULT, '')
    : stripped;
  const found: string[] = [];
  const patterns: Array<[string, RegExp]> = [
    // `fetch(…)` and `globalThis.fetch(…)`, not `outside.fetch(…)`.
    ['a bare fetch', /(?<![.\w$])fetch\s*\(/g],
    ['the global fetch', /\b(?:globalThis|global|window)\.fetch\b/g],
    // The global handed on as a value: `fetchImpl: fetch`, `= fetch;`.
    ['the global fetch as a value', /(?:[:=(,]|\?\?|\|\|)\s*fetch\s*[,;)\n}]/g],
    [
      'a node request',
      /\b(?:https?|http2|net|tls)\.(?:request|get|connect)\s*\(/g,
    ],
    [
      'a client library',
      /from\s+['"](?:axios|undici|node-fetch|got|superagent|ws)['"]/g,
    ],
    [
      'a transport that dials for itself',
      /new\s+(?:StreamableHTTPClientTransport|SSEClientTransport|WebSocket|EventSource)\b/g,
    ],
  ];
  for (const [what, pattern] of patterns) {
    for (const match of text.matchAll(pattern)) {
      found.push(`${what}: ${match[0].trim()}`);
    }
  }
  return found;
}

describe('the call sites of an address somebody supplied', () => {
  it.each(UNDER_THE_RULE)('%s opens no connection of its own', (file) => {
    const source = readFileSync(path.join(SLICES, file), 'utf8');

    expect(ownConnections(source, file === CALLS_AN_OWN_SERVICE_TOO)).toEqual(
      [],
    );
  });

  it('the knowledge client fetches a page through the rule, not through its own-service fetch', () => {
    const source = code(
      readFileSync(path.join(SLICES, CALLS_AN_OWN_SERVICE_TOO), 'utf8'),
    );
    const from = source.indexOf('private async fetchAsCleanText(');
    expect(from).toBeGreaterThan(-1);
    const body = source.slice(from, source.indexOf('\n  }\n', from));

    expect(body).toContain('outsideFetch');
    expect(body).not.toContain('fetchImpl');
  });

  it.each(UNDER_THE_RULE)('%s is handed the rule to call through', (file) => {
    const source = code(readFileSync(path.join(SLICES, file), 'utf8'));

    expect(source).toMatch(/\boutside(?:Fetch)?\b|\bOutsideAddressService\b/);
  });
});

describe('the scan itself', () => {
  it.each([
    ['await fetch(url, { redirect: "manual" })', 'a bare fetch'],
    ['const res = await globalThis.fetch(url);', 'the global fetch'],
    ['new Client({ fetchImpl: fetch })', 'the global fetch as a value'],
    ['https.request({ host }, onResponse)', 'a node request'],
    ["import axios from 'axios';", 'a client library'],
    [
      'new SSEClientTransport(new URL(url))',
      'a transport that dials for itself',
    ],
  ])('sees %s', (source, what) => {
    expect(ownConnections(source).join('\n')).toContain(what);
  });

  it.each([
    ['await this.outside.fetch(url, { redirect: "manual" })'],
    ['// the old code called fetch(url) here'],
    ['/* fetch(url) is what this replaces */ const a = 1;'],
    ['const prefetch = (x: number) => x; prefetch(1);'],
  ])('lets %s be', (source) => {
    expect(ownConnections(source)).toEqual([]);
  });

  it('lets the default of an own-service fetch be, in the one file that has one', () => {
    const source = 'this.fetchImpl = options.fetchImpl ?? fetch;';

    expect(ownConnections(source, true)).toEqual([]);
    expect(ownConnections(source).join('\n')).toContain(
      'the global fetch as a value',
    );
  });
});
