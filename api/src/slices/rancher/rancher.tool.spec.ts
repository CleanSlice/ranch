import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';
import { TemplateVisibilityService } from '#/agent/template/domain/templateVisibility.service';
import { MCP_TOOL_METADATA_KEY, toolAudienceOf } from '#/mcp/decorators';
import type { ToolMetadata } from '#/mcp/decorators';
import { asGuest, asPerson, asTrustedAgent } from '#/mcp/testing';
import { parseToolArguments } from '#/mcp/tool-arguments';
import { audienceAllows, setCallerManagesAgents } from '#/mcp/tooling';
import { UserRoleTypes } from '#/user/user/domain';
import type { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import {
  accessHarness,
  openAccess,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import type { IAgentPinGateway } from '#/agent/pin/domain/agentPin.gateway';
import { RancherTool } from './rancher.tool';

jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    loadFromDefault() {}
    loadFromCluster() {}
    makeApiClient() {
      return {};
    }
  },
  CoreV1Api: class {},
  CustomObjectsApi: class {},
  Log: class {},
  Watch: class {},
}));

/**
 * The agent tools of `RancherTool` after CLEAN-232: `create_agent` records
 * who created the agent, `restart_agent` and `update_agent` ask who may
 * manage the agent they name, and making an agent the Ranch admin agent is
 * the Owner's decision.
 */

/** What an operator set up on an agent, and a reader does not get. */
const OPERATOR_SIDE = {
  config: { systemPrompt: 'operator notes' },
  llmCredentialId: 'llm-1',
  workflowId: 'wf-1',
  knowledgeIds: ['kb-1'],
  debugEnabled: true,
};

const AGENTS = [
  {
    id: 'agent-1',
    name: 'Support',
    isAdmin: false,
    createdById: null,
    ...OPERATOR_SIDE,
  },
  {
    id: 'agent-ranch',
    name: 'Ranch',
    isAdmin: true,
    createdById: null,
    ...OPERATOR_SIDE,
  },
  {
    id: 'agent-mine',
    name: 'Mine',
    isAdmin: false,
    createdById: 'user-u',
    ...OPERATOR_SIDE,
  },
];

