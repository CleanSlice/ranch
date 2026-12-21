import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import {
  MCP_TOOL_METADATA_KEY,
  toolAudienceOf,
  type ToolMetadata,
} from '#/mcp/decorators';
import { toolMetadataProblems } from '#/mcp/services/mcp-registry.service';
import { asGuest, asPerson, asTrustedAgent } from '#/mcp/testing';
import { OPERATOR_REFUSAL } from '#/mcp/tooling';
import { ROLES_METADATA_KEY } from '#/user/auth/guards';
import { UserRoleTypes } from '#/user/user/domain';
import { MemoryGrowthGateway } from './domain/__fixtures__/memoryGrowthGateway';
import { GrowthService } from './domain/growth.service';
import type { GrowthCollectorService } from './domain/growthCollector.service';
import type {
  GrowthSettings,
  IGrowthConnections,
} from './domain/growthSettings';
import { GrowthController } from './growth.controller';
import { GrowthTool } from './growth.tool';

const TOKEN = 'ghp_secret-value-never-shown';
const CONNECTIONS: IGrowthConnections = {
  github: { repo: 'example-org/example-repo', token: TOKEN },
  site: {
    host: 'https://analytics.example.com',
    projectId: '1',
    apiKey: 'phx_secret',
    siteHost: 'example.com',
  },
  npm: { pkg: '@example/example-cli' },
  runAt: '00:40',
  label: { repo: 'example-org/example-repo', siteHost: 'example.com' },
};

/** The Ranch admin agent's request: its token carries Owner, which decides nothing. */
const ranchAgent = (): Request =>
  ({
    user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

function setup(withGoal = true) {
  const gateway = new MemoryGrowthGateway();
  if (withGoal) {
    gateway.goal = {
      startDate: '2026-12-01',
      endDate: '2027-02-28',
      target: 1000,
      timeZone: 'Europe/Kyiv',
    };
  }
  const settings = {
    read: async () => CONNECTIONS,
  } as unknown as GrowthSettings;
  const collector = {
    isCollecting: () => false,
    nextRunAt: async () => null,
    start: () => true,
  } as unknown as GrowthCollectorService;
  const service = new GrowthService(gateway, settings, collector);
  return { gateway, service, tool: new GrowthTool(service) };
}

const metaOf = (name: string) =>
  Reflect.getMetadata(
    MCP_TOOL_METADATA_KEY,
    Object.getOwnPropertyDescriptor(GrowthTool.prototype, name)?.value,
  ) as ToolMetadata;

const admin = () => asPerson(ranchAgent(), UserRoleTypes.Admin, 'admin-1');

describe('GrowthTool', () => {
  it('carries the metadata the registry asks for, and is for admins', () => {
    for (const name of ['getGrowth', 'logActivity']) {
      expect(toolMetadataProblems(metaOf(name))).toEqual([]);
    }
    for (const name of ['getGrowth', 'logActivity']) {
      const method: unknown = Object.getOwnPropertyDescriptor(
        GrowthTool.prototype,
        name,
      )?.value;
      expect(toolAudienceOf(GrowthTool, method)).toBe('admin');
    }
    expect(metaOf('logActivity').effect).toBe('write');
  });

  it('answers an Admin the figures and the asked week, and nothing from settings', async () => {
    const { tool } = setup();
    const result = await tool.getGrowth({ week: 'W4' }, undefined, admin());
    const text = JSON.stringify(result);
    expect(result.isError).toBeFalsy();
    expect(text).toContain('headline');
    expect(text).toContain('W4');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('phx_secret');
    expect(text).not.toContain('analytics.example.com');
  });

  it('refuses a User, and the agent acting for itself', async () => {
    const { tool, gateway } = setup();
    const own = {
      user: { sub: 'user-9', email: '', sid: 's', roles: [UserRoleTypes.User] },
    } as unknown as Request;
    const plainAgent = asTrustedAgent({
      user: { sub: 'agent:helper', email: '', roles: [UserRoleTypes.Agent] },
    } as unknown as Request);
    for (const req of [
      asPerson(ranchAgent(), UserRoleTypes.User, 'user-7'),
      own,
      plainAgent,
    ]) {
      await expect(tool.getGrowth({}, undefined, req)).rejects.toThrow(
        OPERATOR_REFUSAL,
      );
      await expect(
        tool.logActivity({ channel: 'reddit' }, undefined, req),
      ).rejects.toThrow(OPERATOR_REFUSAL);
    }
    await expect(
      tool.getGrowth({}, undefined, asGuest(ranchAgent())),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(gateway.activities).toHaveLength(0);
  });

  it('logs one activity, dated today in the goal zone by default', async () => {
    const { tool, gateway } = setup();
    const result = await tool.logActivity(
      {
        channel: 'hacker_news',
        note: 'Show HN',
        link: 'https://news.example.com/item?id=1',
      },
      undefined,
      asPerson(ranchAgent(), UserRoleTypes.Owner, 'owner-1'),
    );
    expect(result.isError).toBeFalsy();
    expect(gateway.activities).toHaveLength(1);
    expect(gateway.activities[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('answers a bad link or channel as an error, and writes nothing', async () => {
    const { tool, gateway } = setup();
    const bad = await tool.logActivity(
      { channel: 'reddit', link: 'javascript:alert(1)' },
      undefined,
      admin(),
    );
    expect(bad.isError).toBe(true);
    const unknown = await tool.logActivity(
      { channel: 'myspace' },
      undefined,
      admin(),
    );
    expect(unknown.isError).toBe(true);
    expect(gateway.activities).toHaveLength(0);
  });
});

describe('GrowthController', () => {
  const req = { user: { sub: 'admin-1' } } as unknown as Request;

  it('is for the Owner and Admins only', () => {
    expect(Reflect.getMetadata(ROLES_METADATA_KEY, GrowthController)).toEqual([
      UserRoleTypes.Owner,
      UserRoleTypes.Admin,
    ]);
  });

  it('refuses a goal that ends before it starts, or an unknown zone', async () => {
    const { service, gateway } = setup(false);
    const controller = new GrowthController(service);
    await expect(
      controller.putGoal(
        {
          startDate: '2027-02-28',
          endDate: '2026-12-01',
          target: 10,
          timeZone: 'UTC',
        },
        req,
      ),
    ).rejects.toThrow('The end date must be a date after the start date.');
    await expect(
      controller.putGoal(
        {
          startDate: '2026-12-01',
          endDate: '2027-02-28',
          target: 10,
          timeZone: 'Mars/Base',
        },
        req,
      ),
    ).rejects.toThrow('The time zone is not a known IANA name.');
    expect(gateway.goal).toBeNull();
  });

  it('refuses a week that is not a Monday', async () => {
    const { service } = setup();
    await expect(
      new GrowthController(service).patchWeek('2026-12-23', { plan: 10 }, req),
    ).rejects.toThrow('A week is named by its Monday.');
  });

  it('answers 404 for an unknown activity', async () => {
    const { service } = setup();
    await expect(
      new GrowthController(service).removeActivity('nope'),
    ).rejects.toThrow('No such activity.');
  });

  it('answers 409 while a collection runs', () => {
    const service = { collect: () => false } as unknown as GrowthService;
    expect(() => new GrowthController(service).collect()).toThrow();
  });
});
