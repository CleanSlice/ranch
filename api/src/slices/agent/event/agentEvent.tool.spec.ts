import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { Request } from 'express';
import { IAgentGateway } from '#/agent/agent/domain';
import { UserRoleTypes } from '#/user/user/domain';
import { AgentEventTool } from './agentEvent.tool';
import type {
  AgentEventService,
  NotificationDestinationService,
} from './domain';
import { asPerson, asTrustedAgent } from '#/mcp/testing';
import { audienceAllows } from '#/mcp/tooling';
import { toolAudienceOf } from '#/mcp/decorators';
import {
  ADMIN,
  ADMIN2,
  OWNER,
  accessHarness,
  openAccess,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import type { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';

/**
 * These tools are the Events page and the Notifications settings from the
 * chat. What matters more than any happy path: a plain agent can neither see
 * nor call them, nothing they return carries the destination's address, and
 * removing the destination touches nothing until the person said yes.
 */
const ADDRESS = 'https://hooks.slack.com/services/T000/B000/SECRETSECRET';

const request = (roles: UserRoleTypes[]): Request =>
  ({ user: { sub: 'agent:rancher', email: '', roles } }) as unknown as Request;
const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));

type Result = { content: { text: string }[] };
const textOf = (r: unknown) =>
  (r as Result).content.map((c) => c.text).join('\n');
const jsonOf = (r: unknown) => JSON.parse(textOf(r));

const at = new Date('2026-10-06T21:14:03.000Z');

const event = (over: Record<string, unknown> = {}) => ({
  id: 'evt-1',
  agentId: 'a1',
  agentRef: 'a1',
  agentName: 'Support Bot',
  status: 'failed',
  reason: 'OOMKilled',
  witness: 'external',
  apiKeyId: 'key-1',
  senderName: 'cluster-watcher',
  tool: 'kubernetes-event-exporter',
  ranchStatus: 'running',
  outcome: 'opened',
  incidentId: 'inc-1',
  occurredAt: at,
  receivedAt: at,
  // what a careless service might add
  webhookUrl: ADDRESS,
  ...over,
});

const incident = () => ({
  id: 'inc-1',
  number: 12,
  agentId: 'a1',
  agentName: 'Support Bot',
  open: true,
  status: 'failed',
  reason: 'OOMKilled',
  ranchWitnessed: false,
  openedAt: at,
  lastFailureAt: at,
  upSince: null,
  closedAt: null,
  resolution: null,
  witnesses: ['cluster-watcher'],
  eventCount: 2,
  notifications: [
    {
      kind: 'opened',
      status: 'failed',
      attempts: 7,
      sentAt: null,
      lastError: 'Slack answered 503',
    },
  ],
  webhookUrl: ADDRESS,
});

const view = (configured = true) => ({
  configured,
  kind: configured ? 'webhook' : null,
  channelId: null as string | null,
  environment: null as string | null,
  apiReplicas: 1,
  updatedBy: configured ? 'user-1' : null,
  updatedAt: configured ? at : null,
  consoleLinks: true,
  lastDelivery: configured ? { at, ok: true, error: null } : null,
  webhookUrl: configured ? ADDRESS : undefined,
});

function harness(configured = true, access: AgentAccessService = openAccess()) {
  const service = {
    listEvents: jest.fn(async () => ({ items: [event()], nextCursor: null })),
    listIncidents: jest.fn(async () => ({
      items: [incident()],
      nextCursor: 'more',
    })),
  };
  const destinations = {
    view: jest.fn(async () => view(configured)),
    save: jest.fn(async () => view(true)),
    remove: jest.fn(async () => undefined),
    sendTest: jest.fn(async () => ({ delivered: true, error: null })),
  };
  const agents = {
    findById: jest.fn(async (id: string) =>
      id === 'a1' ? { id, name: 'Support Bot' } : null,
    ),
  };
  const tool = new AgentEventTool(
    service as unknown as AgentEventService,
    destinations as unknown as NotificationDestinationService,
    agents as unknown as IAgentGateway,
    access,
  );
  return { tool, service, destinations, agents };
}

