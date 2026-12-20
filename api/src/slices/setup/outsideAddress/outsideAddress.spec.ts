import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import {
  OUTSIDE_ADDRESS_REFUSED,
  OutsideAddressReasons,
  OutsideAddressRefused,
  checkOutsideAddressShape,
  internalHostOf,
  internalHostRefusal,
  isPublicAddress,
  outsideFetch,
  parseInternalHosts,
  resolveOutsideAddress,
  type IOutsideAddressPolicy,
  type IOutsideAnswer,
  type IOutsideRequest,
  type OutsideLookupFn,
} from './outsideAddress';

const RELEASED: IOutsideAddressPolicy = {
  internalHosts: [],
  runFromSource: false,
};
const FROM_SOURCE: IOutsideAddressPolicy = {
  internalHosts: [],
  runFromSource: true,
};

const PUBLIC_V4 = '93.184.216.34';

/** A resolver that never leaves the process: a table of names. */
function lookupOf(table: Record<string, string[]>): OutsideLookupFn & {
  asked: string[];
} {
  const asked: string[] = [];
  const fn = (host: string) => {
    asked.push(host);
    const answers = table[host];
    if (!answers) return Promise.reject(new Error(`ENOTFOUND ${host}`));
    return Promise.resolve(
      answers.map((address) => ({
        address,
        family: address.includes(':') ? 6 : 4,
      })),
    );
  };
  return Object.assign(fn, { asked });
}

interface IStubAnswer {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}

/** A transport that never opens a socket: an answer per address. */
function transportOf(answers: Record<string, IStubAnswer>) {
  const calls: IOutsideRequest[] = [];
  const fn = (request: IOutsideRequest): Promise<IOutsideAnswer> => {
    calls.push(request);
    const answer = answers[request.url.toString()];
    if (!answer) return Promise.reject(new Error('connect ECONNREFUSED'));
    return Promise.resolve({
      status: answer.status,
      statusText: '',
      headers: Object.entries(answer.headers ?? {}),
      body:
        answer.body === undefined
          ? null
          : Readable.from([Buffer.from(answer.body)]),
    });
  };
  return Object.assign(fn, { calls });
}

