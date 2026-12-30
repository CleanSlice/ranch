import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Request } from 'express';
import { AgentChannelTool } from './agentChannel.tool';
import type { IAgentChannelGateway } from './domain/agentChannel.gateway';
import type {
  IAgentAnswers,
  IAgentChannel,
  IAgentChannelState,
} from './domain/agentChannel.types';
import type { AnswerRuleService } from './domain/answerRule.service';
import { ChannelRefusal } from './domain/channelCheck.service';
import type { ChannelConnectService } from './domain/channelConnect.service';
import type { ChannelStateService } from './domain/channelState.service';
import type { IAgentGateway } from '#/agent/agent/domain';
import { UserRoleTypes } from '#/user/user/domain';
import {
  MCP_TOOL_METADATA_KEY,
  toolAudienceOf,
  type ToolMetadata,
} from '#/mcp/decorators';
import { asPerson, asTrustedAgent } from '#/mcp/testing';
import {
  OPERATOR_REFUSAL,
  setCalledTool,
  setCallerAssistantGrant,
  setCallerOwnerOnlyAgent,
} from '#/mcp/tooling';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';

/**
 * Three things matter more than the happy path here: that a bot token never
 * reaches the model's context, in either direction (a token read back from
 * the workspace is a token in a transcript); that a mistyped agent id is
 * reported instead of being read as "no channels" or written as a new
 * agent; and that what is an operator's stays one's when the assistant, whose
 * own token carries Owner, answers somebody who is not (RANCH-126).
 */
const BOT_TOKEN = `123456789:${'A'.repeat(35)}`;

const CREATOR_ID = 'user-creator';
const AGENT = {
  id: 'agent-a',
  name: 'Docs Helper',
  status: 'running',
  lastDeployStartedAt: new Date('2026-12-29T10:00:00.000Z'),
  createdById: CREATOR_ID,
  // A runtime from before RANCH-128: it named nothing.
  runtimeCapabilities: [] as string[],
};

const channel = (overrides: Partial<IAgentChannel> = {}): IAgentChannel => ({
  type: 'telegram',
  config: { botToken: BOT_TOKEN, botName: 'docs_helper_bot', adminIds: '42' },
  ...overrides,
});

const ANSWERS: IAgentAnswers = {
  rule: 'let_in',
  alsoDecides: { shareLink: false, embed: false },
};

const STATE: IAgentChannelState = {
  channels: [
    { type: 'telegram', state: 'connected', botName: 'docs_helper_bot' },
  ],
  adminIds: '42',
  answers: ANSWERS,
};

/** The assistant's own token: it carries Owner, whoever it answers. */
const request = (roles: UserRoleTypes[] = [UserRoleTypes.Owner]): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles },
  }) as unknown as Request;

const operator = () => asTrustedAgent(request());
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));
const admin = () => asPerson(request(), UserRoleTypes.Admin, 'user-admin');
/** The User who created the agent, through the assistant. */
const creator = () => asPerson(request(), UserRoleTypes.User, CREATOR_ID);
/** A User who manages it only because the tool was ticked for them. */
const grantOnly = (tool: string) => {
  const req = asPerson(request(), UserRoleTypes.User, 'user-ticked');
  setCallerAssistantGrant(req, [tool]);
  setCalledTool(req, tool);
  return req;
};

interface Harness {
  tool: AgentChannelTool;
  channels: { getForAgent: jest.Mock };
  connect: { save: jest.Mock };
  state: { read: jest.Mock };
  answerRule: { read: jest.Mock; choose: jest.Mock };
  agents: { findById: jest.Mock };
}

