import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { asPerson } from '#/mcp/testing';
import { RancherTool } from '#/rancher/rancher.tool';
import { UserRoleTypes } from '#/user/user/domain';
import { SettingController } from '../setting.controller';
import { SettingTool } from '../setting.tool';
import type { IInfraConfigGateway } from './infraConfig.gateway';
import {
  INTERNAL_HOSTS_GROUP,
  INTERNAL_HOSTS_KEY,
  INTERNAL_HOSTS_NAME,
  SETTING_VALUE_REFUSED,
  settingValueRefusal,
} from './internalHostsSetting';
import {
  OWNER_ONLY_SETTING_KEYS,
  OwnerOnlySettingCodes,
  ownerOnlySetting,
} from './ownerOnlySettings';
import type { ISettingGateway } from './setting.gateway';
import { findSettingDefinition } from './settingCatalog';

/**
 * The internal host list (RANCH-79): the hosts inside the installation's
 * own network that the outside-address rule lets the API call. Whoever
 * writes it decides which inside addresses the API will call, and with
 * which credentials, so it is the Owner's on every surface that writes a
 * setting, and a value that is not a list of hosts is not stored.
 */
const AS_LEFT = ['ranch-api.platform.svc.cluster.local'];

function world() {
  const rows = new Map<string, unknown>([[INTERNAL_HOSTS_KEY, AS_LEFT]]);
  const row = (group: string, name: string) => {
    const key = `${group}.${name}`;
    return rows.has(key)
      ? {
          id: key,
          group,
          name,
          valueType: 'json' as const,
          value: rows.get(key),
          updatedAt: new Date('2026-12-20T10:00:00.000Z'),
        }
      : null;
  };
  const gateway = {
    findByKey: (group: string, name: string) =>
      Promise.resolve(row(group, name)),
    upsert: (group: string, name: string, data: { value: unknown }) => {
      rows.set(`${group}.${name}`, data.value);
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

const session = (role: UserRoleTypes) =>
  ({ user: { sub: `user-${role}`, email: '', roles: [role] } }) as never;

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

const put = (
  w: ReturnType<typeof world>,
  role: UserRoleTypes,
  value: unknown,
  valueType: 'string' | 'json' = 'json',
) =>
  w.controller.upsert(
    INTERNAL_HOSTS_GROUP,
    INTERNAL_HOSTS_NAME,
    { value, valueType } as never,
    session(role),
  );

const upsertTool = (
  w: ReturnType<typeof world>,
  role: UserRoleTypes,
  value: unknown,
  valueType: 'string' | 'json' = 'json',
) =>
  w.rancherTool.upsertSetting(
    {
      group: INTERNAL_HOSTS_GROUP,
      name: INTERNAL_HOSTS_NAME,
      value,
      valueType,
    },
    null,
    through(role),
  );

describe('the internal host list as a setting', () => {
  it('is in the Owner-only table and in the catalogue', () => {
    expect(INTERNAL_HOSTS_KEY).toBe('security.internal_hosts');
    expect(OWNER_ONLY_SETTING_KEYS).toContain(INTERNAL_HOSTS_KEY);
    const entry = ownerOnlySetting(INTERNAL_HOSTS_GROUP, INTERNAL_HOSTS_NAME);
    expect(entry?.code).toBe(OwnerOnlySettingCodes.Destination);
    expect(entry?.message).toContain('Only the Owner can change it.');
    const definition = findSettingDefinition(
      INTERNAL_HOSTS_GROUP,
      INTERNAL_HOSTS_NAME,
    );
    expect(definition?.valueType).toBe('json');
    expect(definition?.secret).toBe(false);
  });

  describe('an Admin', () => {
    it('is refused on the route, and the list stays', async () => {
      const w = world();
      await expect(
        put(w, UserRoleTypes.Admin, ['wiki.corp.example.com']),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        w.controller.remove(
          INTERNAL_HOSTS_GROUP,
          INTERNAL_HOSTS_NAME,
          session(UserRoleTypes.Admin),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(w.rows.get(INTERNAL_HOSTS_KEY)).toEqual(AS_LEFT);
    });

    it('is refused through upsert_setting and delete_setting', async () => {
      const w = world();
      expect(
        said(
          await upsertTool(w, UserRoleTypes.Admin, ['wiki.corp.example.com']),
        ).reason,
      ).toBe('owner_only');
      expect(
        said(
          await w.settingTool.deleteSetting(
            {
              group: INTERNAL_HOSTS_GROUP,
              name: INTERNAL_HOSTS_NAME,
              confirm: true,
            },
            null,
            through(UserRoleTypes.Admin),
          ),
        ).reason,
      ).toBe('owner_only');
      expect(w.rows.get(INTERNAL_HOSTS_KEY)).toEqual(AS_LEFT);
    });
  });

  describe('the Owner', () => {
    it('writes a list on the route, stored in one spelling', async () => {
      const w = world();
      await put(w, UserRoleTypes.Owner, [
        ' Wiki.Corp.Example.com ',
        'ranch-api.platform.svc.cluster.local:3000',
        'wiki.corp.example.com',
      ]);
      expect(w.rows.get(INTERNAL_HOSTS_KEY)).toEqual([
        'wiki.corp.example.com',
        'ranch-api.platform.svc.cluster.local:3000',
      ]);
    });

    it('writes the same list through upsert_setting, as JSON or as its text', async () => {
      const w = world();
      expect(
        said(await upsertTool(w, UserRoleTypes.Owner, ['10.0.0.7:9000'])).error,
      ).toBeUndefined();
      expect(w.rows.get(INTERNAL_HOSTS_KEY)).toEqual(['10.0.0.7:9000']);
      expect(
        said(
          await upsertTool(
            w,
            UserRoleTypes.Owner,
            '["wiki.corp.example.com"]',
            'string',
          ),
        ).error,
      ).toBeUndefined();
      expect(w.rows.get(INTERNAL_HOSTS_KEY)).toEqual(['wiki.corp.example.com']);
    });

    it('may empty the list and may delete it', async () => {
      const w = world();
      await put(w, UserRoleTypes.Owner, []);
      expect(w.rows.get(INTERNAL_HOSTS_KEY)).toEqual([]);
      await w.controller.remove(
        INTERNAL_HOSTS_GROUP,
        INTERNAL_HOSTS_NAME,
        session(UserRoleTypes.Owner),
      );
      expect(w.rows.has(INTERNAL_HOSTS_KEY)).toBe(false);
    });

    it.each([
      [['https://wiki.corp.example.com']],
      [['*.corp.example.com']],
      [['10.0.0.0/8']],
      [['wiki.corp.example.com', 42]],
      ['wiki.corp.example.com'],
      [{ host: 'wiki.corp.example.com' }],
      [null],
    ])('is told why %j is not a list of hosts, on the route', async (value) => {
      const w = world();
      let caught: unknown;
      try {
        await put(w, UserRoleTypes.Owner, value);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      const body = (caught as BadRequestException).getResponse() as {
        code: string;
        message: string;
      };
      expect(body.code).toBe(SETTING_VALUE_REFUSED);
      expect(body.message).toEqual(expect.any(String));
      expect(w.rows.get(INTERNAL_HOSTS_KEY)).toEqual(AS_LEFT);
    });

    it('is told the same through upsert_setting, and nothing is stored', async () => {
      const w = world();
      const answer = said(
        await upsertTool(w, UserRoleTypes.Owner, ['https://wiki.example.com']),
      );
      expect(answer.reason).toBe('value_refused');
      expect(answer.error).toBe(
        settingValueRefusal(INTERNAL_HOSTS_GROUP, INTERNAL_HOSTS_NAME, {
          valueType: 'json',
          value: ['https://wiki.example.com'],
        }),
      );
      expect(w.rows.get(INTERNAL_HOSTS_KEY)).toEqual(AS_LEFT);
    });
  });

  it('asks nothing of any other setting', () => {
    expect(
      settingValueRefusal('organization', 'name', {
        valueType: 'string',
        value: 'anything at all',
      }),
    ).toBeNull();
  });
});