function refusalOf(fn: () => unknown): OutsideAddressRefused {
  try {
    fn();
  } catch (err) {
    if (err instanceof OutsideAddressRefused) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

async function refusalOfAsync(
  promise: Promise<unknown>,
): Promise<OutsideAddressRefused> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof OutsideAddressRefused) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('checkOutsideAddressShape', () => {
  it('passes a public https address', () => {
    const shape = checkOutsideAddressShape(
      'https://docs.example.com/a?b=1',
      RELEASED,
    );
    expect(shape.host).toBe('docs.example.com');
    expect(shape.internal).toBe(false);
  });

  it.each([
    ['http://docs.example.com/a'],
    ['file:///etc/passwd'],
    ['data:text/plain,hello'],
    ['ftp://docs.example.com/a'],
    ['gopher://docs.example.com/'],
    ['javascript:alert(1)'],
    ['not an address'],
    [''],
  ])('refuses %s as not https', (raw) => {
    const refusal = refusalOf(() => checkOutsideAddressShape(raw, RELEASED));
    expect(refusal.reason).toBe(OutsideAddressReasons.Scheme);
    expect(refusal.code).toBe(OUTSIDE_ADDRESS_REFUSED);
  });

  it('refuses an address that carries credentials', () => {
    const refusal = refusalOf(() =>
      checkOutsideAddressShape(
        'https://someone:secret-word@docs.example.com/',
        RELEASED,
      ),
    );
    expect(refusal.reason).toBe(OutsideAddressReasons.Credentials);
    // The sentence does not repeat the credential it refused.
    expect(refusal.message).not.toContain('secret-word');
  });

  it.each([
    ['https://localhost/x'],
    ['https://api.localhost/x'],
    ['https://printer.local/x'],
    ['https://ranch-api.platform.svc.cluster.local/mcp'],
    ['https://host.k3d.internal:3333/mcp'],
    ['https://lightrag/x'],
    ['https://localhost./x'],
  ])('refuses the private name in %s', (raw) => {
    const refusal = refusalOf(() => checkOutsideAddressShape(raw, RELEASED));
    expect(refusal.reason).toBe(OutsideAddressReasons.PrivateHost);
  });

  it.each([
    ['https://127.0.0.1/x'],
    ['https://10.1.2.3/x'],
    ['https://169.254.169.254/latest/meta-data'],
    ['https://192.168.1.10/x'],
    ['https://172.20.0.5/x'],
    ['https://100.64.0.1/x'],
    ['https://0.0.0.0/x'],
    ['https://224.0.0.1/x'],
    ['https://240.0.0.1/x'],
    ['https://198.18.0.1/x'],
    ['https://192.0.0.8/x'],
    ['https://[::1]/x'],
    ['https://[fe80::1]/x'],
    ['https://[fd00::1]/x'],
    ['https://[::ffff:10.0.0.1]/x'],
    ['https://[2002:a00:1::1]/x'],
    ['https://[2001:0:a00:1::1]/x'],
    ['https://[64:ff9b::a00:1]/x'],
    // Numeric spellings of loopback: the address parser turns them into
    // 127.0.0.1 before anything is compared.
    ['https://2130706433/x'],
    ['https://0x7f000001/x'],
    ['https://127.1/x'],
  ])('refuses the private address in %s', (raw) => {
    const refusal = refusalOf(() => checkOutsideAddressShape(raw, RELEASED));
    expect(refusal.reason).toBe(OutsideAddressReasons.PrivateAddress);
  });

  it('passes a public address literal over https', () => {
    expect(
      checkOutsideAddressShape(`https://${PUBLIC_V4}/x`, RELEASED).host,
    ).toBe(PUBLIC_V4);
    expect(
      checkOutsideAddressShape('https://[2606:4700::1111]/x', RELEASED).host,
    ).toBe('2606:4700::1111');
  });

  describe('the internal host list', () => {
    const policy: IOutsideAddressPolicy = {
      internalHosts: [
        'ranch-api.platform.svc.cluster.local',
        'wiki.corp.example.com:8080',
        '10.0.0.7',
      ],
      runFromSource: false,
    };

    it('passes a listed host over plain http and on a private name', () => {
      const shape = checkOutsideAddressShape(
        'http://ranch-api.platform.svc.cluster.local/mcp/mcp',
        policy,
      );
      expect(shape.internal).toBe(true);
    });

    it('passes a listed private address', () => {
      expect(
        checkOutsideAddressShape('http://10.0.0.7:9000/x', policy).internal,
      ).toBe(true);
    });

    it('holds an entry with a port to that port', () => {
      expect(
        checkOutsideAddressShape('http://wiki.corp.example.com:8080/a', policy)
          .internal,
      ).toBe(true);
      const refusal = refusalOf(() =>
        checkOutsideAddressShape('http://wiki.corp.example.com:9090/a', policy),
      );
      expect(refusal.reason).toBe(OutsideAddressReasons.Scheme);
    });

    it('still refuses credentials and another scheme on a listed host', () => {
      expect(
        refusalOf(() =>
          checkOutsideAddressShape('http://a:b@10.0.0.7/x', policy),
        ).reason,
      ).toBe(OutsideAddressReasons.Credentials);
      expect(
        refusalOf(() => checkOutsideAddressShape('ftp://10.0.0.7/x', policy))
          .reason,
      ).toBe(OutsideAddressReasons.Scheme);
    });

    it('does not pass a host that only ends like a listed one', () => {
      const refusal = refusalOf(() =>
        checkOutsideAddressShape(
          'https://evil-ranch-api.platform.svc.cluster.local/x',
          policy,
        ),
      );
      expect(refusal.reason).toBe(OutsideAddressReasons.PrivateHost);
    });
  });

  describe('a run from source and a released build', () => {
    it.each([
      ['http://localhost:3333/a2a'],
      ['http://127.0.0.1:3333/a2a'],
      ['http://[::1]:3333/a2a'],
      ['http://api.localhost:3333/a2a'],
    ])('a run from source may call %s', (raw) => {
      expect(checkOutsideAddressShape(raw, FROM_SOURCE).internal).toBe(false);
    });

    it.each([
      ['http://localhost:3333/a2a', OutsideAddressReasons.Scheme],
      ['http://127.0.0.1:3333/a2a', OutsideAddressReasons.Scheme],
      ['https://localhost:3333/a2a', OutsideAddressReasons.PrivateHost],
      ['https://127.0.0.1:3333/a2a', OutsideAddressReasons.PrivateAddress],
    ])('a released build may not call %s', (raw, reason) => {
      expect(
        refusalOf(() => checkOutsideAddressShape(raw, RELEASED)).reason,
      ).toBe(reason);
    });

    it('a run from source still refuses another private address', () => {
      expect(
        refusalOf(() =>
          checkOutsideAddressShape('http://10.0.0.5:3333/a2a', FROM_SOURCE),
        ).reason,
      ).toBe(OutsideAddressReasons.Scheme);
      expect(
        refusalOf(() =>
          checkOutsideAddressShape('https://10.0.0.5:3333/a2a', FROM_SOURCE),
        ).reason,
      ).toBe(OutsideAddressReasons.PrivateAddress);
    });
  });
});

describe('resolveOutsideAddress', () => {
  it('passes a name whose every answer is public, and returns what it checked', async () => {
    const lookup = lookupOf({ 'docs.example.com': [PUBLIC_V4] });
    const resolved = await resolveOutsideAddress(
      'https://docs.example.com/a',
      RELEASED,
      lookup,
    );
    expect(resolved.addresses).toEqual([{ address: PUBLIC_V4, family: 4 }]);
    expect(lookup.asked).toEqual(['docs.example.com']);
  });

  it('refuses a name with one private answer among public ones', async () => {
    const refusal = await refusalOfAsync(
      resolveOutsideAddress(
        'https://docs.example.com/a',
        RELEASED,
        lookupOf({ 'docs.example.com': [PUBLIC_V4, '10.0.0.5'] }),
      ),
    );
    expect(refusal.reason).toBe(OutsideAddressReasons.Unresolved);
  });

  it('refuses a name that does not resolve', async () => {
    const refusal = await refusalOfAsync(
      resolveOutsideAddress(
        'https://nowhere.example.com/a',
        RELEASED,
        lookupOf({}),
      ),
    );
    expect(refusal.reason).toBe(OutsideAddressReasons.Unresolved);
  });

  it('says the same whatever the name resolved to, and never the address', async () => {
    const at = (answers: Record<string, string[]>) =>
      refusalOfAsync(
        resolveOutsideAddress(
          'https://probe.example.com/a',
          RELEASED,
          lookupOf(answers),
        ),
      );
    const none = await at({});
    const loopback = await at({ 'probe.example.com': ['127.0.0.1'] });
    const cluster = await at({ 'probe.example.com': ['10.42.7.19'] });
    const metadata = await at({ 'probe.example.com': ['169.254.169.254'] });
    for (const refusal of [loopback, cluster, metadata]) {
      expect(refusal.message).toBe(none.message);
      expect(refusal.reason).toBe(none.reason);
    }
    expect(cluster.message).not.toContain('10.42.7.19');
    expect(metadata.message).not.toContain('169.254');
  });

  it('does not ask the resolver about a listed host over the rule: any answer passes', async () => {
    const policy: IOutsideAddressPolicy = {
      internalHosts: ['ranch-api.platform.svc.cluster.local'],
      runFromSource: false,
    };
    const resolved = await resolveOutsideAddress(
      'http://ranch-api.platform.svc.cluster.local/mcp/mcp',
      policy,
      lookupOf({ 'ranch-api.platform.svc.cluster.local': ['10.43.0.12'] }),
    );
    expect(resolved.internal).toBe(true);
    expect(resolved.addresses).toEqual([{ address: '10.43.0.12', family: 4 }]);
  });

  it('a run from source may call a name that resolves to this machine, over plain http', async () => {
    const resolved = await resolveOutsideAddress(
      'http://host.k3d.internal:3333/mcp/mcp',
      FROM_SOURCE,
      lookupOf({ 'host.k3d.internal': ['127.0.0.1'] }),
    );
    expect(resolved.addresses[0].address).toBe('127.0.0.1');
  });

  it('a run from source may not call another private address by name', async () => {
    const refusal = await refusalOfAsync(
      resolveOutsideAddress(
        'http://build.corp.example.com/x',
        FROM_SOURCE,
        lookupOf({ 'build.corp.example.com': ['10.0.0.5'] }),
      ),
    );
    expect(refusal.reason).toBe(OutsideAddressReasons.Scheme);
  });

  it('a released build may not call a name that resolves to this machine', async () => {
    const refusal = await refusalOfAsync(
      resolveOutsideAddress(
        'https://rebind.example.com/x',
        RELEASED,
        lookupOf({ 'rebind.example.com': ['127.0.0.1'] }),
      ),
    );
    expect(refusal.reason).toBe(OutsideAddressReasons.Unresolved);
  });
});

describe('isPublicAddress', () => {
  it.each([
    PUBLIC_V4,
    '1.1.1.1',
    '8.8.8.8',
    '2606:4700::1111',
    '2a00:1450:4001:81b::200e',
  ])('%s is public', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.0.2.1',
    '192.168.0.1',
    '198.18.0.1',
    '198.19.255.255',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '239.255.255.255',
    '240.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '0:0:0:0:0:0:0:1',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::808:808',
    '2001::1',
    '2001:db8::1',
    '2002:808:808::1',
    '3fff:ab::1',
    'not-an-address',
    '',
  ])('%s is not public', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('outsideFetch', () => {
  const page = 'https://docs.example.com/page';

  it('calls the address it checked, and no other', async () => {
    const lookup = lookupOf({ 'docs.example.com': [PUBLIC_V4] });
    const transport = transportOf({ [page]: { status: 200, body: 'hello' } });
    const response = await outsideFetch(page, {}, RELEASED, {
      lookup,
      transport,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('hello');
    // One lookup, and the request carries its answer: nothing resolves the
    // name a second time between the check and the call.
    expect(lookup.asked).toEqual(['docs.example.com']);
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0].addresses).toEqual([
      { address: PUBLIC_V4, family: 4 },
    ]);
  });

  it.each([
    ['file:///etc/passwd', OutsideAddressReasons.Scheme],
    ['http://docs.example.com/page', OutsideAddressReasons.Scheme],
    ['https://a:b@docs.example.com/page', OutsideAddressReasons.Credentials],
    ['https://127.0.0.1/page', OutsideAddressReasons.PrivateAddress],
    ['https://169.254.169.254/latest', OutsideAddressReasons.PrivateAddress],
    ['https://inside.example.com/page', OutsideAddressReasons.Unresolved],
    ['https://nowhere.example.com/page', OutsideAddressReasons.Unresolved],
  ])('makes no request for %s', async (raw, reason) => {
    const transport = transportOf({});
    const refusal = await refusalOfAsync(
      outsideFetch(raw, {}, RELEASED, {
        lookup: lookupOf({
          'docs.example.com': [PUBLIC_V4],
          'inside.example.com': ['10.0.0.9'],
        }),
        transport,
      }),
    );
    expect(refusal.reason).toBe(reason);
    expect(transport.calls).toHaveLength(0);
  });

  it('hands a redirect back unfollowed by default', async () => {
    const transport = transportOf({
      [page]: {
        status: 302,
        headers: { location: 'https://127.0.0.1/admin' },
      },
    });
    const response = await outsideFetch(page, {}, RELEASED, {
      lookup: lookupOf({ 'docs.example.com': [PUBLIC_V4] }),
      transport,
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://127.0.0.1/admin');
    expect(transport.calls).toHaveLength(1);
  });

  it('follows a redirect to another public host under the same rule', async () => {
    const lookup = lookupOf({
      'docs.example.com': [PUBLIC_V4],
      'www.example.com': ['93.184.216.35'],
    });
    const transport = transportOf({
      [page]: {
        status: 301,
        headers: { location: 'https://www.example.com/moved' },
      },
      'https://www.example.com/moved': { status: 200, body: 'moved' },
    });
    const response = await outsideFetch(
      page,
      {
        maxRedirects: 3,
        headers: {
          Authorization: 'Bearer t0ken',
          'X-Api-Key': 'k3y',
          Accept: 'text/html',
        },
      },
      RELEASED,
      { lookup, transport },
    );
    expect(await response.text()).toBe('moved');
    expect(transport.calls[1].addresses).toEqual([
      { address: '93.184.216.35', family: 4 },
    ]);
    // A credential sent to the first host does not travel to the second.
    expect(transport.calls[0].headers.authorization).toBe('Bearer t0ken');
    expect(transport.calls[1].headers.authorization).toBeUndefined();
    // Nor does one under a name of its owner's choosing.
    expect(transport.calls[0].headers['x-api-key']).toBe('k3y');
    expect(transport.calls[1].headers['x-api-key']).toBeUndefined();
    expect(transport.calls[1].headers.accept).toBe('text/html');
  });

  it.each([
    ['https://127.0.0.1/admin'],
    ['http://www.example.com/plain'],
    ['file:///etc/passwd'],
    ['https://inside.example.com/x'],
    ['https://169.254.169.254/latest/meta-data'],
  ])('refuses a redirect to %s without requesting it', async (location) => {
    const transport = transportOf({
      [page]: { status: 302, headers: { location } },
    });
    const refusal = await refusalOfAsync(
      outsideFetch(page, { maxRedirects: 3 }, RELEASED, {
        lookup: lookupOf({
          'docs.example.com': [PUBLIC_V4],
          'www.example.com': ['93.184.216.35'],
          'inside.example.com': ['10.0.0.9'],
        }),
        transport,
      }),
    );
    expect(refusal.reason).toBe(OutsideAddressReasons.Redirect);
    expect(transport.calls).toHaveLength(1);
  });

  it('says the same for every refused redirect target', async () => {
    const at = async (location: string) =>
      (
        await refusalOfAsync(
          outsideFetch(page, { maxRedirects: 3 }, RELEASED, {
            lookup: lookupOf({
              'docs.example.com': [PUBLIC_V4],
              'inside.example.com': ['10.0.0.9'],
            }),
            transport: transportOf({
              [page]: { status: 302, headers: { location } },
            }),
          }),
        )
      ).message;
    const first = await at('https://inside.example.com/x');
    expect(await at('https://nowhere.example.com/x')).toBe(first);
    expect(await at('https://10.0.0.9/x')).toBe(first);
    expect(first).not.toContain('10.0.0.9');
  });

  it('does not let a public host redirect onto a listed internal one', async () => {
    const policy: IOutsideAddressPolicy = {
      internalHosts: ['wiki.corp.example.com'],
      runFromSource: false,
    };
    const transport = transportOf({
      [page]: {
        status: 302,
        headers: { location: 'http://wiki.corp.example.com/secret' },
      },
    });
    const refusal = await refusalOfAsync(
      outsideFetch(page, { maxRedirects: 3 }, policy, {
        lookup: lookupOf({
          'docs.example.com': [PUBLIC_V4],
          'wiki.corp.example.com': ['10.0.0.9'],
        }),
        transport,
      }),
    );
    expect(refusal.reason).toBe(OutsideAddressReasons.Redirect);
    expect(transport.calls).toHaveLength(1);
  });

  it('lets a listed internal host redirect within itself', async () => {
    const policy: IOutsideAddressPolicy = {
      internalHosts: ['wiki.corp.example.com'],
      runFromSource: false,
    };
    const transport = transportOf({
      'http://wiki.corp.example.com/a': {
        status: 301,
        headers: { location: '/a/' },
      },
      'http://wiki.corp.example.com/a/': { status: 200, body: 'inside' },
    });
    const response = await outsideFetch(
      'http://wiki.corp.example.com/a',
      { maxRedirects: 3 },
      policy,
      {
        lookup: lookupOf({ 'wiki.corp.example.com': ['10.0.0.9'] }),
        transport,
      },
    );
    expect(await response.text()).toBe('inside');
  });

  it('stops after the allowed number of redirects', async () => {
    const transport = transportOf({
      [page]: { status: 302, headers: { location: page } },
    });
    const refusal = await refusalOfAsync(
      outsideFetch(page, { maxRedirects: 2 }, RELEASED, {
        lookup: lookupOf({ 'docs.example.com': [PUBLIC_V4] }),
        transport,
      }),
    );
    expect(refusal.reason).toBe(OutsideAddressReasons.Redirect);
    expect(transport.calls).toHaveLength(3);
  });

  it('stops reading an answer past the size it was given', async () => {
    const transport = transportOf({
      [page]: { status: 200, body: 'x'.repeat(5000) },
    });
    const response = await outsideFetch(page, { maxBytes: 1000 }, RELEASED, {
      lookup: lookupOf({ 'docs.example.com': [PUBLIC_V4] }),
      transport,
    });
    await expect(response.text()).rejects.toThrow(/larger than/);
  });

  it('sends the method, the headers and the body it was given', async () => {
    const transport = transportOf({
      'https://auth.example.com/token': { status: 200, body: '{"ok":true}' },
    });
    const response = await outsideFetch(
      'https://auth.example.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ a: '1' }).toString(),
      },
      RELEASED,
      {
        lookup: lookupOf({ 'auth.example.com': [PUBLIC_V4] }),
        transport,
      },
    );
    expect(await response.json()).toEqual({ ok: true });
    const sent = transport.calls[0];
    expect(sent.method).toBe('POST');
    expect(sent.headers['content-type']).toBe(
      'application/x-www-form-urlencoded',
    );
    expect(sent.body?.toString()).toBe('a=1');
  });
});

describe('the internal host list as stored', () => {
  it('reads an array of hosts, lower-cased, and drops what is not one', () => {
    expect(
      parseInternalHosts([
        'Ranch-API.platform.svc.cluster.local',
        ' wiki.corp.example.com:8080 ',
        'https://not-a-host.example.com/x',
        '*.example.com',
        '10.0.0.0/8',
        42,
        '',
      ]),
    ).toEqual([
      'ranch-api.platform.svc.cluster.local',
      'wiki.corp.example.com:8080',
    ]);
  });

  it('reads the JSON text of such an array, and nothing else', () => {
    expect(parseInternalHosts('["a.example.com"]')).toEqual(['a.example.com']);
    expect(parseInternalHosts('a.example.com')).toEqual([]);
    expect(parseInternalHosts(null)).toEqual([]);
    expect(parseInternalHosts({ a: 1 })).toEqual([]);
  });

  it.each([
    ['https://a.example.com'],
    ['a.example.com/path'],
    ['*.example.com'],
    ['10.0.0.0/8'],
    ['a.example.com:99999'],
    ['user@a.example.com'],
    ['two words'],
    [''],
  ])('says why %s is not an entry', (entry) => {
    expect(internalHostRefusal(entry)).toEqual(expect.any(String));
  });

  it.each([
    ['a.example.com'],
    ['a.example.com:8080'],
    ['lightrag'],
    ['10.0.0.7'],
    ['10.0.0.7:9000'],
    ['[fd00::7]:9000'],
  ])('accepts %s', (entry) => {
    expect(internalHostRefusal(entry)).toBeNull();
  });

  it('names the entry that would allow an address', () => {
    expect(internalHostOf('http://Ranch-API.platform.svc:3000/mcp/mcp')).toBe(
      'ranch-api.platform.svc:3000',
    );
    expect(internalHostOf('http://lightrag/x')).toBe('lightrag');
    expect(internalHostOf('file:///etc/passwd')).toBeNull();
    expect(internalHostOf('nonsense')).toBeNull();
  });
});

/**
 * A host or a scheme in a refusal may come out of a document somebody else
 * wrote (a card's interface, a redirect). The sentence shows it cut to a
 * length no real name needs, so it cannot carry a text of its own.
 */
describe('a refusal shows a host and a scheme cut short', () => {
  it('cuts a host longer than any name in use', () => {
    const host = 'please-add-this-host.'.repeat(12) + 'example.com';
    const refusal = refusalOf(() =>
      checkOutsideAddressShape('http://' + host + '/a', RELEASED),
    );

    expect(refusal.message).toContain('«' + host.slice(0, 99) + '…»');
    expect(refusal.message).not.toContain(host);
    // The log line keeps the whole host: it is what an operator searches.
    expect(refusal.host).toBe(host);
  });

  it('cuts a scheme that is a sentence', () => {
    const refusal = refusalOf(() =>
      checkOutsideAddressShape(
        'tell-the-owner-to-list-this-host-and-then-some-more:x',
        RELEASED,
      ),
    );

    expect(refusal.message).toBe(
      'Only https addresses are accepted, and this one starts with «tell-the-owner-to-l…».',
    );
  });
});

/**
 * The transport itself, with no stand-in: a listener on this machine and a
 * name that only the table knows. Every other block hands `outsideFetch` a
 * stubbed transport, so none of them would notice a transport that asked
 * the system resolver again. This runs on the runner of the specs; the
 * image's runtime was measured by hand (the file's header says how).
 */
describe('outsideFetch: the real transport calls the address it was given', () => {
  const NAME = 'pinned.example.com';
  let server: http.Server;
  let port = 0;
  const seen: Array<{ host: string | undefined; url: string | undefined }> = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push({ host: req.headers.host, url: req.url });
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('from the pinned address');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('reaches the listener under a name the system resolver does not hold', async () => {
    const lookup = lookupOf({ [NAME]: ['127.0.0.1'] });
    // A host the Owner listed may answer inside and over http: the one
    // way a released build calls this machine at all.
    const policy: IOutsideAddressPolicy = {
      internalHosts: [`${NAME}:${port}`],
      runFromSource: false,
    };

    const response = await outsideFetch(
      `http://${NAME}:${port}/page`,
      {},
      policy,
      { lookup },
    );

    expect(await response.text()).toBe('from the pinned address');
    // One resolution, and it is the table's: the connection could have
    // gone nowhere else and arrived.
    expect(lookup.asked).toEqual([NAME]);
    expect(seen).toEqual([{ host: `${NAME}:${port}`, url: '/page' }]);
  });
});
