import { ConfigService } from '@nestjs/config';
import {
  CLEANSLICE_MCP_ID,
  DEFAULT_RANCH_MCP_URL,
  DOCUMENTS_MCP_ID,
  KNOWLEDGE_MCP_ID,
  LEGACY_RANCH_MCP_URL,
  McpServerSeeder,
  RANCH_MCP_DESCRIPTION,
  RANCH_MCP_ID,
} from './mcpServer.seeder';
import type { HiddenToolsService } from './hiddenTools';
import { IMcpServerGateway } from './mcpServer.gateway';
import type { IMcpServerData } from './mcpServer.types';
import type { ISettingGateway } from '#/setting/domain/setting.gateway';
import {
  OutsideAddressService,
  outsideAddressServiceFor,
} from '#/setup/outsideAddress';

/**
 * The built-in rows are the only MCP servers an operator cannot repair by
 * hand: PATCH strips everything but enabled/description for a built-in and
 * DELETE refuses one outright. Whatever the seeder writes is what every agent
 * gets, so these pin the two things that matter — the address is one that
 * exists, and a row that has drifted is brought back.
 */
class FakeGateway {
  rows = new Map<string, IMcpServerData>();
  updates: Array<{ id: string; url?: string }> = [];

  findById(id: string): Promise<IMcpServerData | null> {
    return Promise.resolve(this.rows.get(id) ?? null);
  }

  create(data: Record<string, unknown>): Promise<IMcpServerData> {
    const row = data as unknown as IMcpServerData;
    this.rows.set(row.id, row);
    return Promise.resolve(row);
  }

  update(
    id: string,
    data: { url?: string; enabled?: boolean; description?: string },
  ): Promise<IMcpServerData> {
    // `updates` is the list of url repairs, which is what the healing cases
    // count; a retirement's writes are read off the rows.
    if (data.url) this.updates.push({ id, url: data.url });
    const row = this.rows.get(id);
    if (row) this.rows.set(id, { ...row, ...data } as IMcpServerData);
    return Promise.resolve(this.rows.get(id) as IMcpServerData);
  }

  delete(id: string): Promise<void> {
    this.rows.delete(id);
    return Promise.resolve();
  }
}

function build(env: Record<string, string | undefined> = {}) {
  const gateway = new FakeGateway();
  const config = {
    get: (key: string) => env[key],
  } as unknown as ConfigService;
  const hidden: string[] = [];
  const seeder = new McpServerSeeder(
    gateway as unknown as IMcpServerGateway,
    config,
    // The list exists here, so these cases write no setting: the first
    // start is covered at the end of the file.
    outsideAddressServiceFor({ internalHosts: [] }),
    {
      hide: (names: readonly string[]) => {
        hidden.push(...names);
        return Promise.resolve();
      },
    } as unknown as HiddenToolsService,
  );
  return { gateway, seeder, hidden };
}

/** The built-in that is served by the api itself. */
const API_HOSTED = [RANCH_MCP_ID];

/** A row as a database seeded before RANCH-120 holds it. */
const builtInRow = (id: string, enabled = true): IMcpServerData =>
  ({
    id,
    name: id,
    url: DEFAULT_RANCH_MCP_URL,
    builtIn: true,
    enabled,
  }) as IMcpServerData;

/**
 * Knowledge and Documents were the Ranch address under two more names. The
 * start of this build removes the rows, and nothing an operator chose with
 * them is lost on the way.
 */