function harness(): Harness {
  const channels = { getForAgent: jest.fn().mockResolvedValue([channel()]) };
  const connect = {
    save: jest
      .fn()
      .mockResolvedValue({ channels: [channel()], adminIdsLeftOut: false }),
  };
  const state = { read: jest.fn().mockResolvedValue(STATE) };
  const answerRule = {
    read: jest.fn().mockResolvedValue(ANSWERS),
    choose: jest
      .fn()
      .mockImplementation((_agent: unknown, chosen: string) =>
        Promise.resolve({ ...ANSWERS, chosen }),
      ),
  };
  const agents = { findById: jest.fn().mockResolvedValue(AGENT) };
  const tool = new AgentChannelTool(
    channels as unknown as IAgentChannelGateway,
    agents as unknown as IAgentGateway,
    permissionOver(agents),
    connect as unknown as ChannelConnectService,
    state as unknown as ChannelStateService,
    answerRule as unknown as AnswerRuleService,
  );
  return { tool, channels, connect, state, answerRule, agents };
}

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;

const input = () => [
  { type: 'telegram' as const, config: { botToken: BOT_TOKEN } },
];

/** The three tools, each called for the agent `agentId`. */
const CALLS: Record<
  string,
  (h: Harness, req: Request, agentId?: string) => Promise<unknown>
> = {
  get_agent_channels: (h, req, agentId = 'agent-a') =>
    h.tool.getAgentChannels({ agentId }, null, req),
  check_agent_channels: (h, req, agentId = 'agent-a') =>
    h.tool.checkAgentChannels({ agentId }, null, req),
  set_agent_channels: (h, req, agentId = 'agent-a') =>
    h.tool.setAgentChannels({ agentId, channels: input() }, null, req),
};
const TOOLS = Object.keys(CALLS);

const said = async (run: Promise<unknown>) =>
  textOf((await run) as { content: { text: string }[] });

const nothingReached = (h: Harness) => {
  expect(h.channels.getForAgent).not.toHaveBeenCalled();
  expect(h.connect.save).not.toHaveBeenCalled();
  expect(h.state.read).not.toHaveBeenCalled();
  expect(h.answerRule.read).not.toHaveBeenCalled();
  expect(h.answerRule.choose).not.toHaveBeenCalled();
};

describe('AgentChannelTool — who may use it', () => {
  it('hides the tools from an agent that is not a Ranch operator', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(plainAgent())).resolves.toBe(false);
  });

  it('lists them for an operator agent', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(operator())).resolves.toBe(true);
  });

  it.each(TOOLS)(
    '%s: refuses a call from a plain agent even by name',
    async (name) => {
      // Answered like an agent that does not exist (CLEAN-232): no 403 that
      // would confirm the agent is there.
      const h = harness();
      expect(await said(CALLS[name](h, plainAgent()))).toContain(
        'Agent agent-a not found',
      );
      nothingReached(h);
      expect(h.agents.findById).not.toHaveBeenCalled();
    },
  );

  it.each(TOOLS)(
    '%s: the assistant answering a User who neither made the agent nor was given the tool finds no agent',
    async (name) => {
      // The assistant's token carries Owner; the person it answers decides.
      const h = harness();
      const somebody = asPerson(request(), UserRoleTypes.User, 'user-other');

      expect(await said(CALLS[name](h, somebody))).toContain(
        'Agent agent-a not found',
      );
      nothingReached(h);
    },
  );

  it.each(TOOLS)(
    '%s: an Admin does not reach the Ranch admin agent’s channels, the Owner does',
    async (name) => {
      const h = harness();
      h.agents.findById.mockResolvedValue({
        ...AGENT,
        id: 'agent-ranch',
        name: 'Ranch',
        isAdmin: true,
        createdById: null,
      });

      expect(await said(CALLS[name](h, admin(), 'agent-ranch'))).toContain(
        'Agent agent-ranch not found',
      );
      nothingReached(h);

      const owner = asPerson(request(), UserRoleTypes.Owner, 'user-owner');
      expect(await said(CALLS[name](h, owner, 'agent-ranch'))).not.toContain(
        'not found',
      );
    },
  );

  it.each(TOOLS)(
    '%s: a person who manages the agent only through an ability ticked for them is refused, with nothing reached',
    async (name) => {
      const h = harness();
      const result = (await CALLS[name](h, grantOnly(name))) as {
        isError?: boolean;
        content: { text: string }[];
      };

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('is for an Owner or Admin');
      expect(textOf(result)).not.toContain('docs_helper_bot');
      nothingReached(h);
    },
  );

  it.each(TOOLS)('%s: the agent’s creator may call it', async (name) => {
    const h = harness();
    const text = await said(CALLS[name](h, creator()));

    expect(text).not.toContain('is for an Owner or Admin');
    expect(text).not.toContain('not found');
  });

  it.each(TOOLS)(
    '%s: names the next move when the agent does not exist, and reaches nothing',
    async (name) => {
      const h = harness();
      h.agents.findById.mockResolvedValue(null);
      const text = await said(CALLS[name](h, operator(), 'agent-x'));

      expect(text).toContain('Agent agent-x not found');
      expect(text).toContain('list_agents');
      nothingReached(h);
    },
  );
});

