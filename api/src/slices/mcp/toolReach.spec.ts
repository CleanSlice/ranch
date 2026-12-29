/**
 * When the assistant acts for a person, it lists, describes and acts on
 * only the agents that person reaches (CLEAN-231, FR-027).
 *
 * Every tool that lists agents or takes an agent id is run here as a
 * limited Admin: three agents exist, the Admin is allowed two of them.
 *
 *  - A tool that names the hidden agent answers "not found", in the very
 *    words it gives an id that names nothing, and without the agent's name.
 *  - It answers before touching anything: every collaborator a tool would
 *    need to act on the agent is a stand-in that fails the spec when used.
 *  - A tool that lists leaves the hidden agent out.
 *
 * The rule itself is `AgentAccessService`, real here, behind the real
 * `AgentPermissionService`; nothing about reach is stubbed.
 */
import { HttpException, NotFoundException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';
import { AgentAdminTool } from '#/agent/agent/agentAdmin.tool';
import type { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import type { IAgentData } from '#/agent/agent/domain/agent.types';
import { AgentPermissionService } from '#/agent/agent/domain/agentPermission.service';
import { AgentChannelTool } from '#/agent/agentChannel/agentChannel.tool';
import { AgentEventTool } from '#/agent/event/agentEvent.tool';
import { FileTool } from '#/agent/file/file.tool';
import { AgentLimitTool } from '#/agent/limit/agentLimit.tool';
import { PeerAdminTool } from '#/agent/peer/peerAdmin.tool';
import { SecretTool } from '#/agent/secret/secret.tool';
import { ShareLinkTool } from '#/agent/shareLink/shareLink.tool';
import { ChatTool } from '#/chat/chat.tool';
import { LlmTool } from '#/llm/llm.tool';
import { LogTool } from '#/log/log.tool';
import { McpOauthTool } from '#/mcpServer/oauth/mcpOauth.tool';
import { PaddockEvaluationTool } from '#/paddock/evaluation/evaluation.tool';
import { PaddockScenarioTool } from '#/paddock/scenario/scenario.tool';
import { RancherTool } from '#/rancher/rancher.tool';
import { installationHarness } from '#/stats/domain/__fixtures__/installationStats';
import { statsHarness } from '#/stats/domain/__fixtures__/personalStats';
import { StatsTool } from '#/stats/stats.tool';
import { UsageTool } from '#/usage/usage.tool';
import { IUsageGateway } from '#/usage/domain';
import { IAgentGateway as AgentGatewayToken } from '#/agent/agent/domain';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import {
  ADMIN,
  OWNER,
  USER,
  accessHarness,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { UserRoleTypes } from '#/user/user/domain';
import { asPerson } from './testing';
import type { ToolResult } from './tooling';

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

// ── The ranch: three agents, the Admin is allowed two ─────────

const A = 'agent-aaa';
const B = 'agent-bbb';
const HIDDEN = 'agent-ccc';
const GHOST = 'agent-zzz';
const HIDDEN_NAME = 'charlie-hidden';

const agent = (id: string, name: string): IAgentData =>
  ({
    id,
    name,
    templateId: 'tpl-1',
    llmCredentialId: 'llm-1',
    status: 'running',
    statusReason: null,
    workflowId: null,
    config: { note: `config-of-${name}` },
    resources: { cpu: '1', memory: '1Gi' },
    isPublic: false,
    isFeatured: false,
    isAdmin: false,
    allowedOrigins: [],
    knowledgeIds: [],
    debugEnabled: false,
    pinned: false,
    createdById: null,
  }) as unknown as IAgentData;

const AGENTS = [
  agent(A, 'alpha'),
  agent(B, 'bravo'),
  agent(HIDDEN, HIDDEN_NAME),
];

const { service: access, gateway: lists } = accessHarness([A, B, HIDDEN]);
lists.seed(ADMIN.id, true, [
  { agentId: A, list: 'allowed' },
  { agentId: B, list: 'allowed' },
]);

/**
 * A collaborator no call in this spec may reach: any method on it fails the
 * test, naming what was touched. A tool that asks the lists first never
 * gets as far as its services for an agent the caller does not reach.
 */
function never<T>(name: string): T {
  return new Proxy(
    {},
    {
      get: (_target, property) => {
        if (property === 'then') return undefined;
        return () => {
          throw new Error(`${name}.${String(property)} was reached`);
        };
      },
    },
  ) as T;
}

/** A collaborator with a few real answers; anything else fails like `never`. */
function only<T>(name: string, methods: Record<string, unknown>): T {
  return new Proxy(methods, {
    get: (target, property) => {
      if (property === 'then') return undefined;
      if (property in target) return target[property as string];
      return () => {
        throw new Error(`${name}.${String(property)} was reached`);
      };
    },
  }) as T;
}

const agents = only<IAgentGateway>('agents', {
  findAll: () => Promise.resolve(AGENTS),
  // No Ranch admin agent among them: what an Admin may not supervise is
  // covered by the chat slice's own specs.
  findAdmin: () => Promise.resolve(null),
  findById: (id: string) =>
    Promise.resolve(AGENTS.find((a) => a.id === id) ?? null),
  hasCreatedBy: () => Promise.resolve(false),
});
const permission = new AgentPermissionService(agents, access);
const pins = only<never>('pins', {
  pinnedIds: () => Promise.resolve(new Set<string>()),
});

// Records that belong to an agent, addressed by their own id.
const CHAT_OF_HIDDEN = 'chat-of-ccc';
const EVAL_OF_HIDDEN = 'eval-of-ccc';
const SCENARIO_OF_HIDDEN = 'scenario-of-ccc';
const NOTHING = 'no-such-record';

const chats = only<never>('chats', {
  findById: (id: string) =>
    Promise.resolve(
      id === CHAT_OF_HIDDEN
        ? { id, agentId: HIDDEN, sessionKey: 'bridle:admin', title: 'x' }
        : null,
    ),
  list: jest.fn().mockResolvedValue({ items: [], total: 0 }),
});
/** The topics of the summaries (CLEAN-270): counted per caller, see below. */
const chatTopics = only<never>('chatTopics', {
  listWithCounts: jest.fn().mockResolvedValue([]),
});
const evaluation = (id: string, agentId: string) => ({ id, agentId });
/**
 * What the evaluation service does with an id: "not found" for one that
 * names nothing, and a failed spec for the hidden agent's evaluation, which
 * a tool must have refused before it got here.
 */
const unknownOnly = (method: string) => (id: string) => {
  if (id === EVAL_OF_HIDDEN) {
    throw new Error(`evaluations.${method} was reached for the hidden agent`);
  }
  return Promise.reject(new NotFoundException('Evaluation not found'));
};
const evaluations = only<never>('evaluations', {
  getReport: unknownOnly('getReport'),
  abort: unknownOnly('abort'),
  getLogs: unknownOnly('getLogs'),
  getScenario: unknownOnly('getScenario'),
  getTrace: unknownOnly('getTrace'),
  getById: (id: string) => {
    if (id === EVAL_OF_HIDDEN) {
      return Promise.resolve(evaluation(id, HIDDEN));
    }
    return Promise.reject(new NotFoundException('Evaluation not found'));
  },
  list: () =>
    Promise.resolve([
      evaluation('eval-a', A),
      evaluation('eval-b', B),
      evaluation(EVAL_OF_HIDDEN, HIDDEN),
    ]),
});
const scenario = (id: string, agentId: string | null) => ({
  id,
  agentId,
  templateId: agentId ? null : 'tpl-1',
  name: id,
});
const scenarios = only<never>('scenarios', {
  findById: (id: string) =>
    Promise.resolve(id === SCENARIO_OF_HIDDEN ? scenario(id, HIDDEN) : null),
  findAll: () =>
    Promise.resolve([
      scenario('scenario-a', A),
      scenario(SCENARIO_OF_HIDDEN, HIDDEN),
      scenario('scenario-of-template', null),
    ]),
});
const events = only<never>('events', {
  listEvents: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
  listIncidents: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
});
const usageRow = (agentId: string) => ({
  id: `u-${agentId}`,
  agentId,
  llmCredentialId: 'llm-1',
  model: 'm',
  date: new Date('2026-11-17T00:00:00Z'),
  inputTokens: 1000,
  outputTokens: 100,
  callCount: 5,
});
const usage = only<never>('usage', {
  findRecentAll: () => Promise.resolve([A, B, HIDDEN].map(usageRow)),
  findRecentForCredential: () => Promise.resolve([A, B, HIDDEN].map(usageRow)),
});

// ── The tools, each with what it needs to answer and nothing more ──

const rancher = new RancherTool(
  agents,
  never('agentDeploy'),
  never('templates'),
  never('templateFiles'),
  never('llms'),
  only('skills', {
    findDependentAgents: () =>
      Promise.resolve(
        AGENTS.map((a) => ({
          id: a.id,
          name: a.name,
          status: a.status,
          templateId: 'tpl-1',
          templateName: 'tpl',
        })),
      ),
  }),
  never('settings'),
  never('usage'),
  never('files'),
  never('rancher'),
  permission,
  access,
  pins,
);
const agentAdmin = new AgentAdminTool(
  agents,
  never('agentDeploy'),
  never('agentStatus'),
  never('pods'),
  never('workflows'),
  never('files'),
  never('mcpResolver'),
  permission,
  access,
  never('pins'),
  never('toolState'),
);
const channels = new AgentChannelTool(
  never('channels'),
  agents,
  permission,
  never('channelConnect'),
  never('channelState'),
  never('answerRule'),
);
const eventTool = new AgentEventTool(
  events,
  never('destinations'),
  agents,
  access,
);
const files = new FileTool(
  agents,
  never('files'),
  never('bridle'),
  never('syncGuard'),
  never('archive'),
  never('proposals'),
  never('attachments'),
  permission,
);
const limits = new AgentLimitTool(
  only('limits', {
    summary: (list: { id: string }[]) =>
      list.map((a) => ({
        agentId: a.id,
        enabled: false,
        atLimit: false,
        needsLimits: false,
      })),
    getLimits: () => null,
  }),
  agents,
  permission,
  access,
);
const peers = new PeerAdminTool(never('peers'), permission);
const secrets = new SecretTool(agents, never('secrets'), permission);
const shareLinks = new ShareLinkTool(never('shareLinks'), agents, access);
const chatTool = new ChatTool(
  chats,
  never('reader'),
  never('sync'),
  only('insight', { isEnabled: () => Promise.resolve(true) }),
  access,
  permission,
  agents,
  chatTopics,
);
const logs = new LogTool(agents, never('logService'), permission);
const oauth = new McpOauthTool(never('oauth'), access);
const paddockEvaluations = new PaddockEvaluationTool(evaluations, access);
const paddockScenarios = new PaddockScenarioTool(
  scenarios,
  never('generator'),
  access,
);
const usageTool = new UsageTool(usage, agents, access);
const llmTool = new LlmTool(
  only('llms', {
    findById: () =>
      Promise.resolve({
        id: 'llm-1',
        provider: 'claude',
        model: 'm',
        label: 'l',
        status: 'active',
      }),
  }),
  never('health'),
  {
    get: (token: unknown) => {
      if (token === AgentAccessService) return access;
      if (token === IUsageGateway) return usage;
      if (token === AgentGatewayToken) return agents;
      throw new Error('an unexpected token was resolved');
    },
  } as unknown as ModuleRef,
);

// A person's own statistics (CLEAN-258). The limited Admin and the Owner
// each have the same history: a conversation with every one of the three
// agents an hour ago, an answer of each that cited that agent's knowledge
// base (the hidden agent's the most), a rating in each, and hand-overs to
// the hidden agent as a peer. The stand-ins behind the service apply the
// agents they are asked for the way the queries do, and the lists are the
// real ones, so what the Admin gets back is what the scope let through.
const HIDDEN_BASE = `base-of-${HIDDEN_NAME}`;
const HIDDEN_MODEL = `model-of-${HIDDEN_NAME}`;
const AN_HOUR_AGO = new Date(
  Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000,
).toISOString();
// The chat identity of each: the Owner's conversations are kept under
// `admin`, an Admin's under their own id.
const STATS_PEOPLE = [
  { userId: ADMIN.id, clientId: ADMIN.id },
  { userId: OWNER.id, clientId: 'admin' },
];
const { service: personalStats } = statsHarness(
  {
    agents: [
      { id: A, name: 'alpha', model: 'model-of-alpha' },
      { id: B, name: 'bravo', model: 'model-of-bravo' },
      { id: HIDDEN, name: HIDDEN_NAME, model: HIDDEN_MODEL },
    ],
    hours: STATS_PEOPLE.flatMap(({ clientId }) =>
      AGENTS.map((a) => ({
        sessionId: `chat-${clientId}-${a.id}`,
        agentId: a.id,
        externalUserId: clientId,
        hour: AN_HOUR_AGO,
        userMessages: a.id === HIDDEN ? 9 : 2,
        agentMessages: 2,
      })),
    ),
    // Summaries are produced (CLEAN-270), and every conversation has one
    // that left it open, with a question and a topic of its agent's own:
    // whatever of the hidden agent's shows was read past the reach.
    summaries: true,
    topics: AGENTS.map((a) => ({
      id: `topic-of-${a.id}`,
      key: `topic-of-${a.name}`,
      labels: { en: `Subject of ${a.name}` },
    })),
    summarised: Object.fromEntries(
      STATS_PEOPLE.flatMap(({ clientId }) =>
        AGENTS.map((a) => [
          `chat-${clientId}-${a.id}`,
          {
            summaryAt: AN_HOUR_AGO,
            outcome: 'open' as const,
            question: `asked-of-${a.name}`,
            topicIds: [`topic-of-${a.id}`],
          },
        ]),
      ),
    ),
    ratings: STATS_PEOPLE.flatMap(({ userId, clientId }) =>
      AGENTS.map((a) => ({
        authorId: userId,
        sessionId: `chat-${clientId}-${a.id}`,
        rating: 1 as const,
        at: AN_HOUR_AGO,
      })),
    ),
    citations: STATS_PEOPLE.flatMap(({ clientId }) =>
      AGENTS.flatMap((a) =>
        // Three sources in the hidden agent's answer, one in the others'.
        Array.from({ length: a.id === HIDDEN ? 3 : 1 }, () => ({
          clientId,
          agentId: a.id,
          messageId: `answer-${clientId}-${a.id}`,
          base: `base-of-${a.name}`,
          at: AN_HOUR_AGO,
        })),
      ),
    ),
    handovers: STATS_PEOPLE.flatMap(({ clientId }) => [
      // A reached agent asked the hidden one, twice: it served this person
      // as "a colleague".
      ...[1, 2].map(() => ({
        clientId,
        agentId: A,
        peerAgentId: HIDDEN,
        peerName: HIDDEN_NAME,
        status: 'answered' as const,
        at: AN_HOUR_AGO,
      })),
      // And the hidden agent asked a reached one.
      {
        clientId,
        agentId: HIDDEN,
        peerAgentId: B,
        peerName: 'bravo',
        status: 'answered' as const,
        at: AN_HOUR_AGO,
      },
    ]),
  },
  access,
);

// The installation's statistics (CLEAN-265). Every one of the three agents
// spent tokens today, had a conversation an hour ago and a poor rating in
// it, refused requests, and has an open incident; the hidden agent the most
// of each. The stand-ins apply the scope they are handed the way the
// queries do, so whatever of the hidden agent reaches the Admin's answer
// got there through a read that was not told the reach.
const TODAY = new Date().toISOString().slice(0, 10);
const { service: installationStats } = installationHarness(
  {
    agents: AGENTS.map((a) => ({ id: a.id, name: a.name })),
    usage: AGENTS.map((a) => ({
      agentId: a.id,
      agentName: a.name,
      day: TODAY,
      model: a.id === HIDDEN ? HIDDEN_MODEL : 'claude-sonnet-4-6',
      input: a.id === HIDDEN ? 9_000_000 : 1_000_000,
      output: 0,
      calls: a.id === HIDDEN ? 90 : 10,
    })),
    hours: AGENTS.map((a) => ({
      sessionId: `visit-${a.id}`,
      agentId: a.id,
      // A different person for each agent, on a different channel for the
      // hidden one: neither may show in the Admin's counts.
      externalUserId: `visitor-of-${a.name}`,
      channel: a.id === HIDDEN ? 'telegram' : 'bridle',
      hour: AN_HOUR_AGO,
      userMessages: 1,
      agentMessages: 1,
    })),
    // Each of those conversations has a summary that left it open
    // (CLEAN-270), quoting what its visitor asked. The count is an agent's
    // figure; the question is the visitor's and in nobody's answer here.
    summaries: true,
    summarised: Object.fromEntries(
      AGENTS.map((a) => [
        `visit-${a.id}`,
        { outcome: 'open' as const, question: `a-visitor-asked-${a.name}` },
      ]),
    ),
    ratings: AGENTS.map((a) => ({
      agentId: a.id,
      rating: -1 as const,
      at: AN_HOUR_AGO,
    })),
    loadDays: AGENTS.map((a) => ({
      agentId: a.id,
      day: TODAY,
      refused: a.id === HIDDEN ? 70 : 7,
    })),
    incidents: AGENTS.map((a, index) => ({
      number: index + 1,
      agentId: a.id,
      agentName: a.name,
      reason: `reason-for-${a.name}`,
      openedAt: AN_HOUR_AGO,
      closedAt: null,
    })),
  },
  access,
);
const statsTool = new StatsTool(personalStats, installationStats);

// ── Who is asking ─────────────────────────────────────────────

/** The Ranch admin agent's request, made for a person. */
const forPerson = (p: { id: string; role: UserRoleTypes }): Request =>
  asPerson(
    {
      user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
    } as unknown as Request,
    p.role,
    p.id,
  );
const asAdmin = () => forPerson(ADMIN);
const asOwner = () => forPerson(OWNER);

type ToolCall = (id: string, req: Request) => Promise<unknown>;

/** What a tool said, whether it answered or threw its refusal. */
async function said(run: () => Promise<unknown>): Promise<string> {
  try {
    const result = (await run()) as ToolResult;
    return result.content.map((c) => c.text).join('\n');
  } catch (e) {
    if (e instanceof HttpException) return `threw: ${e.message}`;
    throw e;
  }
}

// ── Tools that take an agent id ───────────────────────────────

const BY_AGENT_ID: Record<string, ToolCall> = {
  // rancher.tool.ts
  get_agent: (id, req) => rancher.getAgent({ id }, null, req),
  restart_agent: (id, req) => rancher.restartAgent({ id }, null, req),
  update_agent: (id, req) =>
    rancher.updateAgent({ id, name: 'renamed' } as never, null, req),
  agent_usage: (agentId, req) => rancher.agentUsage({ agentId }, null, req),
  // agentAdmin.tool.ts
  stop_agent: (id, req) =>
    agentAdmin.stopAgent({ id, confirm: true } as never, null, req),
  start_agent: (id, req) => agentAdmin.startAgent({ id } as never, null, req),
  delete_agent: (id, req) =>
    agentAdmin.deleteAgent({ id, confirm: true } as never, null, req),
  get_agent_status: (id, req) =>
    agentAdmin.getAgentStatus({ id } as never, null, req),
  get_agent_env: (id, req) =>
    agentAdmin.getAgentEnv({ id } as never, null, req),
  list_agent_mcps: (id, req) =>
    agentAdmin.listAgentMcps({ id } as never, null, req),
  pin_agent: (id, req) => agentAdmin.pinAgent({ id, pinned: true }, null, req),
  // agentChannel.tool.ts
  get_agent_channels: (agentId, req) =>
    channels.getAgentChannels({ agentId }, null, req),
  check_agent_channels: (agentId, req) =>
    channels.checkAgentChannels({ agentId }, null, req),
  set_agent_channels: (agentId, req) =>
    channels.setAgentChannels({ agentId, channels: [] }, null, req),
  set_agent_answer_rule: (agentId, req) =>
    channels.setAgentAnswerRule(
      { agentId, rule: 'everyone', confirm: true },
      null,
      req,
    ),
  // agentEvent.tool.ts
  list_agent_events: (agentId, req) =>
    eventTool.listAgentEvents({ agentId }, null, req),
  list_agent_incidents: (agentId, req) =>
    eventTool.listAgentIncidents({ agentId }, null, req),
  // file.tool.ts
  list_agent_files: (agentId, req) =>
    files.listAgentFiles({ agentId }, null, req),
  read_agent_file: (agentId, req) =>
    files.readAgentFile({ agentId, path: 'SOUL.md' }, null, req),
  delete_agent_file: (agentId, req) =>
    files.deleteAgentFile(
      { agentId, path: 'SOUL.md', confirm: true } as never,
      null,
      req,
    ),
  sync_agent_files: (agentId, req) =>
    files.syncAgentFiles({ agentId, confirm: true }, null, req),
  export_agent_files: (agentId, req) =>
    files.exportAgentFiles({ agentId }, null, req),
  // agentLimit.tool.ts
  get_agent_limits: (id, req) =>
    limits.getAgentLimits({ agent: id }, null, req),
  set_agent_limits: (id, req) =>
    limits.setAgentLimits({ agent: id, perMinute: 5 } as never, null, req),
  set_agent_visibility: (id, req) =>
    limits.setAgentVisibility(
      { agent: id, isPublic: true } as never,
      null,
      req,
    ),
  set_landing_agent: (id, req) =>
    limits.setLandingAgent({ agent: id, confirm: true }, null, req),
  // peerAdmin.tool.ts
  list_agent_peers: (agentId, req) =>
    peers.listAgentPeers({ agentId }, null, req),
  list_peer_candidates: (agentId, req) =>
    peers.listPeerCandidates({ agentId }, null, req),
  list_agent_delegations: (agentId, req) =>
    peers.listAgentDelegations({ agentId }, null, req),
  connect_agent_peer: (agentId, req) =>
    peers.connectAgentPeer({ agentId, peerAgentId: A }, null, req),
  remove_agent_peer: (agentId, req) =>
    peers.removeAgentPeer({ agentId, peerId: 'p', confirm: true }, null, req),
  set_agent_peer_visitors: (agentId, req) =>
    peers.setAgentPeerVisitors(
      { agentId, peerId: 'p', open: true, confirm: true },
      null,
      req,
    ),
  // secret.tool.ts
  list_agent_secrets: (agentId, req) =>
    secrets.listAgentSecrets({ agentId }, null, req),
  set_agent_secret: (agentId, req) =>
    secrets.setAgentSecret({ agentId, key: 'K', value: 'v' }, null, req),
  delete_agent_secret: (agentId, req) =>
    secrets.deleteAgentSecret({ agentId, key: 'K', confirm: true }, null, req),
  replace_agent_secrets: (agentId, req) =>
    secrets.replaceAgentSecrets(
      { agentId, store: {}, confirm: true },
      null,
      req,
    ),
  // shareLink.tool.ts
  get_share_link: (agentId, req) =>
    shareLinks.getShareLink({ agentId }, null, req),
  create_share_link: (agentId, req) =>
    shareLinks.createShareLink({ agentId }, null, req),
  regenerate_share_link: (agentId, req) =>
    shareLinks.regenerateShareLink({ agentId, confirm: true }, null, req),
  revoke_share_link: (agentId, req) =>
    shareLinks.revokeShareLink({ agentId, confirm: true }, null, req),
  // chat.tool.ts
  list_chats: (agentId, req) => chatTool.listChats({ agentId }, null, req),
  sync_chats: (agentId, req) => chatTool.syncChats({ agentId }, null, req),
  // log.tool.ts
  get_agent_logs: (agentId, req) => logs.getAgentLogs({ agentId }, null, req),
  // mcpOauth.tool.ts
  start_mcp_oauth: (agentId, req) =>
    oauth.startMcpOauth({ serverId: 'srv-1', agentId }, null, req),
  // paddock
  run_paddock_evaluation: (agentId, req) =>
    paddockEvaluations.run({ agentId } as never, null, req),
  list_paddock_evaluations: (agentId, req) =>
    paddockEvaluations.list({ agentId }, null, req),
  list_paddock_scenarios: (agentId, req) =>
    paddockScenarios.list({ agentId }, null, req),
  list_agent_paddock_scenarios: (agentId, req) =>
    paddockScenarios.listForAgent({ agentId }, null, req),
  create_paddock_scenario: (agentId, req) =>
    paddockScenarios.create({ agentId, name: 'x' } as never, null, req),
  generate_paddock_scenarios: (agentId, req) =>
    paddockScenarios.generate({ agentId, description: 'x' }, null, req),
};

describe('tools that take an agent id, as a limited Admin', () => {
  it.each(Object.keys(BY_AGENT_ID))(
    '%s: the hidden agent is not found, as an id that names nothing',
    async (tool) => {
      const hidden = await said(() => BY_AGENT_ID[tool](HIDDEN, asAdmin()));
      const unknown = await said(() => BY_AGENT_ID[tool](GHOST, asAdmin()));
      expect(hidden).toMatch(/not found/i);
      expect(hidden).not.toContain(HIDDEN_NAME);
      // The two answers are one answer.
      expect(hidden.split(HIDDEN).join('<id>')).toBe(
        unknown.split(GHOST).join('<id>'),
      );
    },
  );

  it('covers every tool that is not just a list', () => {
    expect(Object.keys(BY_AGENT_ID).length).toBeGreaterThanOrEqual(45);
  });
});

// ── Tools addressed by a record that belongs to an agent ──────

const BY_RECORD: Record<string, [string, ToolCall]> = {
  get_chat: [CHAT_OF_HIDDEN, (id, req) => chatTool.getChat({ id }, null, req)],
  get_chat_messages: [
    CHAT_OF_HIDDEN,
    (id, req) => chatTool.getChatMessages({ id }, null, req),
  ],
  summarize_chat: [
    CHAT_OF_HIDDEN,
    (id, req) => chatTool.summarizeChat({ id }, null, req),
  ],
  export_chat: [
    CHAT_OF_HIDDEN,
    (id, req) => chatTool.exportChat({ id }, null, req),
  ],
  get_paddock_evaluation: [
    EVAL_OF_HIDDEN,
    (id, req) => paddockEvaluations.get({ id }, null, req),
  ],
  get_paddock_evaluation_report: [
    EVAL_OF_HIDDEN,
    (id, req) => paddockEvaluations.report({ id }, null, req),
  ],
  abort_paddock_evaluation: [
    EVAL_OF_HIDDEN,
    (id, req) => paddockEvaluations.abort({ id, confirm: true }, null, req),
  ],
  get_paddock_evaluation_logs: [
    EVAL_OF_HIDDEN,
    (id, req) => paddockEvaluations.logs({ id } as never, null, req),
  ],
  get_paddock_evaluation_scenario_result: [
    EVAL_OF_HIDDEN,
    (id, req) =>
      paddockEvaluations.scenarioResult(
        { id, scenarioId: 's' } as never,
        null,
        req,
      ),
  ],
  get_paddock_evaluation_trace: [
    EVAL_OF_HIDDEN,
    (id, req) =>
      paddockEvaluations.trace({ id, scenarioId: 's' } as never, null, req),
  ],
  get_paddock_scenario: [
    SCENARIO_OF_HIDDEN,
    (id, req) => paddockScenarios.get({ id }, null, req),
  ],
  update_paddock_scenario: [
    SCENARIO_OF_HIDDEN,
    (id, req) => paddockScenarios.update({ id, name: 'x' } as never, null, req),
  ],
  delete_paddock_scenario: [
    SCENARIO_OF_HIDDEN,
    (id, req) => paddockScenarios.remove({ id, confirm: true }, null, req),
  ],
};

describe('tools addressed by a chat, an evaluation or a scenario of the hidden agent', () => {
  it.each(Object.keys(BY_RECORD))(
    '%s: the record is not found, as one that does not exist',
    async (tool) => {
      const [record, call] = BY_RECORD[tool];
      const hidden = await said(() => call(record, asAdmin()));
      const unknown = await said(() => call(NOTHING, asAdmin()));
      expect(hidden).toMatch(/not found/i);
      expect(hidden).not.toContain(HIDDEN);
      expect(hidden.split(record).join('<id>')).toBe(
        unknown.split(NOTHING).join('<id>'),
      );
    },
  );

  it('rerun_paddock_evaluation: the same, in that tool’s own words', async () => {
    const hidden = await said(() =>
      paddockEvaluations.rerun({ id: EVAL_OF_HIDDEN }, null, asAdmin()),
    );
    expect(hidden).toBe('threw: Source evaluation not found');
  });
});

// ── Tools that list ───────────────────────────────────────────

const LISTS: Record<string, (req: Request) => Promise<unknown>> = {
  list_agents: (req) => rancher.listAgents({}, null, req),
  list_skill_agents: (req) =>
    rancher.listSkillAgents({ skillId: 'skill-1' }, null, req),
  list_agent_limits: (req) => limits.listAgentLimits({}, null, req),
  get_usage_overview: (req) => usageTool.getUsageOverview({}, null, req),
  llm_usage: (req) => llmTool.llmUsage({ id: 'llm-1' }, null, req),
  list_paddock_evaluations: (req) => paddockEvaluations.list({}, null, req),
  list_paddock_scenarios: (req) => paddockScenarios.list({}, null, req),
  get_my_stats: (req) => statsTool.getMyStats({}, null, req),
  get_installation_stats: (req) =>
    statsTool.getInstallationStats({}, null, req),
};

describe('tools that list, as a limited Admin', () => {
  it.each(Object.keys(LISTS))(
    '%s: the hidden agent is left out, the others are there',
    async (tool) => {
      const mine = await said(() => LISTS[tool](asAdmin()));
      expect(mine).toContain(A);
      expect(mine).not.toContain(HIDDEN);
      expect(mine).not.toContain(HIDDEN_NAME);
      // The Owner's answer does carry it: the check has something to find.
      const whole = await said(() => LISTS[tool](asOwner()));
      expect(whole).toContain(HIDDEN);
    },
  );

  it('list_agents: an Admin gets their agents whole, config included', async () => {
    const mine = await said(() => LISTS.list_agents(asAdmin()));
    expect(mine).toContain('config-of-alpha');
    expect(mine).toContain('config-of-bravo');
  });

  it('get_usage_overview: totals are of the reached agents only', async () => {
    const totalsOf = async (req: Request) =>
      (
        JSON.parse(await said(() => LISTS.get_usage_overview(req))) as {
          totals: { callCount: number };
        }
      ).totals.callCount;
    expect(await totalsOf(asOwner())).toBe(15);
    expect(await totalsOf(asAdmin())).toBe(10);
  });

  it('get_my_stats: the hidden agent is in no number and no list of the person’s own statistics', async () => {
    interface IStats {
      board: {
        conversations: { value: number };
        messages: { value: number };
        agents: { value: number; reachable: number };
      };
      agents: { agentId: string }[];
      help: {
        cited: { conversations: number; sources: { name: string }[] };
        handovers: {
          total: number;
          topPeer: { name: string; count: number } | null;
        };
        ratings: { up: number };
      };
      models: { items: { model: string; messages: number }[] };
      summaries: { enabled: boolean; summarised: number };
      topics: { label: string; conversations: number }[];
      outcome: { open: number; notSummarised: number };
      openQuestions: { items: { agentId: string; question: string }[] };
    }
    const statsOf = async (req: Request) =>
      JSON.parse(await said(() => LISTS.get_my_stats(req))) as IStats;

    const mine = await statsOf(asAdmin());
    expect(mine.board.conversations.value).toBe(2);
    expect(mine.board.messages.value).toBe(4);
    expect(mine.board.agents).toEqual({ value: 2, reachable: 2 });
    expect(mine.agents.map((a) => a.agentId).sort()).toEqual([A, B]);
    expect(mine.help.cited.conversations).toBe(2);
    expect(mine.help.cited.sources.map((s) => s.name)).toEqual([
      'base-of-alpha',
      'base-of-bravo',
    ]);
    expect(mine.help.ratings.up).toBe(2);
    // The hand-over the hidden agent made is not theirs to count. The two
    // made to it are, under the name the chat gave it.
    expect(mine.help.handovers).toMatchObject({
      total: 2,
      topPeer: { name: 'A colleague', count: 2 },
    });
    expect(mine.models.items.map((m) => m.model).sort()).toEqual([
      'model-of-alpha',
      'model-of-bravo',
    ]);
    // What the summaries say (CLEAN-270): two conversations of theirs, and
    // nothing the hidden agent's said. Not its outcome in a count, not the
    // subject it was about, not the question asked of it.
    expect(mine.summaries).toMatchObject({ enabled: true, summarised: 2 });
    expect(mine.outcome).toMatchObject({ open: 2, notSummarised: 0 });
    expect(mine.topics.map((t) => t.label).sort()).toEqual([
      'Subject of alpha',
      'Subject of bravo',
    ]);
    expect(mine.openQuestions.items.map((q) => q.agentId).sort()).toEqual([
      A,
      B,
    ]);
    const text = JSON.stringify(mine);
    expect(text).not.toContain(HIDDEN_BASE);
    expect(text).not.toContain(HIDDEN_MODEL);
    expect(text).not.toContain(`asked-of-${HIDDEN_NAME}`);
    expect(text).not.toContain(`Subject of ${HIDDEN_NAME}`);

    // The Owner reaches all three, and the same history shows whole.
    const whole = await statsOf(asOwner());
    expect(whole.summaries.summarised).toBe(3);
    expect(whole.openQuestions.items.map((q) => q.question)).toContain(
      `asked-of-${HIDDEN_NAME}`,
    );
    expect(whole.board.conversations.value).toBe(3);
    expect(whole.board.messages.value).toBe(13);
    expect(whole.board.agents).toEqual({ value: 3, reachable: 3 });
    expect(whole.agents[0].agentId).toBe(HIDDEN);
    expect(whole.help.cited.sources[0].name).toBe(HIDDEN_BASE);
    expect(whole.help.handovers).toMatchObject({
      total: 3,
      topPeer: { name: HIDDEN_NAME, count: 2 },
    });
    expect(whole.models.items[0].model).toBe(HIDDEN_MODEL);
  });

  it('get_installation_stats: the hidden agent is in no list and no total of the installation’s statistics', async () => {
    interface IStats {
      reach: { limited: boolean; agents: number; ownerOnly: string[] };
      board: {
        tokens: { input: number };
        calls: { value: number };
        cost: { unpriced: string[] };
        people: { value: number };
      };
      daily: { byModel: { model: string; tokens: number }[] }[];
      models: { model: string }[];
      agents: { agentId: string }[];
      health: {
        incidents: { agentName: string }[];
        incidentsTotal: number;
        refusals: { agentId: string; refused: number }[];
      };
      quality: {
        agentId: string;
        conversations: number;
        rated: number;
        open: number;
        summarised: number;
      }[];
      channels: { channel: string; conversations: number }[];
      summaries: { enabled: boolean };
    }
    const statsOf = async (req: Request) =>
      JSON.parse(await said(() => LISTS.get_installation_stats(req))) as IStats;
    const dailyTokens = (stats: IStats) =>
      stats.daily
        .flatMap((day) => day.byModel)
        .reduce((sum, model) => sum + model.tokens, 0);

    const mine = await statsOf(asAdmin());
    expect(mine.reach).toEqual({ limited: true, agents: 2, ownerOnly: [] });
    expect(mine.board.tokens.input).toBe(2_000_000);
    expect(mine.board.calls.value).toBe(20);
    expect(mine.board.cost.unpriced).toEqual([]);
    expect(mine.board.people.value).toBe(2);
    expect(dailyTokens(mine)).toBe(2_000_000);
    expect(mine.models.map((m) => m.model)).toEqual(['claude-sonnet-4-6']);
    expect(mine.agents.map((a) => a.agentId).sort()).toEqual([A, B]);
    expect(mine.health.incidents.map((i) => i.agentName).sort()).toEqual([
      'alpha',
      'bravo',
    ]);
    expect(mine.health.incidentsTotal).toBe(2);
    expect(mine.health.refusals.map((r) => r.agentId).sort()).toEqual([A, B]);
    expect(mine.quality.map((q) => q.agentId).sort()).toEqual([A, B]);
    // The share left open (CLEAN-270): of the reached agents' conversations.
    expect(mine.summaries).toEqual({ enabled: true });
    expect(mine.quality.map((q) => [q.summarised, q.open])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    expect(mine.channels).toEqual([{ channel: 'console', conversations: 2 }]);
    const text = JSON.stringify(mine);
    // What a visitor asked is theirs: a reached agent's or not, it is in
    // no installation answer.
    expect(text).not.toContain('a-visitor-asked-');
    expect(text).not.toContain(HIDDEN_MODEL);
    expect(text).not.toContain(`reason-for-${HIDDEN_NAME}`);
    // And nobody is named, reached agent or not: people are a number.
    expect(text).not.toContain('visitor-of-');

    // The Owner reaches all three, and the same installation shows whole.
    const whole = await statsOf(asOwner());
    expect(whole.reach).toEqual({
      limited: false,
      agents: 3,
      ownerOnly: [],
    });
    expect(whole.board.tokens.input).toBe(11_000_000);
    expect(whole.board.calls.value).toBe(110);
    expect(whole.board.cost.unpriced).toEqual([HIDDEN_MODEL]);
    expect(whole.board.people.value).toBe(3);
    expect(dailyTokens(whole)).toBe(11_000_000);
    expect(whole.agents.map((a) => a.agentId).sort()).toEqual([A, B, HIDDEN]);
    expect(whole.health.incidentsTotal).toBe(3);
    expect(whole.health.refusals[0]).toEqual({
      agentId: HIDDEN,
      name: HIDDEN_NAME,
      refused: 70,
    });
    expect(whole.quality.map((q) => q.agentId).sort()).toEqual([A, B, HIDDEN]);
    expect(whole.quality.reduce((sum, q) => sum + q.open, 0)).toBe(3);
    // Not for the Owner either: an installation view counts, it does not quote.
    expect(JSON.stringify(whole)).not.toContain('a-visitor-asked-');
    expect(whole.channels).toEqual([
      { channel: 'console', conversations: 2 },
      { channel: 'telegram', conversations: 1 },
    ]);
  });

  it('get_installation_stats: the Ranch admin agent answering a User is refused, whatever its token carries', async () => {
    const refused = await said(() =>
      LISTS.get_installation_stats(forPerson(USER)),
    );

    expect(refused).toMatch(/^threw: /);
    expect(refused).toContain('operator role');
    expect(refused).not.toContain(A);
  });

  it('list_paddock_scenarios keeps the scenarios of templates', async () => {
    const mine = await said(() => LISTS.list_paddock_scenarios(asAdmin()));
    expect(mine).toContain('scenario-of-template');
  });

  it('lists paged in the database are asked for the reached agents only', async () => {
    const scope = { in: [A, B] };
    await chatTool.listChats({}, null, asAdmin());
    expect(
      (chats as unknown as { list: jest.Mock }).list,
    ).toHaveBeenLastCalledWith(expect.objectContaining({ agentScope: scope }));

    // A count over conversations is a reading of them (CLEAN-270): the
    // topics are counted over the reached agents only, and the Owner's over
    // every agent.
    const counted = (chatTopics as unknown as { listWithCounts: jest.Mock })
      .listWithCounts;
    await chatTool.listChatTopics({}, null, asAdmin());
    expect(counted).toHaveBeenLastCalledWith(scope);
    await chatTool.listChatTopics({}, null, asOwner());
    expect(counted).toHaveBeenLastCalledWith(undefined);

    const spies = events as unknown as {
      listEvents: jest.Mock;
      listIncidents: jest.Mock;
    };
    await eventTool.listAgentEvents({}, null, asAdmin());
    expect(spies.listEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ agentScope: scope }),
    );
    await eventTool.listAgentIncidents({}, null, asAdmin());
    expect(spies.listIncidents).toHaveBeenLastCalledWith(
      expect.objectContaining({ agentScope: scope }),
    );
    // The Owner's lists are not narrowed.
    await eventTool.listAgentEvents({}, null, asOwner());
    expect(spies.listEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ agentScope: undefined }),
    );
  });
});