describe('McpServerSeeder retiring Knowledge and Documents (RANCH-120)', () => {
  function seededBefore(off: string[] = []) {
    const built = build();
    for (const id of [RANCH_MCP_ID, KNOWLEDGE_MCP_ID, DOCUMENTS_MCP_ID]) {
      built.gateway.rows.set(id, builtInRow(id, !off.includes(id)));
    }
    return built;
  }

  it('seeds neither on a fresh database', async () => {
    const { gateway, seeder } = build();
    await seeder.onApplicationBootstrap();

    expect([...gateway.rows.keys()].sort()).toEqual(
      [CLEANSLICE_MCP_ID, RANCH_MCP_ID].sort(),
    );
  });

  it('removes both rows and hides nothing when both were on', async () => {
    const { gateway, seeder, hidden } = seededBefore();
    await seeder.onApplicationBootstrap();

    expect(gateway.rows.has(KNOWLEDGE_MCP_ID)).toBe(false);
    expect(gateway.rows.has(DOCUMENTS_MCP_ID)).toBe(false);
    expect(hidden).toEqual([]);
  });

  it('keeps the tools of a row that was off hidden from agents', async () => {
    const { gateway, seeder, hidden } = seededBefore([DOCUMENTS_MCP_ID]);
    await seeder.onApplicationBootstrap();

    expect(gateway.rows.has(DOCUMENTS_MCP_ID)).toBe(false);
    expect(hidden).toEqual(['query_attachment']);
  });

  it('hides the knowledge tools when Knowledge was off', async () => {
    const { seeder, hidden } = seededBefore([KNOWLEDGE_MCP_ID]);
    await seeder.onApplicationBootstrap();

    expect([...hidden].sort()).toEqual([
      'list_knowledge_documents',
      'query_knowledge',
    ]);
  });

  it('switches Ranch on when it was off and a retired row was on', async () => {
    // Those agents reached this catalogue through the other name; left off,
    // they would be handed no Ranch tool at all.
    const { gateway, seeder } = seededBefore([RANCH_MCP_ID]);
    await seeder.onApplicationBootstrap();

    expect(gateway.rows.get(RANCH_MCP_ID)?.enabled).toBe(true);
  });

  it('leaves Ranch off when everything was off', async () => {
    const { gateway, seeder } = seededBefore([
      RANCH_MCP_ID,
      KNOWLEDGE_MCP_ID,
      DOCUMENTS_MCP_ID,
    ]);
    await seeder.onApplicationBootstrap();

    expect(gateway.rows.get(RANCH_MCP_ID)?.enabled).toBe(false);
  });

  it('says on the Ranch row that every Ranch tool comes through it', async () => {
    const { gateway, seeder } = seededBefore();
    await seeder.onApplicationBootstrap();

    expect(gateway.rows.get(RANCH_MCP_ID)?.description).toBe(
      RANCH_MCP_DESCRIPTION,
    );
  });

  it('does nothing on the start after', async () => {
    const { gateway, seeder, hidden } = seededBefore([DOCUMENTS_MCP_ID]);
    await seeder.onApplicationBootstrap();
    hidden.length = 0;
    gateway.rows.set(RANCH_MCP_ID, {
      ...(gateway.rows.get(RANCH_MCP_ID) as IMcpServerData),
      description: 'as the Owner rewrote it',
    });

    await seeder.onApplicationBootstrap();

    expect(hidden).toEqual([]);
    expect(gateway.rows.get(RANCH_MCP_ID)?.description).toBe(
      'as the Owner rewrote it',
    );
  });

  it('leaves alone a row of that id that is not a built-in', async () => {
    const { gateway, seeder } = build();
    gateway.rows.set(DOCUMENTS_MCP_ID, {
      ...builtInRow(DOCUMENTS_MCP_ID),
      builtIn: false,
    });
    await seeder.onApplicationBootstrap();

    expect(gateway.rows.has(DOCUMENTS_MCP_ID)).toBe(true);
  });
});

describe('DEFAULT_RANCH_MCP_URL', () => {
  it('is the cross-namespace address that answers in the live cluster', () => {
    // Agent pods run in `agents`, the api in `platform`. This is the address
    // the Ranch and Knowledge rows were corrected to by hand and whose
    // endpoint responds.
    expect(DEFAULT_RANCH_MCP_URL).toBe(
      'http://ranch-api.platform.svc.cluster.local/mcp/mcp',
    );
  });

  it('is not the legacy host, which resolves nowhere in any deployment', () => {
    expect(DEFAULT_RANCH_MCP_URL).not.toBe(LEGACY_RANCH_MCP_URL);
    expect(DEFAULT_RANCH_MCP_URL).not.toContain('http://api:3001');
  });
});