describe('AgentChannelTool — reading', () => {
  it('reports the channels without the bot token, and without a state it cannot know', async () => {
    const { tool, channels } = harness();
    const text = textOf(
      await tool.getAgentChannels({ agentId: 'agent-a' }, null, operator()),
    );
    expect(channels.getForAgent).toHaveBeenCalledWith('agent-a');
    expect(text).toContain('"telegram"');
    expect(text).toContain('docs_helper_bot');
    expect(text).toContain('Docs Helper');
    expect(text).not.toContain(BOT_TOKEN);
    // CLEAN-275: the field goes; the config only says a token is stored.
    expect(text).not.toContain('"botToken"');
    expect(text).toContain('"botTokenSet": true');
    // RANCH-126: what a connection is has a read of its own.
    expect(text).not.toMatch(/"connected"|statusReason|statusUpdatedAt/);
  });

  it('an operator reads the admin chat ids: the assistant for itself, and answering an Admin', async () => {
    for (const caller of [operator, admin]) {
      const { tool } = harness();
      const answer = JSON.parse(
        textOf(
          await tool.getAgentChannels({ agentId: 'agent-a' }, null, caller()),
        ),
      ) as { channels: { config: Record<string, unknown> }[] };

      expect(answer.channels[0].config.adminIds).toBe('42');
    }
  });

  it('the agent’s creator, a User, reads none, though the assistant’s own token carries Owner', async () => {
    const { tool } = harness();
    const text = textOf(
      await tool.getAgentChannels({ agentId: 'agent-a' }, null, creator()),
    );

    expect(text).toContain('docs_helper_bot');
    expect(text).not.toContain('adminIds');
    expect(text).not.toContain('"42"');
  });

  it('answers an empty list for an agent with nothing configured', async () => {
    const { tool, channels } = harness();
    channels.getForAgent.mockResolvedValue([]);
    const text = textOf(
      await tool.getAgentChannels({ agentId: 'agent-a' }, null, operator()),
    );
    expect(text).toContain('"channels": []');
  });
});

describe('AgentChannelTool — checking the connections', () => {
  it('answers the state read, for the agent it names and the party it is made for', async () => {
    const { tool, state } = harness();
    const answer = JSON.parse(
      textOf(
        await tool.checkAgentChannels({ agentId: 'agent-a' }, null, admin()),
      ),
    ) as Record<string, unknown>;

    expect(state.read).toHaveBeenCalledWith(AGENT, {
      accountKey: 'user-admin',
      isOperator: true,
    });
    expect(answer).toEqual({
      agentId: 'agent-a',
      agentName: 'Docs Helper',
      ...STATE,
    });
  });

  it('asks as a caller who is not an operator when the assistant answers the agent’s creator', async () => {
    const { tool, state } = harness();
    await tool.checkAgentChannels({ agentId: 'agent-a' }, null, creator());

    expect(state.read).toHaveBeenCalledWith(AGENT, {
      accountKey: CREATOR_ID,
      isOperator: false,
    });
  });

  it('counts the assistant acting for itself by the calling agent', async () => {
    const { tool, state } = harness();
    await tool.checkAgentChannels({ agentId: 'agent-a' }, null, operator());

    expect(state.read).toHaveBeenCalledWith(AGENT, {
      accountKey: 'agent:agent-ops',
      isOperator: true,
    });
  });
});

