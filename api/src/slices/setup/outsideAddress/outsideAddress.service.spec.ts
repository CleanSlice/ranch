import { Readable } from 'node:stream';
import type { ISettingGateway } from '#/setting/domain/setting.gateway';
import {
  OutsideAddressRefused,
  OutsideAddressService,
  outsideAddressServiceFor,
  type IOutsideRequest,
} from './index';

/**
 * The rule as the slices use it (RANCH-79): the Owner's internal host list,
 * what a call may add to it, and when the list does not apply at all.
 * Nothing here reaches a network: names resolve from a table.
 */
const PUBLIC = '93.184.216.34';
const INSIDE = '10.0.0.8';
const LISTED = ['tools.internal', 'other.internal'];

function wired(policy: { internalHosts?: string[]; runFromSource?: boolean }) {
  const transport = jest.fn((_request: IOutsideRequest) =>
    Promise.resolve({
      status: 200,
      statusText: '',
      headers: [] as [string, string][],
      body: Readable.from([Buffer.from('ok')]),
    }),
  );
  const outside = outsideAddressServiceFor(policy, {
    lookup: (host) =>
      Promise.resolve([
        { address: host.endsWith('.internal') ? INSIDE : PUBLIC, family: 4 },
      ]),
    transport,
  });
  return { outside, transport };
}

describe('OutsideAddressService — an address read out of a document', () => {
  it('is judged without the list when the document came from a host that is not listed', async () => {
    const { outside } = wired({ internalHosts: LISTED });

    expect(
      await outside.announced(
        'https://peer.example.com/card.json',
        'http://tools.internal/a2a',
      ),
    ).toEqual({ withoutList: true });
  });

  it('keeps the list for a listed host speaking of itself', async () => {
    const { outside } = wired({ internalHosts: LISTED });

    expect(
      await outside.announced(
        'http://tools.internal/card.json',
        'http://tools.internal/a2a',
      ),
    ).toEqual({ withoutList: false });
  });

  it.each([
    ['another listed host', 'http://other.internal/a2a'],
    ['the same host on another port', 'http://tools.internal:9000/a2a'],
    ['the same host over another scheme', 'https://tools.internal/a2a'],
    ['something that is not an address', 'not an address'],
    ['an address without a host', 'file:///etc/passwd'],
  ])('drops the list when a listed host names %s', async (_what, named) => {
    const { outside } = wired({ internalHosts: LISTED });

    expect(
      await outside.announced('http://tools.internal/card.json', named),
    ).toEqual({ withoutList: true });
  });

  it('drops the list when nobody typed an address at all', async () => {
    const { outside } = wired({ internalHosts: LISTED });

    expect(await outside.announced(null, 'http://tools.internal/a2a')).toEqual({
      withoutList: true,
    });
    expect(
      await outside.announced(undefined, 'http://tools.internal/a2a'),
    ).toEqual({ withoutList: true });
  });
});