describe('McpServerSeeder on a fresh database', () => {
  it('seeds every api-hosted built-in at the default url', async () => {
    const { gateway, seeder } = build();
    await seeder.onApplicationBootstrap();

    for (const id of API_HOSTED) {
      expect(gateway.rows.get(id)?.url).toBe(DEFAULT_RANCH_MCP_URL);
    }
  });

  it('seeds them as enabled built-ins carrying the agent token', async () => {
    const { gateway, seeder } = build();
    await seeder.onApplicationBootstrap();

    const ranch = gateway.rows.get(RANCH_MCP_ID);
    expect(ranch?.builtIn).toBe(true);
    expect(ranch?.enabled).toBe(true);
    expect(ranch?.authValue).toBe('${RANCH_API_TOKEN}');
  });

  it('honours RANCH_MCP_URL for the api-hosted entries', async () => {
    const url = 'http://host.k3d.internal:3000/mcp/mcp';
    const { gateway, seeder } = build({ RANCH_MCP_URL: url });
    await seeder.onApplicationBootstrap();

    for (const id of API_HOSTED) {
      expect(gateway.rows.get(id)?.url).toBe(url);
    }
  });

  it('leaves the externally hosted CleanSlice entry on its own url', async () => {
    const { gateway, seeder } = build({
      RANCH_MCP_URL: 'http://host.k3d.internal:3000/mcp/mcp',
    });
    await seeder.onApplicationBootstrap();

    expect(gateway.rows.get(CLEANSLICE_MCP_ID)?.url).toBe(
      'https://mcp.cleanslice.org/mcp',
    );
  });
});

describe('McpServerSeeder healing an existing deployment', () => {
  /** A database seeded before the fix: the rows exist, pointing nowhere. */
  function seededWithBrokenUrl() {
    const { gateway, seeder } = build();
    for (const id of API_HOSTED) {
      gateway.rows.set(id, {
        id,
        url: LEGACY_RANCH_MCP_URL,
        builtIn: true,
        enabled: true,
      } as IMcpServerData);
    }
    return { gateway, seeder };
  }

  it('repairs every api-hosted built-in, not only CleanSlice', async () => {
    const { gateway, seeder } = seededWithBrokenUrl();
    await seeder.onApplicationBootstrap();

    for (const id of API_HOSTED) {
      expect(gateway.rows.get(id)?.url).toBe(DEFAULT_RANCH_MCP_URL);
    }
  });

  it('does not recreate a row it healed', async () => {
    const { gateway, seeder } = seededWithBrokenUrl();
    await seeder.onApplicationBootstrap();

    expect(gateway.updates.map((u) => u.id).sort()).toEqual(
      [...API_HOSTED].sort(),
    );
  });

  it('is idempotent — a second bootstrap writes nothing', async () => {
    const { gateway, seeder } = seededWithBrokenUrl();
    await seeder.onApplicationBootstrap();
    gateway.updates.length = 0;

    await seeder.onApplicationBootstrap();
    expect(gateway.updates).toEqual([]);
  });

  it('never touches enabled, so an operator who disabled one keeps it off', async () => {
    const { gateway, seeder } = seededWithBrokenUrl();
    gateway.rows.set(RANCH_MCP_ID, {
      ...(gateway.rows.get(RANCH_MCP_ID) as IMcpServerData),
      enabled: false,
    });

    await seeder.onApplicationBootstrap();

    expect(gateway.rows.get(RANCH_MCP_ID)?.enabled).toBe(false);
    expect(gateway.rows.get(RANCH_MCP_ID)?.url).toBe(DEFAULT_RANCH_MCP_URL);
  });
});

/**
 * The reason healing is narrowed. Because the api refuses to let anyone edit
 * a built-in's url, operators have fixed these rows straight in the database.
 * Production currently has Ranch and Knowledge on an address that works and
 * is NOT this default. Replacing it would break a live endpoint on the
 * strength of a value this code merely believes in — a worse outcome than
 * leaving a stale one alone.
 */