describe('AgentEventTool — who may use it', () => {
  it('hides the tools from an agent that is not a Ranch operator', async () => {
    expect(await harness().tool.isListedForRequest(plainAgent())).toBe(false);
  });

  it('lists them for an operator agent', async () => {
    expect(await harness().tool.isListedForRequest(operator())).toBe(true);
  });

  it('refuses a plain agent that calls one by name, and touches nothing', async () => {
    const { tool, service, destinations } = harness();
    const calls = [
      () => tool.listAgentEvents({}, null, plainAgent()),
      () => tool.listAgentIncidents({}, null, plainAgent()),
      () => tool.getNotificationDestination({}, null, plainAgent()),
      () =>
        tool.setNotificationDestination(
          { kind: 'webhook', webhookUrl: ADDRESS },
          null,
          plainAgent(),
        ),
      () => tool.sendTestNotification({}, null, plainAgent()),
      () =>
        tool.removeNotificationDestination(
          { confirm: true },
          null,
          plainAgent(),
        ),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(service.listEvents).not.toHaveBeenCalled();
    expect(destinations.save).not.toHaveBeenCalled();
    expect(destinations.remove).not.toHaveBeenCalled();
    expect(destinations.sendTest).not.toHaveBeenCalled();
  });

  it('keeps the destination for the owner, as the console does: an admin is refused', async () => {
    // The controller guards these three routes with @Roles(Owner). A caller
    // one step below must not get through the chat what the console refuses:
    // here an Admin talking to the Ranch admin agent, whose own token
    // carries Owner (CLEAN-232).
    const { tool, destinations } = harness();
    const admin = () =>
      asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.Admin);

    await expect(
      tool.setNotificationDestination(
        { kind: 'webhook', webhookUrl: ADDRESS },
        null,
        admin(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      tool.sendTestNotification({}, null, admin()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      tool.removeNotificationDestination({ confirm: true }, null, admin()),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(destinations.save).not.toHaveBeenCalled();
    expect(destinations.sendTest).not.toHaveBeenCalled();
    expect(destinations.remove).not.toHaveBeenCalled();

    // The three are hidden from an Admin as well as refused: their audience
    // is `owner`, on the method, and the catalogue asks that first.
    for (const method of [
      'setNotificationDestination',
      'sendTestNotification',
      'removeNotificationDestination',
    ] as const) {
      const audience = toolAudienceOf(AgentEventTool, tool[method]);
      expect(audience).toBe('owner');
      expect(audienceAllows(audience, admin())).toBe(false);
      expect(
        audienceAllows(
          audience,
          asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.Owner),
        ),
      ).toBe(true);
    }
  });

  it('lets an Admin read what the console lets an Admin read', async () => {
    // `agent-events`, `agent-incidents` and reading the destination are
    // @Roles(Admin) in the controller.
    const { tool, service, destinations } = harness();
    const admin = () =>
      asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.Admin);

    expect(await tool.isListedForRequest(admin())).toBe(true);
    await expect(
      tool.listAgentEvents({}, null, admin()),
    ).resolves.toBeDefined();
    await expect(
      tool.getNotificationDestination({}, null, admin()),
    ).resolves.toBeDefined();
    expect(service.listEvents).toHaveBeenCalledTimes(1);
    expect(destinations.view).toHaveBeenCalledTimes(1);
  });

  it('gives a User the agent is answering nothing, whatever the agent’s token', async () => {
    const { tool, service } = harness();
    const user = () =>
      asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.User);

    expect(await tool.isListedForRequest(user())).toBe(false);
    await expect(tool.listAgentEvents({}, null, user())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.listEvents).not.toHaveBeenCalled();
  });
});

describe('AgentEventTool — reading', () => {
  it('lists events with who witnessed them and what they did', async () => {
    const { tool, service } = harness();

    const result = await tool.listAgentEvents(
      { agentId: 'a1', since: '2026-10-06T00:00:00Z', limit: 10 },
      null,
      operator(),
    );

    expect(service.listEvents).toHaveBeenCalledWith({
      agentId: 'a1',
      since: new Date('2026-10-06T00:00:00Z'),
      limit: 10,
    });
    expect(jsonOf(result)).toEqual({
      events: [
        {
          id: 'evt-1',
          agentId: 'a1',
          agentRef: 'a1',
          agentName: 'Support Bot',
          status: 'failed',
          reason: 'OOMKilled',
          witness: 'external',
          senderName: 'cluster-watcher',
          tool: 'kubernetes-event-exporter',
          ranchStatus: 'running',
          outcome: 'opened',
          incidentId: 'inc-1',
          occurredAt: at.toISOString(),
          receivedAt: at.toISOString(),
        },
      ],
      more: false,
    });
  });

  it('lists incidents with their state and whether the team was told', async () => {
    const { tool, service } = harness();

    const result = jsonOf(
      await tool.listAgentIncidents({ state: 'open' }, null, operator()),
    );

    expect(service.listIncidents).toHaveBeenCalledWith({
      agentId: undefined,
      state: 'open',
      since: undefined,
      limit: 50,
    });
    expect(result.more).toBe(true);
    expect(result.incidents[0]).toMatchObject({
      state: 'open',
      witnesses: ['cluster-watcher'],
      eventCount: 2,
      notifications: [
        {
          kind: 'opened',
          status: 'failed',
          attempts: 7,
          lastError: 'Slack answered 503',
        },
      ],
    });
  });

  it('says where to look when the agent id is not one it knows', async () => {
    const { tool, service } = harness();

    const text = textOf(
      await tool.listAgentEvents({ agentId: 'nope' }, null, operator()),
    );

    expect(text).toContain('not found');
    expect(text).toContain('list_agents');
    expect(service.listEvents).not.toHaveBeenCalled();
  });

  it('refuses a date it cannot read instead of ignoring it', async () => {
    const { tool, service } = harness();

    const text = textOf(
      await tool.listAgentIncidents({ since: 'last night' }, null, operator()),
    );

    expect(text).toContain('ISO 8601');
    expect(service.listIncidents).not.toHaveBeenCalled();
  });

  it('shows the destination without its address', async () => {
    const { tool } = harness();

    const result = jsonOf(
      await tool.getNotificationDestination({}, null, operator()),
    );

    expect(result.destination).toEqual({
      configured: true,
      kind: 'webhook',
      channelId: null,
      environment: null,
      apiReplicas: 1,
      updatedBy: 'user-1',
      updatedAt: at.toISOString(),
      consoleLinks: true,
      lastDelivery: { at: at.toISOString(), ok: true, error: null },
    });
  });
});

describe('AgentEventTool — the destination', () => {
  it('saves the address as the calling agent and does not repeat it', async () => {
    const { tool, destinations } = harness();

    const text = textOf(
      await tool.setNotificationDestination(
        { kind: 'webhook', webhookUrl: ADDRESS },
        null,
        operator(),
      ),
    );

    expect(destinations.save).toHaveBeenCalledWith(
      { kind: 'webhook', webhookUrl: ADDRESS },
      'agent:rancher',
    );
    expect(text).not.toContain('SECRETSECRET');
    expect(text).toContain('send_test_notification');
  });

  it('passes on why an address was refused', async () => {
    const { tool, destinations } = harness();
    destinations.save.mockRejectedValueOnce(
      new BadRequestException(
        'The address must be a Slack incoming webhook: https://hooks.slack.com/services/…',
      ),
    );

    const text = textOf(
      await tool.setNotificationDestination(
        { kind: 'webhook', webhookUrl: 'https://example.com/x' },
        null,
        operator(),
      ),
    );

    expect(text).toContain('must be a Slack incoming webhook');
  });

  it('sends a test and reports the outcome', async () => {
    const { tool } = harness();

    expect(
      jsonOf(await tool.sendTestNotification({}, null, operator())),
    ).toEqual({
      delivered: true,
      error: null,
    });
  });

  it('names the next step when there is nowhere to send a test', async () => {
    const { tool, destinations } = harness();
    destinations.sendTest.mockRejectedValueOnce(
      new ConflictException('No notification destination is set'),
    );

    const text = textOf(await tool.sendTestNotification({}, null, operator()));

    expect(text).toContain('No notification destination is set');
    expect(text).toContain('set_notification_destination');
  });

  it('refuses to remove without confirm, says what would happen, and touches nothing', async () => {
    const { tool, destinations } = harness();

    const text = textOf(
      await tool.removeNotificationDestination({}, null, operator()),
    );

    expect(text).toContain('stop sending agent failure notifications');
    // CLEAN-275: the sentence names the kind, never a piece of the secret.
    expect(text).toContain('the webhook');
    expect(text).not.toContain('CRET');
    expect(destinations.remove).not.toHaveBeenCalled();
  });

  it('removes once confirmed', async () => {
    const { tool, destinations } = harness();

    const result = jsonOf(
      await tool.removeNotificationDestination(
        { confirm: true },
        null,
        operator(),
      ),
    );

    expect(destinations.remove).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ removed: true });
  });

  it('reports that nothing is set before asking for a confirmation', async () => {
    const { tool, destinations } = harness(false);

    const text = textOf(
      await tool.removeNotificationDestination({}, null, operator()),
    );

    expect(text).toContain('nothing to remove');
    expect(destinations.remove).not.toHaveBeenCalled();
  });
});

