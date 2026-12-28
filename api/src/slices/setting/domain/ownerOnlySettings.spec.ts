import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { asPerson } from '#/mcp/testing';
import { RancherTool } from '#/rancher/rancher.tool';
import { UserRoleTypes } from '#/user/user/domain';
import { SettingController } from '../setting.controller';
import { SettingTool } from '../setting.tool';
import type { IInfraConfigGateway } from './infraConfig.gateway';
import {
  OWNER_ONLY_SETTING_KEYS,
  OwnerOnlySettingCodes,
  ownerOnlySetting,
  ownerOnlySettingRefusal,
} from './ownerOnlySettings';
import type { ISettingGateway } from './setting.gateway';
import {
  SETTING_CATALOG,
  describeSettingCatalog,
  findSettingDefinition,
} from './settingCatalog';

/**
 * The settings only the Owner writes, on every surface that writes a setting
 * (RANCH-79): the route's PUT and DELETE, and the two tools the assistant
 * has for the same, `upsert_setting` and `delete_setting`.
 *
 * Two kinds joined the set here. Self-registration: an Admin limited to some
 * agents could open sign-up and make themselves a second account that the
 * limits were never written for. And the settings that name a destination:
 * a stored secret is write-only for everybody, but the API sends it where
 * these keys say, so whoever writes one of them reads the secret.
 *
 * The list is written out here, not read from the table: a key that leaves
 * the table has to fail this spec.
 */
const SELF_REGISTRATION = 'auth.registration_enabled';
// What a sign-up reaches (RANCH-85): the same door as opening sign-up.
const SIGNUP_ACCESS = 'auth.signup_agent_access';

const DESTINATIONS = [
  'infrastructure.argo_url',
  'infrastructure.api_public_url',
  'infrastructure.lightrag_url',
  'infrastructure.agents_namespace',
  'knowledge.url',
  'integrations.bridle_url',
  'integrations.ranch_api_url',
  'integrations.s3_endpoint',
  'integrations.s3_endpoint_agent',
  'integrations.s3_bucket',
  'integrations.aws_region',
  'integrations.secret_provider',
  'integrations.aws_secret_prefix',
  // The account the storage and the secret store are reached with: a key
  // pair of somebody's own account sends there every secret set afterwards.
  'integrations.aws_access_key_id',
  'integrations.aws_secret_access_key',
  // The Growth page's analytics host, which the analytics key goes to.
  'growth.posthog_host',
  // The bucket knowledge source files are kept in.
  'knowledge.s3_bucket',
  // Retired: nothing reads it. Still the Owner's alone, so the row a
  // start report names is not put back by somebody else (RANCH-79, K6).
  'infrastructure.kube_skip_tls_verify',
];

/**
 * The exception list of the outside-address rule. In the table with the
 * destinations; its writes are walked in `internalHostsSetting.spec.ts`,
 * because its value is a list of hosts and not any string.
 */
const INTERNAL_HOSTS = 'security.internal_hosts';

/**
 * Catalogued, and not in the table on purpose: nothing reads it. The
 * knowledge sources' bucket is `knowledge.s3_bucket`, then the environment
 * (`KnowledgeConfigGateway.resolve`); `IInfraConfigGateway.getReinsBucket`
 * has no caller. The day something calls it, this fails and the key joins.
 */
const NAMED_BUT_READ_BY_NOTHING = 'infrastructure.reins_bucket';

const sourcesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourcesUnder(join(dir, entry.name))
      : entry.name.endsWith('.ts')
        ? [join(dir, entry.name)]
        : [],
  );

const split = (key: string): [string, string] => {
  const at = key.indexOf('.');
  return [key.slice(0, at), key.slice(at + 1)];
};