describe('the same tools for an agent the Admin does reach', () => {
  it('get_agent answers', async () => {
    const mine = await said(() => rancher.getAgent({ id: A }, null, asAdmin()));
    expect(mine).toContain('alpha');
    expect(mine).not.toMatch(/not found/i);
  });

  it('a manage tool gets past the lists to its service', async () => {
    // `never('secrets')` is what answers: the lists let the call through.
    await expect(
      secrets.listAgentSecrets({ agentId: A }, null, asAdmin()),
    ).rejects.toThrow('secrets.list was reached');
  });
});

/**
 * `get_rancher_status` names the Ranch admin agent by its flag, not by an
 * id. It answers the setup state to every operator, and the agent itself
 * only as that caller may read it.
 */
describe('get_rancher_status, when the Ranch admin agent is the hidden one', () => {
  const ranchAgent = { ...AGENTS[2], isAdmin: true };
  const statusTool = new RancherTool(
    agents,
    never('agentDeploy'),
    never('templates'),
    never('templateFiles'),
    never('llms'),
    never('skills'),
    never('settings'),
    never('usage'),
    never('files'),
    only('rancher', {
      getStatus: () =>
        Promise.resolve({
          hasLlm: true,
          hasS3: true,
          template: null,
          admin: ranchAgent,
          local: false,
          // The hidden agent's own model: part of what must not be told.
          rancherLlm: {
            id: 'llm-hidden',
            provider: 'claude',
            model: 'model-x',
            label: null,
          },
          templateSeeded: false,
        }),
    }),
    permission,
    access,
    pins,
  );
  const statusAs = (req: Request) =>
    said(() => statusTool.getRancherStatus({}, null, req));

  it('a limited Admin is told the setup state and nothing that identifies the agent', async () => {
    const mine = await statusAs(asAdmin());
    expect(JSON.parse(mine)).toEqual({
      hasLlm: true,
      hasS3: true,
      template: null,
      hasAdmin: true,
      admin: null,
      // What first-run setup reads (RANCH-31). The model of an agent this
      // caller may not manage is kept back with the rest of it.
      local: false,
      rancherLlm: null,
      templateSeeded: false,
    });
    expect(mine).not.toContain(HIDDEN);
    expect(mine).not.toContain(HIDDEN_NAME);
    expect(mine).not.toContain('llm-hidden');
  });

  it('the Owner gets the agent whole', async () => {
    const whole = await statusAs(asOwner());
    expect(whole).toContain(HIDDEN);
    expect(whole).toContain(`config-of-${HIDDEN_NAME}`);
  });

  it('an Admin who reaches it gets it without its configuration', async () => {
    const reaching = { id: 'user-admin2', role: UserRoleTypes.Admin };
    const text = await statusAs(forPerson(reaching));
    expect(text).toContain(HIDDEN_NAME);
    expect(text).not.toContain(`config-of-${HIDDEN_NAME}`);
    expect(text).not.toContain('llm-1');
  });
});