/** The Ranch admin agent's own token: Owner, whoever it is talking to. */
const ranch = (): Request =>
  ({
    user: { sub: 'agent:agent-ranch', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

const forItself = () => asTrustedAgent(ranch());
const forOwner = () => asPerson(ranch(), UserRoleTypes.Owner, 'user-o');
const forAdmin = () => asPerson(ranch(), UserRoleTypes.Admin, 'user-a');
/** A User who created `agent-mine`; the handler notes that they manage one. */
const forCreator = () => {
  const req = asPerson(ranch(), UserRoleTypes.User, 'user-u');
  setCallerManagesAgents(req, true);
  return req;
};
const forOtherUser = () => asPerson(ranch(), UserRoleTypes.User, 'user-x');

function harness(access: AgentAccessService = openAccess()) {
  const agents = {
    findAll: jest.fn(() => Promise.resolve(AGENTS)),
    findById: jest.fn((id: string) =>
      Promise.resolve(AGENTS.find((a) => a.id === id) ?? null),
    ),
    update: jest.fn((id: string, data: object) =>
      Promise.resolve({ ...AGENTS.find((a) => a.id === id), ...data }),
    ),
    setAdmin: jest.fn((id: string, enabled: boolean) =>
      Promise.resolve({ id, isAdmin: enabled }),
    ),
  };
  const agentDeploy = {
    createAgent: jest.fn(
      (
        data: { name: string; createdById?: string | null },
        _opts?: { asAssistant?: boolean },
      ) => Promise.resolve({ id: 'agent-new', ...data }),
    ),
    restartAgent: jest.fn(() => Promise.resolve()),
  };
  // The one way an agent becomes the assistant (RANCH-79); its own rules are
  // held in mcp/assistantBuiltFrom.spec.ts, over real stores.
  const change = (id: string, isAdmin: boolean) =>
    Promise.resolve({ agent: { id, isAdmin }, previousId: null, notice: null });
  const promotion = {
    promote: jest.fn((id: string, _fingerprint?: string) => change(id, true)),
    demote: jest.fn((id: string) => change(id, false)),
    createAsAssistant: jest.fn(
      (_input: object, _acceptance: { fingerprint?: string }) =>
        change('agent-new', true),
    ),
  };
  const templates = {
    findById: jest.fn(() => Promise.resolve({ id: 'tpl-1' })),
  };
  const pins = {
    pin: jest.fn().mockResolvedValue(true),
    unpin: jest.fn().mockResolvedValue(true),
    pinnedIds: jest.fn().mockResolvedValue(new Set<string>()),
    removeUser: jest.fn().mockResolvedValue(undefined),
  };
  const stub = {} as never;
  const tool = new RancherTool(
    agents as never,
    agentDeploy as never,
    templates as never,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub,
    permissionOver(agents),
    access,
    pins as unknown as IAgentPinGateway,
    undefined,
    promotion as never,
  );
  return { tool, agents, agentDeploy, templates, pins, promotion };
}

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;
const NEW_AGENT = { name: 'Knox', templateId: 'tpl-1' };

/** A tool method as the registry reads it: off the prototype, never bound. */
const methodOf = (name: keyof RancherTool): unknown =>
  Object.getOwnPropertyDescriptor(RancherTool.prototype, name)?.value;
const audienceOf = (name: keyof RancherTool) =>
  toolAudienceOf(RancherTool, methodOf(name));
/** The argument names a tool accepts. */
const argumentsOf = (name: keyof RancherTool): string[] => {
  const metadata = Reflect.getMetadata(
    MCP_TOOL_METADATA_KEY,
    methodOf(name) as object,
  ) as ToolMetadata;
  return Object.keys(
    (metadata.parameters as unknown as { shape: Record<string, unknown> })
      .shape,
  ).sort();
};

describe('create_agent — who created the agent', () => {
  it('records the person the call is made for', async () => {
    const { tool, agentDeploy } = harness();

    await tool.createAgent(NEW_AGENT, null, forAdmin());

    expect(agentDeploy.createAgent).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Knox', createdById: 'user-a' }),
    );
  });

  it('records nobody for a trusted party: the agent on its own schedule', async () => {
    const { tool, agentDeploy } = harness();

    await tool.createAgent(NEW_AGENT, null, forItself());

    expect(agentDeploy.createAgent).toHaveBeenCalledWith(
      expect.objectContaining({ createdById: null }),
    );
  });

  it('never the agent’s own subject', async () => {
    const { tool, agentDeploy } = harness();

    await tool.createAgent(NEW_AGENT, null, forOwner());
    await tool.createAgent(NEW_AGENT, null, forItself());

    expect(
      agentDeploy.createAgent.mock.calls.map(([data]) => data.createdById),
    ).toEqual(['user-o', null]);
  });

  it('is not for a User or a guest, whatever the agent’s token carries', async () => {
    const { tool, agentDeploy } = harness();

    await expect(
      tool.createAgent(NEW_AGENT, null, forOtherUser()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      tool.createAgent(NEW_AGENT, null, asGuest(ranch())),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(agentDeploy.createAgent).not.toHaveBeenCalled();
  });

  it('takes no creator from the arguments', () => {
    expect(argumentsOf('createAgent')).toEqual([
      // With isAdmin only: the Owner's yes to what it is built from.
      'confirm',
      'fingerprint',
      'isAdmin',
      'knowledgeIds',
      'llmCredentialId',
      'name',
      'templateId',
    ]);
  });
});

describe('the Ranch admin agent is the Owner’s decision', () => {
  it('create_agent with isAdmin is refused for an Admin, before anything is created', async () => {
    const { tool, agentDeploy, templates } = harness();

    const result = await tool.createAgent(
      { ...NEW_AGENT, isAdmin: true },
      null,
      forAdmin(),
    );

    expect(textOf(result)).toContain(
      'Only the Owner can make an agent the Ranch admin agent',
    );
    expect(agentDeploy.createAgent).not.toHaveBeenCalled();
    expect(templates.findById).not.toHaveBeenCalled();
  });

  it('and carried out for the Owner, and for the agent acting for itself, through the promotion with the fingerprint sent', async () => {
    const { tool, agentDeploy, promotion } = harness();
    const asked = { ...NEW_AGENT, isAdmin: true, fingerprint: 'as-shown' };

    // A fingerprint without a yes: nothing is asked of the promotion.
    expect(textOf(await tool.createAgent(asked, null, forOwner()))).toContain(
      'call again with confirm: true',
    );
    expect(promotion.createAsAssistant).not.toHaveBeenCalled();

    await tool.createAgent({ ...asked, confirm: true }, null, forOwner());
    await tool.createAgent({ ...asked, confirm: true }, null, forItself());

    expect(
      promotion.createAsAssistant.mock.calls.map(
        ([, acceptance]) => acceptance,
      ),
    ).toEqual([{ fingerprint: 'as-shown' }, { fingerprint: 'as-shown' }]);
    expect(agentDeploy.createAgent).not.toHaveBeenCalled();
  });

  it('set_agent_admin is an owner tool: refused for an Admin', async () => {
    const { tool, agents, promotion } = harness();
    const audience = audienceOf('setAgentAdmin');

    expect(audience).toBe('owner');
    expect(audienceAllows(audience, forAdmin())).toBe(false);
    expect(audienceAllows(audience, forOwner())).toBe(true);
    await expect(
      tool.setAgentAdmin({ id: 'agent-1', enabled: true }, null, forAdmin()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(promotion.promote).not.toHaveBeenCalled();

    await tool.setAgentAdmin(
      { id: 'agent-1', enabled: true, fingerprint: 'as-shown', confirm: true },
      null,
      forOwner(),
    );
    expect(promotion.promote).toHaveBeenCalledWith('agent-1', 'as-shown');
    // The flag is the promotion's to write, never the tool's.
    expect(agents.setAdmin).not.toHaveBeenCalled();
  });
});

describe('restart_agent and update_agent — for an agent the caller may manage', () => {
  it('are manage-agent tools; reading agents is for any person; the rest of the class stays admin', () => {
    expect(audienceOf('restartAgent')).toBe('manage-agent');
    expect(audienceOf('updateAgent')).toBe('manage-agent');
    expect(audienceOf('createAgent')).toBe('admin');
    // Since CLEAN-231 a person reads the agents they reach, whatever their
    // role, and the Ranch admin agent on its own schedule keeps them.
    expect(audienceOf('getAgent')).toBe('reader');
    expect(audienceOf('listAgents')).toBe('reader');
    expect(audienceAllows('reader', forOtherUser())).toBe(true);
    expect(audienceAllows('reader', forItself())).toBe(true);
    expect(audienceAllows('reader', asGuest(ranch()))).toBe(false);
    expect(audienceOf('listSkillAgents')).toBe('admin');
    expect(audienceOf('agentUsage')).toBe('admin');
  });

  it('an Admin restarts and updates an ordinary agent', async () => {
    const { tool, agentDeploy, agents } = harness();

    await tool.restartAgent({ id: 'agent-1' }, null, forAdmin());
    await tool.updateAgent(
      { id: 'agent-1', name: 'Renamed' },
      null,
      forAdmin(),
    );

    expect(agentDeploy.restartAgent).toHaveBeenCalledWith('agent-1');
    expect(agents.update).toHaveBeenCalledWith(
      'agent-1',
      expect.objectContaining({ name: 'Renamed' }),
    );
  });

  it('an Admin is told the Ranch admin agent is not found, as for an id that does not exist', async () => {
    const { tool, agentDeploy, agents } = harness();

    const answers = [
      await tool.restartAgent({ id: 'agent-ranch' }, null, forAdmin()),
      await tool.updateAgent(
        { id: 'agent-ranch', name: 'Mine now' },
        null,
        forAdmin(),
      ),
    ];
    const unknown = [
      await tool.restartAgent({ id: 'agent-nope' }, null, forAdmin()),
      await tool.updateAgent({ id: 'agent-nope', name: 'x' }, null, forAdmin()),
    ];

    expect(answers.map(textOf)).toEqual(
      unknown.map((r) => textOf(r).replace(/agent-nope/g, 'agent-ranch')),
    );
    expect(textOf(answers[0])).toContain('Agent agent-ranch not found');
    expect(agentDeploy.restartAgent).not.toHaveBeenCalled();
    expect(agents.update).not.toHaveBeenCalled();
  });

  it('the Owner manages the Ranch admin agent, and so does the agent for itself', async () => {
    const { tool, agentDeploy } = harness();

    await tool.restartAgent({ id: 'agent-ranch' }, null, forOwner());
    await tool.restartAgent({ id: 'agent-ranch' }, null, forItself());

    expect(agentDeploy.restartAgent).toHaveBeenCalledTimes(2);
  });

  it('a User manages the agent they created, and no other', async () => {
    const { tool, agentDeploy, agents } = harness();

    expect(audienceAllows('manage-agent', forCreator())).toBe(true);
    await tool.restartAgent({ id: 'agent-mine' }, null, forCreator());
    await tool.updateAgent(
      { id: 'agent-mine', name: 'Still mine' },
      null,
      forCreator(),
    );
    expect(agentDeploy.restartAgent).toHaveBeenCalledWith('agent-mine');
    expect(agents.update).toHaveBeenCalledTimes(1);

    expect(
      textOf(await tool.restartAgent({ id: 'agent-1' }, null, forCreator())),
    ).toContain('Agent agent-1 not found');
    expect(
      textOf(
        await tool.restartAgent({ id: 'agent-mine' }, null, forOtherUser()),
      ),
    ).toContain('Agent agent-mine not found');
    expect(agentDeploy.restartAgent).toHaveBeenCalledTimes(1);
  });

  it('a guest manages nothing, and the agent is not even looked up', async () => {
    const { tool, agents, agentDeploy } = harness();

    expect(
      textOf(
        await tool.restartAgent({ id: 'agent-1' }, null, asGuest(ranch())),
      ),
    ).toContain('Agent agent-1 not found');
    expect(agents.findById).not.toHaveBeenCalled();
    expect(agentDeploy.restartAgent).not.toHaveBeenCalled();
  });

  // The description lives in config next to whatever else the agent keeps
  // there (CLEAN-237): the A2A card and the share page both read it.
  describe('update_agent — description', () => {
    const withConfig = (agents: ReturnType<typeof harness>['agents']) =>
      agents.findById.mockImplementation((id: string) =>
        Promise.resolve({
          ...AGENTS.find((a) => a.id === id)!,
          config: { botName: 'x', description: 'old' },
        } as never),
      );
    const configSaved = (agents: ReturnType<typeof harness>['agents']) =>
      (agents.update.mock.calls[0][1] as { config?: unknown }).config;
    const descriptionSchema = () =>
      (
        (
          Reflect.getMetadata(
            MCP_TOOL_METADATA_KEY,
            methodOf('updateAgent') as object,
          ) as ToolMetadata
        ).parameters as unknown as {
          shape: Record<
            string,
            { safeParse(v: unknown): { success: boolean } }
          >;
        }
      ).shape.description;

    it('writes it into config, trimmed, and keeps the rest of config', async () => {
      const { tool, agents } = harness();
      withConfig(agents);
      await tool.updateAgent(
        { id: 'agent-1', description: '  New text  ' },
        null,
        forAdmin(),
      );
      expect(configSaved(agents)).toEqual({
        botName: 'x',
        description: 'New text',
      });
    });

    it.each([[null], [''], ['   ']])('clears it on %p', async (value) => {
      const { tool, agents } = harness();
      withConfig(agents);
      await tool.updateAgent(
        { id: 'agent-1', description: value },
        null,
        forAdmin(),
      );
      expect(configSaved(agents)).toEqual({ botName: 'x' });
    });

    it('leaves config alone when it is absent', async () => {
      const { tool, agents } = harness();
      withConfig(agents);
      await tool.updateAgent({ id: 'agent-1', name: 'n' }, null, forAdmin());
      expect(configSaved(agents)).toBeUndefined();
    });

    it('does not ask for a restart', async () => {
      const { tool, agents } = harness();
      withConfig(agents);
      const result = await tool.updateAgent(
        { id: 'agent-1', description: 'New text' },
        null,
        forAdmin(),
      );
      expect(textOf(result as never)).not.toContain('restart');
    });

    it('refuses more than 500 characters', () => {
      expect(descriptionSchema().safeParse('x'.repeat(500)).success).toBe(true);
      expect(descriptionSchema().safeParse('x'.repeat(501)).success).toBe(
        false,
      );
    });
  });

  it('update_agent has no way to change who created an agent', async () => {
    const { tool, agents } = harness();
    expect(argumentsOf('updateAgent')).toEqual([
      'description',
      'id',
      'knowledgeIds',
      'llmCredentialId',
      'name',
    ]);

    await tool.updateAgent(
      { id: 'agent-mine', name: 'x', createdById: 'user-x' } as never,
      null,
      forOwner(),
    );
    const [, data] = agents.update.mock.calls[0];
    expect(data).not.toHaveProperty('createdById');
  });
});

describe('list_agents and get_agent — the agents the caller reaches (CLEAN-231)', () => {
  /** `user-u` is limited to Support and the agent they created. */
  const limited = () => {
    const { service, gateway } = accessHarness(AGENTS.map((a) => a.id));
    gateway.seed('user-u', true, [
      { agentId: 'agent-1', list: 'allowed' },
      { agentId: 'agent-mine', list: 'allowed' },
    ]);
    return harness(service);
  };
  const parse = (result: { content: { text: string }[] }) =>
    JSON.parse(textOf(result)) as Record<string, unknown>[];

  it('a User gets only the agents they reach: their own whole, the others as a reader', async () => {
    const { tool, pins } = limited();
    pins.pinnedIds.mockResolvedValue(new Set(['agent-1']));

    const list = parse(await tool.listAgents({}, null, forCreator()));

    expect(list.map((a) => a.id)).toEqual(['agent-1', 'agent-mine']);
    expect(pins.pinnedIds).toHaveBeenCalledWith('user-u');
    const [support, mine] = list;
    expect(support).toMatchObject({
      name: 'Support',
      pinned: true,
      config: {},
      llmCredentialId: null,
      workflowId: null,
      knowledgeIds: [],
      debugEnabled: false,
    });
    expect(mine).toMatchObject({ pinned: false, ...OPERATOR_SIDE });
    // Who created an agent is for operators.
    expect(support).not.toHaveProperty('createdById');
    expect(mine).not.toHaveProperty('createdById');
    // Whether it is theirs is for everybody (CLEAN-259).
    expect(support.createdByMe).toBe(false);
    expect(mine.createdByMe).toBe(true);
    expect(
      parse(await tool.getAgent({ id: 'agent-mine' }, null, forCreator())),
    ).toMatchObject({ id: 'agent-mine', createdByMe: true });
  });

  it('an operator gets every agent, whole, with its creator', async () => {
    const { tool } = limited();

    const list = parse(await tool.listAgents({}, null, forOwner()));

    expect(list.map((a) => a.id)).toEqual(AGENTS.map((a) => a.id));
    expect(list[2]).toMatchObject({ createdById: 'user-u', ...OPERATOR_SIDE });
    // Made by somebody else: the Owner reads who, and it is not the Owner's.
    expect(list.map((a) => a.createdByMe)).toEqual(AGENTS.map(() => false));
  });

  it('get_agent answers an agent out of reach as one that does not exist', async () => {
    const { tool } = limited();

    const hidden = await tool.getAgent(
      { id: 'agent-ranch' },
      null,
      forCreator(),
    );
    const unknown = await tool.getAgent(
      { id: 'agent-nope' },
      null,
      forCreator(),
    );

    expect(textOf(hidden)).toBe(
      textOf(unknown).replace(/agent-nope/g, 'agent-ranch'),
    );
    expect(textOf(hidden)).toContain(
      'Agent agent-ranch not found — call list_agents to find the id',
    );
    expect(textOf(hidden)).not.toContain('"name"');
    // The same person reads an agent they do reach.
    expect(
      parse(await tool.getAgent({ id: 'agent-1' }, null, forCreator())),
    ).toMatchObject({ id: 'agent-1', config: {} });
  });

  it('a guest reads no agents', async () => {
    const { tool, agents } = limited();

    await expect(
      tool.listAgents({}, null, asGuest(ranch())),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      tool.getAgent({ id: 'agent-1' }, null, asGuest(ranch())),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(agents.findAll).not.toHaveBeenCalled();
    expect(agents.findById).not.toHaveBeenCalled();
  });
});

describe('update_template — the model agents run on (RANCH-64)', () => {
  function build(visibility?: TemplateVisibilityService) {
    const templates = {
      findById: jest.fn(() =>
        Promise.resolve({ id: 'tpl-1', name: 'Support' }),
      ),
      update: jest.fn((id: string, patch: Record<string, unknown>) =>
        Promise.resolve({ id, ...patch }),
      ),
    };
    const llms = {
      findById: (id: string) =>
        Promise.resolve(
          id === 'llm-chat'
            ? { id, supportsChat: true }
            : id === 'llm-embed'
              ? { id, supportsChat: false }
              : null,
        ),
    };
    const stub = {} as never;
    const tool = new RancherTool(
      stub,
      stub,
      templates as never,
      stub,
      llms as never,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      visibility,
    );
    return { tool, templates };
  }

  it('sets a credential that can chat, and clears it with null', async () => {
    const { tool, templates } = build();
    await tool.updateTemplate(
      { id: 'tpl-1', llmCredentialId: 'llm-chat' },
      null,
      forOwner(),
    );
    await tool.updateTemplate(
      { id: 'tpl-1', llmCredentialId: null },
      null,
      forOwner(),
    );
    expect(templates.update.mock.calls).toEqual([
      ['tpl-1', { llmCredentialId: 'llm-chat' }],
      ['tpl-1', { llmCredentialId: null }],
    ]);
  });

  it('hands the example questions over, an empty list included (RANCH-108)', async () => {
    const { tool, templates } = build();
    for (const exampleQuestions of [['Where is my order?'], []]) {
      await tool.updateTemplate(
        { id: 'tpl-1', exampleQuestions },
        null,
        forOwner(),
      );
    }
    expect(templates.update.mock.calls).toEqual([
      ['tpl-1', { exampleQuestions: ['Where is my order?'] }],
      ['tpl-1', { exampleQuestions: [] }],
    ]);
  });

  /** The arguments as the MCP handler hands them over: parsed by the tool's schema. */
  const parsed = (patch: object) =>
    parseToolArguments(
      Reflect.getMetadata(
        MCP_TOOL_METADATA_KEY,
        methodOf('updateTemplate') as object,
      ) as ToolMetadata,
      { id: 'tpl-1', ...patch },
    );

  it('hands the texts people read over, clearing values included (RANCH-117)', async () => {
    const { tool, templates } = build();
    const patches = [
      {
        useCase: 'documents',
        longDescription: 'Answers from your documents.\nNames the page.',
        needs: ['A knowledge base with your documents.'],
      },
      { description: '', useCase: null, longDescription: '', needs: [] },
    ];
    for (const patch of patches) {
      const call = parsed(patch);
      if (!call.ok) throw new Error(call.text);
      await tool.updateTemplate(call.args as { id: string }, null, forOwner());
    }
    expect(templates.update.mock.calls).toEqual(
      patches.map((patch) => ['tpl-1', patch]),
    );
  });

  it.each([
    ['an unknown use case', 'useCase', 'cooking'],
    ['2001 characters', 'longDescription', 'x'.repeat(2001)],
    ['7 needs', 'needs', Array(7).fill('A key.')],
  ])('refuses %s', (_what, key, value) => {
    expect(parsed({ [key]: value })).toMatchObject({ ok: false, named: [key] });
  });

  it('refuses the texts from an Administrator who did not create the template, and writes nothing', async () => {
    const template = {
      id: 'tpl-1',
      name: 'Docs Helper',
      audience: 'admins',
      createdById: 'user-z',
    };
    const { tool, templates } = build(
      new TemplateVisibilityService(
        { findById: () => Promise.resolve(template) } as never,
        { findById: () => Promise.resolve({ name: 'Anna Kovacs' }) } as never,
      ),
    );
    const result = await tool.updateTemplate(
      { id: 'tpl-1', useCase: 'documents' },
      null,
      forAdmin(),
    );
    expect(textOf(result)).toContain('belongs to Anna Kovacs');
    expect(templates.update).not.toHaveBeenCalled();
  });

  it('refuses one that does not exist or cannot chat, and changes nothing', async () => {
    const { tool, templates } = build();
    for (const id of ['llm-gone', 'llm-embed']) {
      const text = textOf(
        await tool.updateTemplate(
          { id: 'tpl-1', llmCredentialId: id },
          null,
          forOwner(),
        ),
      );
      expect(text).toContain(id);
    }
    expect(templates.update).not.toHaveBeenCalled();
  });
});