describe('McpServerSeeder meeting a hand-corrected row', () => {
  const HAND_FIXED = 'http://ranch-api.platform.svc.cluster.local:8080/mcp/mcp';

  function seededWith(url: string, ids: string[] = API_HOSTED) {
    const { gateway, seeder } = build();
    for (const id of ids) {
      gateway.rows.set(id, {
        id,
        url,
        builtIn: true,
        enabled: true,
      } as IMcpServerData);
    }
    return { gateway, seeder };
  }

  it('leaves a url an operator chose exactly as it is', async () => {
    const { gateway, seeder } = seededWith(HAND_FIXED);
    await seeder.onApplicationBootstrap();

    for (const id of API_HOSTED) {
      expect(gateway.rows.get(id)?.url).toBe(HAND_FIXED);
    }
    expect(gateway.updates).toEqual([]);
  });

  it('retires its neighbours whatever address they were on', async () => {
    // The production shape before RANCH-120: Ranch and Knowledge corrected
    // by hand, Documents missed and still on the address that answers
    // nowhere. Neither neighbour is repaired any more: both are gone.
    const { gateway, seeder } = seededWith(HAND_FIXED, [
      RANCH_MCP_ID,
      KNOWLEDGE_MCP_ID,
    ]);
    gateway.rows.set(DOCUMENTS_MCP_ID, {
      id: DOCUMENTS_MCP_ID,
      url: LEGACY_RANCH_MCP_URL,
      builtIn: true,
      enabled: true,
    } as IMcpServerData);

    await seeder.onApplicationBootstrap();

    expect(gateway.rows.get(RANCH_MCP_ID)?.url).toBe(HAND_FIXED);
    expect(gateway.rows.has(KNOWLEDGE_MCP_ID)).toBe(false);
    expect(gateway.rows.has(DOCUMENTS_MCP_ID)).toBe(false);
    expect(gateway.updates).toEqual([]);
  });

  it('keeps converging CleanSlice unconditionally, as it did before', async () => {
    // That entry has no healOnlyFrom: its url is entirely the api's business
    // and the existing behaviour is deliberate.
    const { gateway, seeder } = build();
    gateway.rows.set(CLEANSLICE_MCP_ID, {
      id: CLEANSLICE_MCP_ID,
      url: 'https://mcp.cleanslice.org',
      builtIn: true,
      enabled: true,
    } as IMcpServerData);

    await seeder.onApplicationBootstrap();

    expect(gateway.rows.get(CLEANSLICE_MCP_ID)?.url).toBe(
      'https://mcp.cleanslice.org/mcp',
    );
  });
});

/**
 * A local install seeded before RANCH_MCP_URL was set: its rows hold the
 * in-cluster default, which resolves nowhere outside the cluster. Setting the
 * variable has to be enough to recover it, without an edit to the database
 * (RANCH-58).
 */
describe('McpServerSeeder given RANCH_MCP_URL after the default was seeded', () => {
  const LOCAL = 'http://host.k3d.internal:3333/mcp/mcp';
  const HAND_FIXED = 'http://ranch-api.platform.svc.cluster.local:8080/mcp/mcp';

  function seeded(env: Record<string, string | undefined>, url: string) {
    const { gateway, seeder } = build(env);
    for (const id of API_HOSTED) {
      gateway.rows.set(id, {
        id,
        url,
        builtIn: true,
        enabled: true,
      } as IMcpServerData);
    }
    return { gateway, seeder };
  }

  it('moves every api-hosted row off the default onto the configured address', async () => {
    const { gateway, seeder } = seeded(
      { RANCH_MCP_URL: LOCAL },
      DEFAULT_RANCH_MCP_URL,
    );
    await seeder.onApplicationBootstrap();

    for (const id of API_HOSTED) {
      expect(gateway.rows.get(id)?.url).toBe(LOCAL);
    }
  });

  it('still leaves a row an operator corrected by hand', async () => {
    const { gateway, seeder } = seeded({ RANCH_MCP_URL: LOCAL }, HAND_FIXED);
    await seeder.onApplicationBootstrap();

    for (const id of API_HOSTED) {
      expect(gateway.rows.get(id)?.url).toBe(HAND_FIXED);
    }
    expect(gateway.updates).toEqual([]);
  });

  it('without the variable, a row on the default stays where it is', async () => {
    const { gateway, seeder } = seeded({}, DEFAULT_RANCH_MCP_URL);
    await seeder.onApplicationBootstrap();

    expect(gateway.updates).toEqual([]);
  });
});

/**
 * RANCH-79, K7. The built-in rows point at this API's own tool endpoint
 * inside the cluster, over plain http: exactly what the outside-address rule
 * refuses. So at first start, when the Owner has no internal host list yet,
 * the seeder puts the hosts the installation itself is made of on it: the
 * built-in rows as they stand, and the addresses the environment names.
 * Nothing a person can write is read for it, and a list that exists is the
 * Owner's.
 */