describe('AgentEventTool — no result carries the address', () => {
  it('whatever the services hand back', async () => {
    const { tool } = harness();
    const results = [
      await tool.listAgentEvents({}, null, operator()),
      await tool.listAgentIncidents({}, null, operator()),
      await tool.getNotificationDestination({}, null, operator()),
      await tool.setNotificationDestination(
        { kind: 'webhook', webhookUrl: ADDRESS },
        null,
        operator(),
      ),
      await tool.sendTestNotification({}, null, operator()),
      await tool.removeNotificationDestination({}, null, operator()),
      await tool.removeNotificationDestination(
        { confirm: true },
        null,
        operator(),
      ),
    ];

    for (const result of results) {
      expect(textOf(result)).not.toContain('SECRETSECRET');
      expect(textOf(result)).not.toContain('webhookUrl');
      // Not even the last four characters (the old hint).
      expect(textOf(result)).not.toContain('CRET');
      expect(textOf(result)).not.toContain('hint');
    }
  });
});

// ── The bot kind (CLEAN-165) ─────────────────────────────────────────────

describe('AgentEventTool — the bot destination', () => {
  it('saves a bot token and channel as the calling agent and never repeats the token', async () => {
    const { tool, destinations } = harness();

    const text = textOf(
      await tool.setNotificationDestination(
        {
          kind: 'bot',
          botToken: 'xoxb-1234-SECRETSECRET',
          channelId: 'C0123456789',
        },
        null,
        operator(),
      ),
    );

    expect(destinations.save).toHaveBeenCalledWith(
      {
        kind: 'bot',
        botToken: 'xoxb-1234-SECRETSECRET',
        channelId: 'C0123456789',
      },
      'agent:rancher',
    );
    expect(text).not.toContain('SECRETSECRET');
    expect(text).not.toContain('xoxb');
    expect(text).toContain('send_test_notification');
  });

  it('shows the kind and the channel of a bot destination, and the incident number', async () => {
    const { tool, destinations, service } = harness();
    destinations.view.mockResolvedValueOnce({
      ...view(),
      kind: 'bot',
      channelId: 'C0123456789',
    });

    const destination = jsonOf(
      await tool.getNotificationDestination({}, null, operator()),
    ).destination as { kind: string; channelId: string };
    expect(destination).toMatchObject({
      kind: 'bot',
      channelId: 'C0123456789',
    });

    const incidents = jsonOf(
      await tool.listAgentIncidents({}, null, operator()),
    ).incidents as { number: number }[];
    expect(service.listIncidents).toHaveBeenCalled();
    expect(incidents[0].number).toBe(12);
  });
});