describe('AgentChannelTool — replacing the set', () => {
  it('hands the full list to the connect service and acknowledges without the token', async () => {
    const { tool, connect } = harness();
    const text = textOf(
      await tool.setAgentChannels(
        { agentId: 'agent-a', channels: input() },
        null,
        admin(),
      ),
    );
    expect(connect.save).toHaveBeenCalledWith('agent-a', input(), {
      accountKey: 'user-admin',
      isOperator: true,
    });
    expect(text).toContain('Channels of «Docs Helper» replaced');
    expect(text).toContain('restart_agent with id=agent-a');
    // Connecting a bot changes nothing about who it answers; the answer
    // says who that is (FR-023).
    expect((JSON.parse(text) as { answers: unknown }).answers).toEqual({
      rule: 'let_in',
    });
    expect(text).not.toContain(BOT_TOKEN);
    expect(text).not.toContain('"botToken"');
    expect(text).toContain('"botTokenSet": true');
    // An operator is told nothing about who decides: they do.
    expect(text).not.toContain('whoIsLetIn');
    expect(text).not.toContain('leftOut');
  });

  it('passes an empty list through so every channel is disconnected', async () => {
    const { tool, connect } = harness();
    connect.save.mockResolvedValue({ channels: [], adminIdsLeftOut: false });
    const text = textOf(
      await tool.setAgentChannels(
        { agentId: 'agent-a', channels: [] },
        null,
        operator(),
      ),
    );
    expect(connect.save).toHaveBeenCalledWith('agent-a', [], {
      accountKey: 'agent:agent-ops',
      isOperator: true,
    });
    expect(text).toContain(
      'Every channel of «Docs Helper» is now disconnected',
    );
    expect(text).toContain('restart_agent with id=agent-a');
  });

  it.each([
    ['CHANNEL_TOKEN_SHAPE'],
    ['CHANNEL_TOKEN_REFUSED'],
    ['CHANNEL_BOT_IN_USE'],
    ['CHANNEL_CHECK_UNREACHABLE'],
  ] as const)(
    'a refused token answers the code %s and its sentence, and says nothing was replaced',
    async (code) => {
      const { tool, connect } = harness();
      connect.save.mockRejectedValue(
        new ChannelRefusal(code, 'Telegram does not accept this bot token.'),
      );
      const answer = JSON.parse(
        textOf(
          await tool.setAgentChannels(
            { agentId: 'agent-a', channels: input() },
            null,
            operator(),
          ),
        ),
      ) as Record<string, unknown>;

      expect(answer).toEqual({
        error: 'Telegram does not accept this bot token.',
        code,
      });
    },
  );

  it('a full cap answers RATE_LIMITED with the wait', async () => {
    const { tool, connect } = harness();
    connect.save.mockRejectedValue(
      new ChannelRefusal('RATE_LIMITED', 'Too many checks.', 40),
    );
    const answer = JSON.parse(
      textOf(
        await tool.setAgentChannels(
          { agentId: 'agent-a', channels: input() },
          null,
          operator(),
        ),
      ),
    ) as Record<string, unknown>;

    expect(answer).toEqual({
      error: 'Too many checks.',
      code: 'RATE_LIMITED',
      retryAfterSec: 40,
    });
  });

  it('lets a storage failure escape, so the MCP layer reports it as an error', async () => {
    const { tool, connect } = harness();
    connect.save.mockRejectedValue(new Error('s3 is down'));
    await expect(
      tool.setAgentChannels(
        { agentId: 'agent-a', channels: input() },
        null,
        operator(),
      ),
    ).rejects.toThrow('s3 is down');
  });

  it('reads who the bot answers before it saves: a read that fails saves nothing', async () => {
    const { tool, connect, answerRule } = harness();
    answerRule.read.mockRejectedValue(new Error('s3 is down'));
    await expect(
      tool.setAgentChannels(
        { agentId: 'agent-a', channels: input() },
        null,
        operator(),
      ),
    ).rejects.toThrow('s3 is down');
    expect(connect.save).not.toHaveBeenCalled();
  });

  describe('for the agent’s creator, who is not an operator', () => {
    const withAdminIds = () => [
      {
        type: 'telegram' as const,
        config: { botToken: BOT_TOKEN, adminIds: '666' },
      },
    ];

    it('saves as a caller who is not an operator, whatever the assistant’s token carries', async () => {
      const { tool, connect } = harness();
      await tool.setAgentChannels(
        { agentId: 'agent-a', channels: withAdminIds() },
        null,
        creator(),
      );

      expect(connect.save).toHaveBeenCalledWith('agent-a', withAdminIds(), {
        accountKey: CREATOR_ID,
        isOperator: false,
      });
    });

    it('names the admin chat ids it left out, shows none, and says who lets people in', async () => {
      const { tool, connect } = harness();
      connect.save.mockResolvedValue({
        channels: [channel()],
        adminIdsLeftOut: true,
      });
      const answer = JSON.parse(
        textOf(
          await tool.setAgentChannels(
            { agentId: 'agent-a', channels: withAdminIds() },
            null,
            creator(),
          ),
        ),
      ) as {
        leftOut: string;
        whoIsLetIn: string;
        note: string;
        channels: { config: Record<string, unknown> }[];
      };

      expect(answer.leftOut).toContain('adminIds');
      expect(answer.whoIsLetIn).toBe(
        'Who is let in to this bot is decided by an Owner or Admin.',
      );
      expect(answer.note).toContain('restart_agent with id=agent-a');
      expect(answer.channels[0].config).toEqual({
        botTokenSet: true,
        botName: 'docs_helper_bot',
      });
      // The operator's stored ids are not read back through the answer.
      expect(JSON.stringify(answer.channels)).not.toContain('42');
    });

    it('says who lets people in after a save that named no admin chat ids too, and nothing about leaving out', async () => {
      const { tool } = harness();
      const text = textOf(
        await tool.setAgentChannels(
          { agentId: 'agent-a', channels: input() },
          null,
          creator(),
        ),
      );

      expect(text).toContain('whoIsLetIn');
      expect(text).not.toContain('leftOut');
    });

    // RANCH-126, pull request 4: on such a runtime a person Ranch signed in
    // lets their own chat in, so "an Owner or Admin decides" is no longer
    // the whole answer.
    describe('where the agent’s runtime named messenger_access', () => {
      const onSuchARuntime = () => {
        const h = harness();
        h.agents.findById.mockResolvedValue({
          ...AGENT,
          runtimeCapabilities: ['messenger_access'],
        });
        return h;
      };
      const save = async (h: Harness, req: Request) =>
        JSON.parse(
          textOf(
            await h.tool.setAgentChannels(
              { agentId: 'agent-a', channels: input() },
              null,
              req,
            ),
          ),
        ) as { whoIsLetIn?: string; note: string };

      it('says that a person who uses the agent in Ranch confirms their own chat with its code', async () => {
        const answer = await save(onSuchARuntime(), creator());

        expect(answer.whoIsLetIn).toBe(
          'A person who uses this agent in Ranch confirms their own chat: ' +
            'the bot gives them a code, and they send it to the agent in its ' +
            'chat in Ranch; anybody else is let in by an Owner or Admin.',
        );
        // Such a runtime is told the channels were saved and reads them at
        // once: the note no longer says it keeps the old ones.
        expect(answer.note).toBe(
          'A running agent has taken a new token or a removed bot already. ' +
            'Admin chat ids take a restart, and check_agent_channels reads ' +
            '`waiting` until one — restart_agent with id=agent-a when the ' +
            'person is ready.',
        );
      });

      it('still tells an operator nothing about who decides', async () => {
        const h = onSuchARuntime();

        expect(await save(h, admin())).not.toHaveProperty('whoIsLetIn');
        expect(await save(h, operator())).not.toHaveProperty('whoIsLetIn');
      });

      it('a name Ranch does not know changes nothing', async () => {
        const h = harness();
        h.agents.findById.mockResolvedValue({
          ...AGENT,
          runtimeCapabilities: ['something_newer'],
        });

        expect((await save(h, creator())).whoIsLetIn).toBe(
          'Who is let in to this bot is decided by an Owner or Admin.',
        );
      });
    });
  });
});