// CLEAN-240: the assistant is not an entry in the lists. Whether the limited
// Admin has it is its own switch, and the tools follow the switch the same
// way they follow the lists. Here the hidden agent plays the assistant.
describe('the assistant among the tools of a limited Admin (CLEAN-240)', () => {
  const asAssistant = (enabled: boolean) =>
    access.attachAssistant({
      assistantId: () => Promise.resolve(HIDDEN),
      forPerson: () => Promise.resolve({ id: HIDDEN, enabled }),
    });
  // The other suites in this file run with no assistant on the installation.
  afterEach(() =>
    access.attachAssistant({
      assistantId: () => Promise.resolve(null),
      forPerson: () => Promise.resolve(null),
    }),
  );

  it('switched on, it is listed and found, though no list names it', async () => {
    asAssistant(true);
    const listed = await said(() => LISTS.list_agents(asAdmin()));
    expect(listed).toContain(HIDDEN);
    expect(listed).toContain(A);
    const one = await said(() =>
      rancher.getAgent({ id: HIDDEN }, null, asAdmin()),
    );
    expect(one).not.toMatch(/not found/i);
  });

  it('switched off, it is an agent that does not exist', async () => {
    asAssistant(false);
    const listed = await said(() => LISTS.list_agents(asAdmin()));
    expect(listed).not.toContain(HIDDEN);
    expect(listed).not.toContain(HIDDEN_NAME);
    const one = await said(() =>
      rancher.getAgent({ id: HIDDEN }, null, asAdmin()),
    );
    expect(one).toMatch(/not found/i);
    expect(one).not.toContain(HIDDEN_NAME);
  });

  it('the Owner has it either way', async () => {
    asAssistant(false);
    expect(await said(() => LISTS.list_agents(asOwner()))).toContain(HIDDEN);
  });
});
