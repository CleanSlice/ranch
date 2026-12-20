import { BadRequestException } from '@nestjs/common';
import { McpServerController } from './mcpServer.controller';
import { McpServerService } from './domain';
import type { IMcpServerData, IMcpServerGateway } from './domain';
import type { AssistantBuildService } from '#/agent/assistantBuild/domain/assistantBuild.service';
import {
  OUTSIDE_ADDRESS_REFUSED,
  outsideAddressServiceFor,
} from '#/setup/outsideAddress';

/**
 * RANCH-79, K7. The route holds the address of a tool server to the same
 * rule as the tools do, because both go through `McpServerService`: a new or
 * a changed address must pass, and a refusal is a 400 with the code, the
 * reason and a sentence.
 */
const row = (overrides: Partial<IMcpServerData> = {}): IMcpServerData => ({
  id: 'mcp-1',
  name: 'Tickets',
  description: null,
  url: 'https://tools.example.com/mcp',
  transport: 'streamableHttp',
  authType: 'none',
  authValue: null,
  oauthClientId: null,
  enabled: true,
  builtIn: false,
  templateIds: [],
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...overrides,
});

function harness(policy: { internalHosts?: string[] } = {}) {
  const create = jest.fn((data: Partial<IMcpServerData>) =>
    Promise.resolve(row(data)),
  );
  const update = jest.fn((_id: string, data: Partial<IMcpServerData>) =>
    Promise.resolve(row(data)),
  );
  const findById = jest.fn((_id: string) =>
    Promise.resolve<IMcpServerData | null>(row()),
  );
  const gateway = { create, update, findById } as unknown as IMcpServerGateway;
  const build = {
    markOne: (_kind: string, one: unknown) => one,
  } as unknown as AssistantBuildService;
  const controller = new McpServerController(
    gateway,
    {} as never,
    build,
    new McpServerService(gateway, outsideAddressServiceFor(policy)),
  );
  return { controller, create, update, findById };
}

async function refusalOf(run: Promise<unknown>): Promise<BadRequestException> {
  const error = await run.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BadRequestException);
  return error as BadRequestException;
}

describe('McpServerController — the address of a tool server', () => {
  it.each([
    ['plain http to a public host', 'http://tools.example.com/mcp', 'scheme'],
    ['a private address', 'https://10.0.0.8/mcp', 'private_address'],
    [
      'a cluster name',
      'https://tools.platform.svc.cluster.local/mcp',
      'private_host',
    ],
    [
      'an address with a password',
      'https://bot:hunter2@tools.example.com/mcp',
      'credentials',
    ],
  ])('POST refuses %s and stores nothing', async (_what, url, reason) => {
    const { controller, create } = harness();

    const refusal = await refusalOf(
      controller.create({ name: 'Tickets', url }),
    );

    expect(refusal.getStatus()).toBe(400);
    expect(refusal.getResponse()).toMatchObject({
      code: OUTSIDE_ADDRESS_REFUSED,
      reason,
    });
    expect(refusal.message).toMatch(
      /^This address cannot be used for a tool server\. /,
    );
    expect(refusal.message).not.toContain('hunter2');
    expect(create).not.toHaveBeenCalled();
  });

  it('POST stores a public https address, and a listed host over http', async () => {
    const { controller, create } = harness({
      internalHosts: ['tools.platform.svc.cluster.local'],
    });

    await controller.create({
      name: 'Tickets',
      url: 'https://tools.example.com/mcp',
    });
    await controller.create({
      name: 'Inside',
      url: 'http://tools.platform.svc.cluster.local/mcp',
    });

    expect(create).toHaveBeenCalledTimes(2);
  });

  it('PATCH refuses a new address the rule does not accept', async () => {
    const { controller, update } = harness();

    const refusal = await refusalOf(
      controller.update('mcp-1', { url: 'http://169.254.169.254/latest' }),
    );

    expect(refusal.getResponse()).toMatchObject({
      code: OUTSIDE_ADDRESS_REFUSED,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('PATCH still changes a row whose stored address would not pass today', async () => {
    const { controller, update, findById } = harness();
    findById.mockResolvedValue(
      row({ url: 'http://tools.platform.svc.cluster.local/mcp' }),
    );

    await controller.update('mcp-1', { enabled: false });
    await controller.update('mcp-1', {
      url: 'http://tools.platform.svc.cluster.local/mcp',
      name: 'Inside',
    });

    expect(update).toHaveBeenCalledTimes(2);
  });
});