describe('AgentChannelTool — who the bot answers', () => {
  type RuleArgs = {
    agentId: string;
    rule: 'everyone' | 'let_in';
    confirm: boolean;
  };
  const setRule = (h: Harness, req: Request, args: Partial<RuleArgs> = {}) =>
    h.tool.setAgentAnswerRule(
      { agentId: 'agent-a', rule: 'everyone', confirm: true, ...args },
      null,
      req,
    );
  const owner = () => asPerson(request(), UserRoleTypes.Owner, 'user-owner');

  it('is an operator’s, narrower than its class, a write that asks for a yes', () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- read for its metadata, never called
    const method = AgentChannelTool.prototype.setAgentAnswerRule;
    const metadata = Reflect.getMetadata(
      MCP_TOOL_METADATA_KEY,
      method,
    ) as ToolMetadata;

    expect(metadata.name).toBe('set_agent_answer_rule');
    expect(toolAudienceOf(AgentChannelTool, method)).toBe('admin');
    expect(metadata.effect).toBe('write');
    expect(metadata.destructive).toBe(true);
  });

  it.each([
    ['the assistant for itself', operator],
    ['the assistant answering an Admin', admin],
    ['the assistant answering the Owner', owner],
  ])(
    'records the choice through the rule service: %s',
    async (_who, caller) => {
      const h = harness();
      const answer = JSON.parse(await said(setRule(h, caller()))) as {
        answers: IAgentAnswers;
        note: string;
      };

      expect(h.answerRule.choose.mock.calls).toEqual([[AGENT, 'everyone']]);
      expect(answer.answers).toEqual({ ...ANSWERS, chosen: 'everyone' });
      // Nothing changes until the agent starts again.
      expect(answer.note).toContain('restart_agent with id=agent-a');
    },
  );

  it.each([['everyone'], ['let_in']] as const)(
    'without a yes, %s is not recorded, and the answer names the agent and asks for one',
    async (rule) => {
      const h = harness();
      const result = (await setRule(h, admin(), { rule, confirm: false })) as {
        isError?: boolean;
        content: { text: string }[];
      };

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('«Docs Helper»');
      expect(textOf(result)).toContain('confirm: true');
      expect(h.answerRule.choose).not.toHaveBeenCalled();
    },
  );

  it.each([['everyone'], ['let_in']] as const)(
    'the question for %s names the share link and the embed only when the agent has them',
    async (rule) => {
      const asked = async (alsoDecides: IAgentAnswers['alsoDecides']) => {
        const h = harness();
        h.answerRule.read.mockResolvedValue({ ...ANSWERS, alsoDecides });
        return said(setRule(h, admin(), { rule, confirm: false }));
      };

      const neither = await asked({ shareLink: false, embed: false });
      expect(neither).not.toMatch(/share link|embed/);

      const link = await asked({ shareLink: true, embed: false });
      expect(link).toContain('share link');
      expect(link).not.toContain('embed');

      const embed = await asked({ shareLink: false, embed: true });
      expect(embed).toContain('embed');
      expect(embed).not.toContain('share link');

      const both = await asked({ shareLink: true, embed: true });
      expect(both).toContain('its embed');
      expect(both).toContain('its share link');
    },
  );

  // A share link's visitor is never asked for a code (RANCH-148): the rule
  // decides only whether they are guests. An embed's is put to the rule.
  it('the question never says a share link’s visitors get a code: let_in still answers them as guests, everyone as anybody else', async () => {
    const asked = async (rule: RuleArgs['rule']) => {
      const h = harness();
      h.answerRule.read.mockResolvedValue({
        ...ANSWERS,
        alsoDecides: { shareLink: true, embed: true },
      });
      return said(setRule(h, admin(), { rule, confirm: false }));
    };
    const aboutTheLink = (question: string) =>
      question.split(';').find((clause) => clause.includes('share link'));

    const letIn = await asked('let_in');
    expect(aboutTheLink(letIn)).toContain(
      'visitors of its share link are still answered, as guests with fewer tools',
    );
    expect(aboutTheLink(letIn)).not.toContain('code');
    expect(letIn).toContain(
      'visitors of its embed will be asked for a code as well',
    );

    const everyone = await asked('everyone');
    expect(aboutTheLink(everyone)).toContain(
      'will be answered as everyone else is',
    );
    expect(everyone).toContain('its embed will answer everyone too');
  });

  it.each([
    ['the agent’s creator, a User', creator],
    [
      'a User the channel tools were ticked for',
      () => grantOnly('set_agent_answer_rule'),
    ],
    ['an agent that is not a Ranch operator', plainAgent],
  ])(
    'refuses %s, though the assistant’s own token carries Owner, and reaches nothing',
    async (_who, caller) => {
      const h = harness();

      await expect(setRule(h, caller())).rejects.toThrow(OPERATOR_REFUSAL);
      nothingReached(h);
      expect(h.agents.findById).not.toHaveBeenCalled();
    },
  );

  it('an Admin is told the Ranch admin agent’s rule is the Owner’s, and the Owner reaches it', async () => {
    const h = harness();
    h.agents.findById.mockResolvedValue({
      ...AGENT,
      id: 'agent-ranch',
      name: 'Ranch',
      isAdmin: true,
      createdById: null,
    });
    const req = admin();
    // What the MCP handler notes on a call of an `admin` tool for a person
    // who has the assistant: list_agents shows it to them (CLEAN-263).
    setCallerOwnerOnlyAgent(req, { id: 'agent-ranch', name: 'Ranch' }, false);

    expect(
      JSON.parse(await said(setRule(h, req, { agentId: 'agent-ranch' }))),
    ).toEqual({
      error:
        'Ranch is the Ranch assistant. Only the Owner can restart, stop or change it.',
      reason: 'owner_only',
    });
    nothingReached(h);

    await setRule(h, owner(), { agentId: 'agent-ranch' });
    expect(h.answerRule.choose).toHaveBeenCalledTimes(1);
  });

  it('names the next move when the agent does not exist, and records nothing', async () => {
    const h = harness();
    h.agents.findById.mockResolvedValue(null);
    const text = await said(setRule(h, operator(), { agentId: 'agent-x' }));

    expect(text).toContain('Agent agent-x not found');
    expect(text).toContain('list_agents');
    nothingReached(h);
  });
});

describe('AgentChannelTool — what the tools say about themselves', () => {
  it('describe what is true now: no state the runtime reported, no name to type', () => {
    const source = readFileSync(
      join(__dirname, 'agentChannel.tool.ts'),
      'utf8',
    );

    expect(source).not.toMatch(/runtime last reported|statusReason/);
    expect(source).not.toMatch(/botName:\s*z\./);
  });
});