describe('OutsideAddressService — a check and a request made without the list', () => {
  const inside = 'http://tools.internal/x';

  it('passes a listed host by default and refuses it without the list, the same in all three', async () => {
    const { outside, transport } = wired({ internalHosts: LISTED });

    await expect(outside.assertSaveable(inside)).resolves.toBeInstanceOf(URL);
    await expect(outside.assertCallable(inside)).resolves.toBeInstanceOf(URL);
    await expect(outside.fetch(inside)).resolves.toMatchObject({ status: 200 });
    expect(transport).toHaveBeenCalledTimes(1);

    const without = { withoutList: true };
    await expect(
      outside.assertSaveable(inside, without),
    ).rejects.toBeInstanceOf(OutsideAddressRefused);
    await expect(
      outside.assertCallable(inside, without),
    ).rejects.toBeInstanceOf(OutsideAddressRefused);
    await expect(outside.fetch(inside, without)).rejects.toBeInstanceOf(
      OutsideAddressRefused,
    );
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('says whether a host is on the list', async () => {
    const { outside } = wired({ internalHosts: LISTED });

    expect(await outside.isListed(inside)).toBe(true);
    expect(await outside.isListed('https://peer.example.com/x')).toBe(false);
    expect(await outside.isListed('http://unlisted.internal/x')).toBe(false);
    expect(await outside.isListed('not an address')).toBe(false);
  });

  it('lets one call name this installation’s own host, for that call only', async () => {
    const { outside, transport } = wired({});
    const own = 'http://api.internal/a2a/agents/b';

    await expect(
      outside.fetch(own, { installationHosts: ['api.internal'] }),
    ).resolves.toMatchObject({ status: 200 });
    await expect(outside.fetch(own)).rejects.toBeInstanceOf(
      OutsideAddressRefused,
    );
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('OutsideAddressService — the list when it cannot be read', () => {
  it('allows nothing inside', async () => {
    const settings = {
      findByKey: () => Promise.reject(new Error('database is away')),
    } as unknown as ISettingGateway;
    const outside = new OutsideAddressService(settings, {
      env: { RANCH_VERSION: '0.0.0-spec' },
      lookup: () => Promise.resolve([{ address: INSIDE, family: 4 }]),
    });

    expect(await outside.internalHosts()).toEqual([]);
    await expect(
      outside.assertCallable('http://tools.internal/x'),
    ).rejects.toBeInstanceOf(OutsideAddressRefused);
  });
});

describe('OutsideAddressService — seeding the list once', () => {
  function seedable(existing: unknown) {
    const upsert = jest.fn((..._args: unknown[]) => Promise.resolve());
    const settings = {
      findByKey: () => Promise.resolve(existing),
      upsert,
    } as unknown as ISettingGateway;
    const outside = new OutsideAddressService(settings, {
      env: { RANCH_VERSION: '0.0.0-spec' },
      lookup: (host) =>
        host === 'nowhere.example.com'
          ? Promise.reject(new Error('ENOTFOUND'))
          : Promise.resolve([
              {
                address:
                  host.endsWith('.internal') || host === 'split.example.com'
                    ? INSIDE
                    : PUBLIC,
                family: 4,
              },
            ]),
    });
    return { outside, upsert };
  }

  it('writes the hosts the rule would refuse, and none it would pass', async () => {
    const { outside, upsert } = seedable(null);

    const written = await outside.seedInternalHosts([
      'http://ranch-api.platform.svc.cluster.local/mcp/mcp',
      'https://api.example.com',
      // A public-looking name that answers inside the installation.
      'https://split.example.com/mcp',
      // A lookup that failed says nothing about where the host is.
      'https://nowhere.example.com/mcp',
      null,
      undefined,
      'not an address',
    ]);

    expect(written).toEqual([
      'ranch-api.platform.svc.cluster.local',
      'split.example.com',
    ]);
    expect(upsert).toHaveBeenCalledTimes(1);
    await expect(outside.whenSeeded()).resolves.toBeUndefined();
  });

  it('never touches a list that exists, even an empty one', async () => {
    const { outside, upsert } = seedable({ value: [] });

    expect(
      await outside.seedInternalHosts(['http://tools.internal/mcp']),
    ).toBeNull();
    expect(upsert).not.toHaveBeenCalled();
    await expect(outside.whenSeeded()).resolves.toBeUndefined();
  });

  it('writes no row when nothing needs one', async () => {
    const { outside, upsert } = seedable(null);

    expect(
      await outside.seedInternalHosts(['https://api.example.com']),
    ).toBeNull();
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('OutsideAddressService.judgeOf: one reading for a whole document', () => {
  it('answers as announced does, address by address', async () => {
    const outside = outsideAddressServiceFor({
      internalHosts: ['wiki.internal', 'docs.internal'],
    });
    const listed = await outside.judgeOf('http://wiki.internal/sitemap.xml');
    const stranger = await outside.judgeOf(
      'https://docs.example.com/sitemap.xml',
    );

    for (const named of [
      'http://wiki.internal/a',
      'https://wiki.internal/a',
      'http://docs.internal/a',
      'https://www.example.com/a',
    ]) {
      expect(listed.of(named)).toEqual(
        await outside.announced('http://wiki.internal/sitemap.xml', named),
      );
      expect(stranger.of(named)).toEqual({ withoutList: true });
    }
    expect(listed.of('http://wiki.internal/a')).toEqual({ withoutList: false });
  });

  it('refuses a listed host a stranger names, and lets a listed host speak of itself', async () => {
    const outside = outsideAddressServiceFor({
      internalHosts: ['wiki.internal', 'docs.internal'],
    });
    const listed = await outside.judgeOf('http://wiki.internal/sitemap.xml');
    const stranger = await outside.judgeOf(
      'https://docs.example.com/sitemap.xml',
    );

    expect(listed.shapeRefusal('http://wiki.internal/a')).toBeNull();
    expect(listed.shapeRefusal('http://docs.internal/a')?.reason).toBe(
      'scheme',
    );
    expect(stranger.shapeRefusal('https://wiki.internal/a')?.reason).toBe(
      'private_host',
    );
    expect(stranger.shapeRefusal('https://www.example.com/a')).toBeNull();
    expect((await outside.judgeOf(null)).of('http://wiki.internal/a')).toEqual({
      withoutList: true,
    });
  });
});