/** Settings in memory: what a refused write must leave as it was. */
function world() {
  const rows = new Map<string, string>();
  for (const key of [SELF_REGISTRATION, ...DESTINATIONS, 'organization.name']) {
    rows.set(key, 'as-the-owner-left-it');
  }
  const row = (group: string, name: string) => {
    const value = rows.get(`${group}.${name}`);
    return value === undefined
      ? null
      : {
          id: `${group}.${name}`,
          group,
          name,
          valueType: 'string' as const,
          value,
          updatedAt: new Date('2026-12-19T10:00:00.000Z'),
        };
  };
  const gateway = {
    findByKey: (group: string, name: string) =>
      Promise.resolve(row(group, name)),
    upsert: (group: string, name: string, data: { value: unknown }) => {
      rows.set(`${group}.${name}`, String(data.value));
      return Promise.resolve(row(group, name));
    },
    delete: (group: string, name: string) => {
      rows.delete(`${group}.${name}`);
      return Promise.resolve();
    },
  } as unknown as ISettingGateway;
  const infraConfig = { invalidate: () => undefined } as IInfraConfigGateway;
  const stub = {} as never;
  return {
    rows,
    controller: new SettingController(gateway, infraConfig),
    settingTool: new SettingTool(gateway, infraConfig),
    rancherTool: new RancherTool(
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      gateway,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
    ),
  };
}

/** A console session, as the route sees it. */
const session = (role: UserRoleTypes) =>
  ({ user: { sub: `user-${role}`, email: '', roles: [role] } }) as never;

/** The assistant's own token, working for a person of this role. */
const through = (role: UserRoleTypes): Request =>
  asPerson(
    {
      user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
    } as unknown as Request,
    role,
    `user-${role}`,
  );

const said = (result: unknown): { error?: string; reason?: string } =>
  JSON.parse((result as { content: { text: string }[] }).content[0].text) as {
    error?: string;
    reason?: string;
  };

type Surface = {
  name: string;
  /** Runs the write; answers the refusal's sentence, or null when it went through. */
  write: (
    w: ReturnType<typeof world>,
    role: UserRoleTypes,
    group: string,
    name: string,
  ) => Promise<{ sentence: string; code: string } | null>;
};

const routeRefusal = async (
  run: () => Promise<unknown>,
): Promise<{ sentence: string; code: string } | null> => {
  try {
    await run();
    return null;
  } catch (e) {
    if (!(e instanceof ForbiddenException)) throw e;
    const body = e.getResponse() as { message: string; code: string };
    return { sentence: body.message, code: body.code };
  }
};

const toolRefusal = (
  result: unknown,
): { sentence: string; code: string } | null => {
  const answer = said(result);
  return answer.reason === 'owner_only' && answer.error
    ? { sentence: answer.error, code: 'owner_only' }
    : null;
};

const SURFACES: Surface[] = [
  {
    name: 'PUT /settings/:group/:name',
    write: (w, role, group, name) =>
      routeRefusal(() =>
        w.controller.upsert(
          group,
          name,
          { value: 'changed', valueType: 'string' } as never,
          session(role),
        ),
      ),
  },
  {
    name: 'DELETE /settings/:group/:name',
    write: (w, role, group, name) =>
      routeRefusal(() => w.controller.remove(group, name, session(role))),
  },
  {
    name: 'upsert_setting',
    write: async (w, role, group, name) =>
      toolRefusal(
        await w.rancherTool.upsertSetting(
          { group, name, value: 'changed', valueType: 'string' },
          null,
          through(role),
        ),
      ),
  },
  {
    name: 'delete_setting',
    write: async (w, role, group, name) =>
      toolRefusal(
        await w.settingTool.deleteSetting(
          { group, name, confirm: true },
          null,
          through(role),
        ),
      ),
  },
];