/**
 * RANCH-79. An incident and an event keep their agent's name and lose its
 * id when the agent is deleted. With no scope both lists show them, and no
 * scope is what an account is left with once the agent it had denied took
 * the denial with it. An account that has lists on record asks for the
 * agents that exist, which a record without an agent is never among.
 */
describe('AgentEventTool — an agent that was closed to an account and has been deleted', () => {
  const answering = (who: { id: string; role: UserRoleTypes }) =>
    asPerson(request([UserRoleTypes.Owner]), who.role, who.id);
  const world = () => {
    const { service: access, gateway: lists } = accessHarness(['a1', 'gone']);
    lists.seed(ADMIN.id, false, [{ agentId: 'gone', list: 'denied' }]);
    // The cascade: the denial goes with the agent, the account's row stays.
    lists.deleteAgent('gone');
    return harness(true, access);
  };
  const scopes = (service: ReturnType<typeof harness>['service']) => ({
    incidents: (
      service.listIncidents.mock.calls as unknown as [
        { agentScope?: unknown },
      ][]
    )[0][0].agentScope,
    events: (
      service.listEvents.mock.calls as unknown as [{ agentScope?: unknown }][]
    )[0][0].agentScope,
  });

  it('both lists are asked for the agents that exist, and the answer does not call that a limit', async () => {
    const { tool, service } = world();
    const incidents = jsonOf(
      await tool.listAgentIncidents({}, null, answering(ADMIN)),
    );
    const events = jsonOf(
      await tool.listAgentEvents({}, null, answering(ADMIN)),
    );

    expect(scopes(service)).toEqual({
      incidents: { in: ['a1'] },
      events: { in: ['a1'] },
    });
    // The account's lists hide no agent that exists.
    expect(incidents).not.toHaveProperty('scope');
    expect(events).not.toHaveProperty('scope');
  });

  it.each([
    ['the Owner', OWNER],
    ['an Admin nobody ever edited', ADMIN2],
  ])(
    '%s is asked with no scope: a deleted agent’s incident is theirs to see',
    async (_label, who) => {
      const { tool, service } = world();
      await tool.listAgentIncidents({}, null, answering(who));
      await tool.listAgentEvents({}, null, answering(who));
      expect(scopes(service)).toEqual({
        incidents: undefined,
        events: undefined,
      });
    },
  );
});