describe('McpServerSeeder: the internal host list at first start', () => {
  function seeded(
    env: Record<string, string | undefined> = {},
    existingList: string[] | null = null,
  ) {
    const gateway = new FakeGateway();
    const upsert = jest.fn((_group: string, _name: string, _data: unknown) =>
      Promise.resolve(),
    );
    const settings = {
      findByKey: () =>
        Promise.resolve(existingList ? { value: existingList } : null),
      upsert,
    } as unknown as ISettingGateway;
    const outside = new OutsideAddressService(settings, {
      env: { RANCH_VERSION: '0.0.0-spec' },
      lookup: (host) =>
        Promise.resolve([
          {
            address:
              host.endsWith('.internal') || host.endsWith('.local')
                ? '10.0.0.8'
                : '93.184.216.34',
            family: 4,
          },
        ]),
    });
    const config = {
      get: (key: string) => env[key],
    } as unknown as ConfigService;
    const seeder = new McpServerSeeder(
      gateway as unknown as IMcpServerGateway,
      config,
      outside,
      { hide: () => Promise.resolve() } as unknown as HiddenToolsService,
    );
    const written = (): string[] | null =>
      upsert.mock.calls.length
        ? (upsert.mock.calls[0][2] as { value: string[] }).value
        : null;
    return { gateway, seeder, outside, upsert, written };
  }

  it('lists the host of its own tool endpoint on a fresh database', async () => {
    const { seeder, written, upsert } = seeded();

    await seeder.onApplicationBootstrap();

    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0].slice(0, 2)).toEqual([
      'security',
      'internal_hosts',
    ]);
    // The public documentation server needs no entry.
    expect(written()).toEqual(['ranch-api.platform.svc.cluster.local']);
  });

  it('lists the addresses the environment names, when they are not public https', async () => {
    const { seeder, written } = seeded({
      RANCH_MCP_URL: 'http://host.k3d.internal:3333/mcp/mcp',
      PUBLIC_API_URL: 'http://ranch.internal:8080',
      CLEANSLICE_MCP_URL: 'https://docs.example.com/mcp',
    });

    await seeder.onApplicationBootstrap();

    expect(written()).toEqual([
      'host.k3d.internal:3333',
      'ranch.internal:8080',
    ]);
  });

  it('writes nothing when everything it is made of is public https', async () => {
    const { seeder, upsert } = seeded({
      RANCH_MCP_URL: 'https://api.example.com/mcp/mcp',
      PUBLIC_API_URL: 'https://api.example.com',
    });

    await seeder.onApplicationBootstrap();

    expect(upsert).not.toHaveBeenCalled();
  });

  it('takes a built-in row as it stands, corrected by hand included', async () => {
    const { gateway, seeder, written } = seeded();
    gateway.rows.set(RANCH_MCP_ID, {
      id: RANCH_MCP_ID,
      url: 'http://ranch-api.platform.svc.cluster.local:3000/mcp/mcp',
      builtIn: true,
    } as IMcpServerData);

    await seeder.onApplicationBootstrap();

    expect(written()).toEqual([
      'ranch-api.platform.svc.cluster.local',
      'ranch-api.platform.svc.cluster.local:3000',
    ]);
  });

  it('never touches a list that exists, an empty one included', async () => {
    const { seeder, upsert } = seeded({}, []);

    await seeder.onApplicationBootstrap();

    expect(upsert).not.toHaveBeenCalled();
  });

  it('lets what waits for the list go on even when the rows could not be written', async () => {
    const { gateway, seeder, outside } = seeded();
    gateway.create = () => Promise.reject(new Error('database is away'));

    await expect(seeder.onApplicationBootstrap()).rejects.toThrow(
      'database is away',
    );
    // Resolves at once: the seed ran, with what the environment names.
    await expect(
      Promise.race([
        outside.whenSeeded().then(() => 'seeded'),
        new Promise((resolve) => setTimeout(() => resolve('waiting'), 50)),
      ]),
    ).resolves.toBe('seeded');
  });
});