describe('the settings only the Owner writes', () => {
  it('the table holds self-registration and every destination key, and nothing this spec does not name', () => {
    expect([...OWNER_ONLY_SETTING_KEYS].sort()).toEqual(
      [
        'agent_defaults.image',
        // What a switched-off built-in tool server left behind (RANCH-120).
        'agent_defaults.hidden_tools',
        SELF_REGISTRATION,
        SIGNUP_ACCESS,
        ...DESTINATIONS,
        INTERNAL_HOSTS,
      ].sort(),
    );
  });

  it('every entry names a key the platform reads, with its own reason and code', () => {
    const sentences = new Set<string>();
    for (const key of OWNER_ONLY_SETTING_KEYS) {
      const [group, name] = split(key);
      expect(findSettingDefinition(group, name)).toBeDefined();
      const entry = ownerOnlySetting(group, name);
      expect(entry).not.toBeNull();
      expect(entry!.message).toContain(`«${key}»`);
      expect(entry!.message).toContain('Only the Owner can change it.');
      expect(ownerOnlySettingRefusal(group, name)).toBe(entry!.message);
      sentences.add(entry!.message.replace(`«${key}»`, ''));
    }
    // A reason per entry: only the two addresses of one service, and the
    // two halves of one key pair, share theirs.
    expect(sentences.size).toBe(OWNER_ONLY_SETTING_KEYS.length - 2);
    expect(ownerOnlySetting('auth', 'registration_enabled')!.code).toBe(
      OwnerOnlySettingCodes.Registration,
    );
    for (const key of DESTINATIONS) {
      expect(ownerOnlySetting(...split(key))!.code).toBe(
        OwnerOnlySettingCodes.Destination,
      );
    }
    // What was the Owner's before keeps the code consoles already know.
    expect(ownerOnlySetting('agent_defaults', 'image')!.code).toBe(
      'ASSISTANT_BUILT_FROM',
    );
    // Which tools the assistant is offered is part of what it is built from.
    expect(ownerOnlySetting('agent_defaults', 'hidden_tools')!.code).toBe(
      'ASSISTANT_BUILT_FROM',
    );
    expect(ownerOnlySetting('rancher', 'seeded_hash')!.code).toBe(
      'ASSISTANT_BUILT_FROM',
    );
  });

  it('a bucket key nothing reads stays out, until something reads it', () => {
    expect(
      ownerOnlySettingRefusal(...split(NAMED_BUT_READ_BY_NOTHING)),
    ).toBeNull();
    const callers = sourcesUnder(join(__dirname, '..', '..')).filter(
      (file) =>
        !file.endsWith('.spec.ts') &&
        !file.replace(/\\/g, '/').includes('/setting/') &&
        readFileSync(file, 'utf8').includes('getReinsBucket'),
    );
    expect(callers).toEqual([]);
  });

  it('is asked the same way whatever the case or the spaces around the key', () => {
    expect(ownerOnlySettingRefusal(' Auth ', 'Registration_Enabled')).toBe(
      ownerOnlySettingRefusal('auth', 'registration_enabled'),
    );
    expect(ownerOnlySettingRefusal('auth', 'registration_enabled')).not.toBe(
      null,
    );
  });

  describe.each(SURFACES)('$name', ({ write }) => {
    it.each([SELF_REGISTRATION, ...DESTINATIONS])(
      'refuses an Admin «%s», says whose it is, and leaves the value alone',
      async (key) => {
        const w = world();
        const [group, name] = split(key);
        const refused = await write(w, UserRoleTypes.Admin, group, name);
        expect(refused).not.toBeNull();
        expect(refused!.sentence).toBe(ownerOnlySettingRefusal(group, name));
        expect(refused!.sentence).toContain('Only the Owner can change it.');
        expect(w.rows.get(key)).toBe('as-the-owner-left-it');
      },
    );

    it.each([SELF_REGISTRATION, ...DESTINATIONS])(
      'lets the Owner write «%s»',
      async (key) => {
        const w = world();
        const [group, name] = split(key);
        expect(await write(w, UserRoleTypes.Owner, group, name)).toBeNull();
        expect(w.rows.get(key)).not.toBe('as-the-owner-left-it');
      },
    );

    it('leaves every other setting an Admin’s, as before', async () => {
      const w = world();
      expect(
        await write(w, UserRoleTypes.Admin, 'organization', 'name'),
      ).toBeNull();
      expect(w.rows.get('organization.name')).not.toBe('as-the-owner-left-it');
    });
  });

  it('the route answers each kind with its own code', async () => {
    const w = world();
    const code = async (key: string) =>
      (await SURFACES[0].write(w, UserRoleTypes.Admin, ...split(key)))?.code;
    expect(await code(SELF_REGISTRATION)).toBe('REGISTRATION_OWNER_ONLY');
    for (const key of DESTINATIONS) {
      expect(await code(key)).toBe('DESTINATION_OWNER_ONLY');
    }
    expect(await code('agent_defaults.image')).toBe('ASSISTANT_BUILT_FROM');
    expect(await code('rancher.seeded_hash')).toBe('ASSISTANT_BUILT_FROM');
  });

  it('the catalogue the assistant reads marks each of them, and only them', () => {
    const lines = describeSettingCatalog().split('\n');
    for (const def of SETTING_CATALOG) {
      const key = `${def.group}.${def.name}`;
      const line = lines.find((l) => l.startsWith(`${key} — `));
      expect(line).toBeDefined();
      expect([key, line!.includes('Owner only')]).toEqual([
        key,
        OWNER_ONLY_SETTING_KEYS.includes(key),
      ]);
    }
  });
});
