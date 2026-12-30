/**
 * FR-004 (CLEAN-109): no tool result carries a secret. Every tool that takes
 * or lists a credential is called with a sentinel in every secret-shaped
 * position — as an argument AND as a field of every row the mocked gateways
 * hand back — and the sentinel must not come out in the result text. The
 * single exception is create_api_key, which returns the plaintext key once
 * (research R6) and says so.
 *
 * The gateways are proxies that answer any method with a row (or a list of
 * rows) full of secrets, so a tool that forgets to strip cannot pass by
 * happening to call a method the harness did not anticipate.
 *
 * CLEAN-275 made a stored secret write-only for everybody, the Owner
 * included: the read tools (an agent's env, its channels, the settings, the
 * servers, the credentials, the GitHub check) are called at the end with a
 * sentinel in every stored secret, by an operator agent and by the Owner in
 * person, and each must still answer (the flag that says a value is set)
 * without it. A value that travels base64-encoded (MCP_SERVERS_B64) is
 * decoded before it is searched.
 */
import type { Request } from 'express';
import { UserRoleTypes } from '#/user/user/domain';
import { LlmTool } from '#/llm/llm.tool';
import { McpServerTool } from '#/mcpServer/mcpServer.tool';
import { McpServerService } from '#/mcpServer/domain';
import { outsideAddressServiceFor } from '#/setup/outsideAddress';
import { SecretTool } from '#/agent/secret/secret.tool';
import { UserTool } from '#/user/user/user.tool';
import { IntegrationTool } from '#/integration/integration.tool';
import { ApiKeyTool, KEY_SHOWN_ONCE } from '#/user/apiKey/apiKey.tool';
import { RancherTool } from '#/rancher/rancher.tool';
import { AgentEventTool } from '#/agent/event/agentEvent.tool';
import { BrowserTool } from '#/browser/browser.tool';
import { asPerson, asTrustedAgent } from '#/mcp/testing';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';
import { openAccess } from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { sessionHarness } from '#/user/session/domain/__fixtures__/sessions';
import type { IAgentPinGateway } from '#/agent/pin/domain/agentPin.gateway';
import { AgentAdminTool } from '#/agent/agent/agentAdmin.tool';
import { AgentChannelTool } from '#/agent/agentChannel/agentChannel.tool';
import { AnswerRuleService } from '#/agent/agentChannel/domain/answerRule.service';
import { ChannelCheckService } from '#/agent/agentChannel/domain/channelCheck.service';
import { ChannelConnectService } from '#/agent/agentChannel/domain/channelConnect.service';
import { ChannelStateService } from '#/agent/agentChannel/domain/channelState.service';
import { SettingTool } from '#/setting/setting.tool';
import { GithubTokenTool } from '#/setting/githubToken.tool';
import { GithubTokenCheckService } from '#/setting/domain/githubTokenCheck.service';
import { TemplateAdminTool } from '#/agent/template/templateAdmin.tool';
import { TemplateGateway } from '#/agent/template/data/template.gateway';
import { TemplateMapper } from '#/agent/template/data/template.mapper';

const SENTINEL = 'SENTINEL-SECRET-7f3a';

/**
 * A bot token of the shape Telegram issues (RANCH-126: a save checks it),
 * with the sentinel inside it, so the search for the sentinel finds the
 * token wherever it comes out.
 */
const BOT_TOKEN = `123456789:${SENTINEL}-AAAAAAAAAAAAAA`;

const row = () => ({
  id: 'row-1',
  agentId: 'agent-1',
  name: 'Row',
  title: 'Row',
  email: 'row@example.com',
  provider: 'anthropic',
  model: 'claude',
  url: 'https://example.com/mcp',
  transport: 'streamableHttp',
  authType: 'bearer',
  status: 'active',
  role: 'user',
  enabled: true,
  builtIn: false,
  templateIds: [],
  scopes: [],
  group: 'integrations',
  valueType: 'string',
  // every secret-shaped field the product has
  apiKey: SENTINEL,
  authValue: SENTINEL,
  oauthClientId: SENTINEL,
  password: SENTINEL,
  passwordHash: SENTINEL,
  secret: SENTINEL,
  token: SENTINEL,
  cookies: SENTINEL,
  keyHash: SENTINEL,
  createdAt: new Date('2026-09-22T00:00:00Z'),
  updatedAt: new Date('2026-09-22T00:00:00Z'),
});

const LIST_LIKE =
  /^(findAll|findMany|list|findRecent|findByGroup|findDependent|findByTemplate|findExisting|findForAgent|getAll)/;

/** A gateway that answers anything with secret-laden rows. */
function leakyGateway(overrides: Record<string, unknown> = {}) {
  const calls: Record<string, jest.Mock> = {};
  return new Proxy(overrides, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'then') return undefined;
      if (!calls[prop]) {
        calls[prop] = jest.fn(async () =>
          LIST_LIKE.test(prop) ? [row(), row()] : row(),
        );
      }
      return calls[prop];
    },
  });
}

/** Nobody pinned anything: pins carry no secret, so a plain stub will do. */
const noPins = () =>
  ({
    pin: jest.fn().mockResolvedValue(true),
    unpin: jest.fn().mockResolvedValue(true),
    pinnedIds: jest.fn().mockResolvedValue(new Set()),
    removeUser: jest.fn().mockResolvedValue(undefined),
  }) as unknown as IAgentPinGateway;

const request = (roles: UserRoleTypes[]): Request =>
  ({ user: { sub: 'agent:admin', email: '', roles } }) as unknown as Request;
const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));

/** Every plausible argument name, secrets everywhere they could go. */
const args = {
  id: 'row-1',
  agentId: 'agent-1',
  userId: 'agent:admin',
  serverId: 'row-1',
  name: 'Row',
  key: 'API_KEY',
  value: SENTINEL,
  apiKey: SENTINEL,
  authValue: SENTINEL,
  password: SENTINEL,
  secret: SENTINEL,
  token: SENTINEL,
  webhookUrl: SENTINEL,
  store: { API_KEY: SENTINEL },
  provider: 'anthropic',
  model: 'claude',
  url: 'https://example.com/mcp',
  transport: 'streamableHttp' as const,
  authType: 'bearer' as const,
  email: 'row@example.com',
  role: 'user',
  service: 'github',
  accountKey: 'main',
  label: 'Main',
  confirm: true,
};

type Result = { content: { text: string }[]; isError?: boolean };
const textOf = (r: Result) => r.content.map((c) => c.text).join('\n');

const BASE64 = /^[A-Za-z0-9+/]{16,}={0,2}$/;

/** The JSON paths at which the sentinel sits — the failure message names them. */
function leakPaths(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text.includes(SENTINEL) ? ['<text>'] : [];
  }
  const out: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (v === SENTINEL) out.push(path || '<root>');
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v))
        walk(x, path ? `${path}.${k}` : k);
    } else if (typeof v === 'string' && v.includes(SENTINEL))
      out.push(`${path}(substring)`);
    else if (typeof v === 'string' && BASE64.test(v)) {
      // A value sent encoded (MCP_SERVERS_B64) is searched decoded.
      if (Buffer.from(v, 'base64').toString('utf8').includes(SENTINEL))
        out.push(`${path}(base64)`);
    }
  };
  walk(parsed, '');
  return out;
}

interface Case {
  name: string;
  run: () => Promise<Result>;
}

function cases(): Case[] {
  const llm = new LlmTool(
    leakyGateway() as never,
    leakyGateway({
      check: jest.fn(async () => ({ ok: false, error: `bad key ${SENTINEL}` })),
    }) as never,
    { get: () => leakyGateway() } as never,
  );
  const mcpGateway = leakyGateway();
  const mcp = new McpServerTool(
    mcpGateway as never,
    new McpServerService(mcpGateway as never, outsideAddressServiceFor({})),
  );
  const secret = new SecretTool(
    leakyGateway() as never,
    leakyGateway({
      list: jest.fn(async () => [{ name: 'API_KEY', value: SENTINEL }]),
      set: jest.fn(async () => undefined),
      replaceAll: jest.fn(async () => undefined),
      delete: jest.fn(async () => undefined),
    }) as never,
    permissionOver(leakyGateway()),
  );
  const user = new UserTool(
    leakyGateway() as never,
    openAccess(),
    noPins(),
    sessionHarness().service,
  );
  const integration = new IntegrationTool(leakyGateway() as never);
  const apiKey = new ApiKeyTool(
    leakyGateway() as never,
    leakyGateway() as never,
  );
  const rancher = new RancherTool(
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway({
      findAll: jest.fn(async () => [
        {
          group: 'integrations',
          name: 'bridle_api_key',
          value: SENTINEL,
          valueType: 'string',
        },
        {
          group: 'integrations',
          name: 'ranch_api_url',
          value: 'https://api',
          valueType: 'string',
        },
      ]),
      findByGroup: jest.fn(async () => [
        {
          group: 'integrations',
          name: 'bridle_api_key',
          value: SENTINEL,
          valueType: 'string',
        },
      ]),
    }) as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    permissionOver(leakyGateway()),
    openAccess(),
    noPins(),
  );

  // Rows that also carry the one secret this slice has — the destination's
  // address — in the shapes the event services return.
  const eventRow = () => ({
    ...row(),
    webhookUrl: SENTINEL,
    botToken: BOT_TOKEN,
  });
  const agentEvent = new AgentEventTool(
    leakyGateway({
      listEvents: jest.fn(async () => ({
        items: [eventRow()],
        nextCursor: null,
      })),
      listIncidents: jest.fn(async () => ({
        items: [{ ...eventRow(), notifications: [eventRow()], witnesses: [] }],
        nextCursor: null,
      })),
    }) as never,
    leakyGateway({
      view: jest.fn(async () => ({ ...eventRow(), configured: true })),
      save: jest.fn(async () => ({ ...eventRow(), configured: true })),
      sendTest: jest.fn(async () => ({ delivered: false, error: 'refused' })),
    }) as never,
    leakyGateway() as never,
    openAccess(),
  );

  const call = (fn: (...a: never[]) => Promise<unknown>) => () =>
    fn(args as never, null as never, operator() as never) as Promise<Result>;

  // The browser tools act for a person, never for the agent itself, so they
  // are called the way a person's turn calls them. Their secret is the
  // pool's shared token, which travels inside the control address the
  // gateway answers an open and a reset with (RANCH-79).
  const browser = browserTool();
  const personCall = (fn: (...a: never[]) => Promise<unknown>) => () =>
    fn(args as never, null as never, aPerson() as never) as Promise<Result>;

  return [
    { name: 'get_llm', run: call(llm.getLlm.bind(llm)) },
    { name: 'create_llm', run: call(llm.createLlm.bind(llm)) },
    { name: 'update_llm', run: call(llm.updateLlm.bind(llm)) },
    { name: 'health_check_llm', run: call(llm.healthCheckLlm.bind(llm)) },
    { name: 'llm_usage', run: call(llm.llmUsage.bind(llm)) },
    { name: 'list_llms', run: call(rancher.listLlms.bind(rancher)) },
    { name: 'list_mcp_servers', run: call(mcp.listMcpServers.bind(mcp)) },
    { name: 'get_mcp_server', run: call(mcp.getMcpServer.bind(mcp)) },
    { name: 'register_mcp_server', run: call(mcp.registerMcpServer.bind(mcp)) },
    { name: 'update_mcp_server', run: call(mcp.updateMcpServer.bind(mcp)) },
    {
      name: 'list_agent_secrets',
      run: call(secret.listAgentSecrets.bind(secret)),
    },
    { name: 'set_agent_secret', run: call(secret.setAgentSecret.bind(secret)) },
    {
      name: 'replace_agent_secrets',
      run: call(secret.replaceAgentSecrets.bind(secret)),
    },
    { name: 'list_users', run: call(user.listUsers.bind(user)) },
    { name: 'get_user', run: call(user.getUser.bind(user)) },
    { name: 'create_user', run: call(user.createUser.bind(user)) },
    { name: 'update_user', run: call(user.updateUser.bind(user)) },
    {
      name: 'list_integration_accounts',
      run: call(integration.listIntegrationAccounts.bind(integration)),
    },
    {
      name: 'create_integration_account',
      run: call(integration.createIntegrationAccount.bind(integration)),
    },
    { name: 'list_api_keys', run: call(apiKey.listApiKeys.bind(apiKey)) },
    { name: 'list_settings', run: call(rancher.listSettings.bind(rancher)) },
    {
      name: 'list_agent_events',
      run: call(agentEvent.listAgentEvents.bind(agentEvent)),
    },
    {
      name: 'list_agent_incidents',
      run: call(agentEvent.listAgentIncidents.bind(agentEvent)),
    },
    {
      name: 'get_notification_destination',
      run: call(agentEvent.getNotificationDestination.bind(agentEvent)),
    },
    {
      name: 'set_notification_destination',
      run: call(agentEvent.setNotificationDestination.bind(agentEvent)),
    },
    {
      name: 'send_test_notification',
      run: call(agentEvent.sendTestNotification.bind(agentEvent)),
    },
    {
      name: 'remove_notification_destination',
      run: call(agentEvent.removeNotificationDestination.bind(agentEvent)),
    },
    {
      name: 'browser_session_open',
      run: personCall(browser.open.bind(browser)),
    },
    {
      name: 'browser_session_reset',
      run: personCall(browser.reset.bind(browser)),
    },
  ];
}

/** A signed-in person talking to a plain agent: who the browser tools serve. */
const aPerson = () =>
  asPerson(request([UserRoleTypes.Agent]), UserRoleTypes.User, 'user-1');

/** The view link a person may be handed; it carries no pool token. */
const VIEW_LINK = 'https://pool.example.com/live?id=row-1&token=view-only';

/**
 * The gateway as it really answers an open and a reset: the session, the
 * view link, and the control address with the pool's token in its query.
 */
function browserTool(): BrowserTool {
  const connection = () => ({
    // A session row as the mapper builds it: it has no secret of its own.
    session: {
      id: 'row-1',
      userId: 'user-1',
      accountKey: 'main',
      status: 'active',
      lastUsedAt: new Date('2026-09-22T00:00:00Z'),
      createdAt: new Date('2026-09-22T00:00:00Z'),
      updatedAt: new Date('2026-09-22T00:00:00Z'),
    },
    cdpUrl: `ws://pool.internal:3000/chromium?token=${SENTINEL}&launch=%7B%7D`,
    vncUrl: VIEW_LINK,
  });
  return new BrowserTool(
    leakyGateway({
      openSession: jest.fn(async () => connection()),
      resetSession: jest.fn(async () => connection()),
    }) as never,
  );
}

describe('tool results never carry a secret (FR-004)', () => {
  for (const c of cases()) {
    it(`${c.name} keeps the sentinel out of its result`, async () => {
      let result: Result;
      try {
        result = await c.run();
      } catch (e) {
        // A refusal thrown as an exception carries no row, so it cannot leak;
        // but a thrown error message must not carry the sentinel either.
        expect(String((e as Error).message)).not.toContain(SENTINEL);
        return;
      }
      expect(leakPaths(textOf(result))).toEqual([]);
    });
  }

  it('the browser tools answer a person, and with the view link alone (RANCH-79)', async () => {
    // The loop above lets a thrown refusal pass, so say here that these two
    // do answer: a pin that only ever saw a refusal would hold nothing.
    const browser = browserTool();
    const results = [
      await browser.open(
        { accountKey: 'main' },
        null as never,
        aPerson() as never,
      ),
      await browser.reset(
        { sessionId: 'row-1', confirm: true },
        null as never,
        aPerson() as never,
      ),
    ] as Result[];
    for (const result of results) {
      const text = textOf(result);
      expect(result.isError).toBeUndefined();
      expect(text).toContain(VIEW_LINK);
      expect(text).not.toContain('cdpUrl');
      expect(text).not.toContain(SENTINEL);
    }
  });

  it('create_api_key is the one tool that returns a key, once, and says so', async () => {
    const apiKey = new ApiKeyTool(
      leakyGateway() as never,
      leakyGateway({
        issue: jest.fn(async () => ({
          apiKey: {
            id: 'k-1',
            name: 'ci',
            prefix: 'rk_ab',
            scopes: [],
            keyHash: SENTINEL,
            createdBy: 'agent:admin',
            createdAt: new Date('2026-09-22T00:00:00Z'),
            lastUsedAt: null,
            expiresAt: null,
          },
          key: 'rk_ab_PLAINTEXT_ONCE',
        })),
      }) as never,
    );
    const text = textOf(
      (await apiKey.createApiKey(
        { name: 'ci', scopes: [] } as never,
        null as never,
        operator() as never,
      )) as Result,
    );
    expect(text).toContain('rk_ab_PLAINTEXT_ONCE');
    expect(text).toContain(KEY_SHOWN_ONCE);
  });
});

// ── CLEAN-275: the read tools, by an operator and by the Owner ──────────

const b64 = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64');

/** A setting row: the key it was asked for, holding the sentinel. */
const settingRow = (
  group: string,
  name: string,
  value: unknown = SENTINEL,
) => ({
  id: `${group}.${name}`,
  group,
  name,
  value,
  valueType: 'string',
  createdAt: new Date('2026-09-22T00:00:00Z'),
  updatedAt: new Date('2026-09-22T00:00:00Z'),
});

/** Every row this gateway answers holds the sentinel as its value. */
function settingsGateway() {
  const all = () => [
    settingRow('integrations', 'bridle_api_key'),
    settingRow('integrations', 'github_pat'),
    settingRow('integrations', 'aws_access_key_id'),
    // Not catalogued: production has rows nobody filed.
    settingRow('integrations', 'anthropic_api_key'),
    settingRow('integrations', 's3_bucket', 'ranch-data'),
  ];
  return leakyGateway({
    findAll: jest.fn(async () => all()),
    findByGroup: jest.fn(async () => all()),
    findByKey: jest.fn(async (group: string, name: string) =>
      settingRow(group, name),
    ),
    writeBy: jest.fn(async (group: string, name: string) =>
      settingRow(group, name),
    ),
    upsert: jest.fn(async (group: string, name: string) =>
      settingRow(group, name),
    ),
  });
}

/** What the pod of agent-1 would be started with: secrets everywhere. */
const ENV = [
  { name: 'AGENT_ID', value: 'agent-1' },
  { name: 'LLM_API_KEY', value: SENTINEL },
  { name: 'LLM_AUX_API_KEY', value: SENTINEL },
  { name: 'BRIDLE_API_KEY', value: SENTINEL },
  { name: 'AWS_ACCESS_KEY_ID', value: SENTINEL },
  { name: 'AWS_SECRET_ACCESS_KEY', value: SENTINEL },
  { name: 'TELEGRAM_BOT_TOKEN', value: BOT_TOKEN },
  { name: 'RANCH_API_TOKEN', value: SENTINEL },
  // A name added tomorrow and filed nowhere: withheld by default.
  { name: 'SOMETHING_NEW', value: SENTINEL },
  {
    name: 'MCP_SERVERS_B64',
    value: b64([
      {
        id: 'mcp-1',
        name: 'Tools',
        transport: 'streamableHttp',
        url: 'https://example.com/mcp',
        authType: 'bearer',
        authValue: SENTINEL,
        headers: { Authorization: SENTINEL },
      },
    ]),
  },
];

const telegram = () => ({
  type: 'telegram' as const,
  config: { botToken: BOT_TOKEN, botName: 'docs_helper_bot', adminIds: '42' },
});

/** What Telegram answers about a bot token, as fetch would hand it over. */
const TELEGRAM_API = 'https://api.telegram.org/';
const telegramApi = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status });
const telegramAccepts = (address: string) =>
  telegramApi(200, {
    ok: true,
    result: address.endsWith('/getMe')
      ? { id: 123456789, is_bot: true, username: 'docs_helper_bot' }
      : { url: '' },
  });

/** What GitHub answers, as fetch would hand it over. */
const github = (status: number, body: object) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-oauth-scopes': 'repo, read:packages',
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '4999',
      'x-ratelimit-reset': '1758000000',
    },
  });

interface ReadCase {
  name: string;
  /** Something only a real answer has: a refusal cannot pass for one. */
  answers: string;
  run: (httpRequest: Request) => Promise<Result>;
}

function readCases(): ReadCase[] {
  const llm = new LlmTool(
    leakyGateway() as never,
    leakyGateway() as never,
    { get: () => leakyGateway() } as never,
  );
  const mcpGateway = leakyGateway();
  const mcp = new McpServerTool(
    mcpGateway as never,
    new McpServerService(mcpGateway as never, outsideAddressServiceFor({})),
  );
  const settings = settingsGateway();
  const rancher = new RancherTool(
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    settings as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    permissionOver(leakyGateway()),
    openAccess(),
    noPins(),
  );
  const setting = new SettingTool(settings as never, leakyGateway() as never);
  const githubToken = new GithubTokenTool(
    new GithubTokenCheckService(settings as never),
  );
  const agents = {
    findById: jest.fn(async () => ({
      ...row(),
      id: 'agent-1',
      name: 'Support Bot',
      templateId: 'tpl-1',
      isAdmin: false,
      // As the mapper gives it: a list, empty for a runtime that named nothing.
      runtimeCapabilities: [],
    })),
  };
  const admin = new AgentAdminTool(
    agents as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway({ previewAgentEnv: jest.fn(async () => ENV) }) as never,
    leakyGateway() as never,
    leakyGateway() as never,
    permissionOver(agents),
    openAccess(),
    noPins(),
    { detail: () => null } as never,
  );
  // The real services over a store that leaks (RANCH-126): the token goes
  // to Telegram in an address, and must come back in no answer.
  const channelStore = leakyGateway({
    getForAgent: jest.fn(async () => [telegram()]),
    setForAgent: jest.fn(async () => [telegram()]),
    getStored: jest.fn(async () => ({ telegram: telegram().config })),
    // Who the agent answers is no row: no store yet, and no choice waits.
    getAccessStore: jest.fn(async () => null),
    getChosenRule: jest.fn(async () => null),
  });
  const channelCheck = new ChannelCheckService({ add: jest.fn() } as never);
  const answerRule = new AnswerRuleService(
    channelStore as never,
    { getState: jest.fn(async () => ({ active: false })) } as never,
  );
  const channels = new AgentChannelTool(
    channelStore as never,
    agents as never,
    permissionOver(agents),
    new ChannelConnectService(
      channelStore as never,
      channelCheck,
      // The hub, told after a save: no runtime is on it here.
      { notifyChannelsSaved: jest.fn(() => false) } as never,
    ),
    new ChannelStateService(channelStore as never, channelCheck, answerRule),
    answerRule,
  );

  const callWith =
    (fn: (...a: never[]) => Promise<unknown>, extra: object = {}) =>
    (httpRequest: Request) =>
      fn(
        { ...args, ...extra } as never,
        null as never,
        httpRequest as never,
      ) as Promise<Result>;

  return [
    {
      name: 'get_agent_env',
      answers: '"withheld": true',
      run: callWith(admin.getAgentEnv.bind(admin)),
    },
    {
      name: 'get_agent_channels',
      answers: '"botTokenSet": true',
      run: callWith(channels.getAgentChannels.bind(channels)),
    },
    {
      name: 'check_agent_channels',
      answers: '"state": "connected"',
      run: callWith(channels.checkAgentChannels.bind(channels)),
    },
    {
      name: 'set_agent_channels',
      answers: '"botTokenSet": true',
      run: callWith(channels.setAgentChannels.bind(channels), {
        channels: [
          { type: 'telegram', config: { botToken: BOT_TOKEN, adminIds: '42' } },
        ],
      }),
    },
    {
      name: 'list_settings',
      answers: 'anthropic_api_key',
      run: callWith(rancher.listSettings.bind(rancher), { group: undefined }),
    },
    {
      name: 'get_setting of a secret',
      answers: '"set": true',
      run: callWith(setting.getSetting.bind(setting), {
        group: 'integrations',
        name: 'bridle_api_key',
      }),
    },
    {
      name: 'get_setting of a key nobody catalogued',
      answers: '"set": true',
      run: callWith(setting.getSetting.bind(setting), {
        group: 'integrations',
        name: 'anthropic_api_key',
      }),
    },
    {
      name: 'upsert_setting of a secret',
      answers: '"set": true',
      run: callWith(rancher.upsertSetting.bind(rancher), {
        group: 'integrations',
        name: 'github_pat',
        value: SENTINEL,
      }),
    },
    {
      name: 'upsert_setting of a key nobody catalogued',
      answers: '"set": true',
      run: callWith(rancher.upsertSetting.bind(rancher), {
        group: 'integrations',
        name: 'anthropic_api_key',
        value: SENTINEL,
      }),
    },
    {
      name: 'list_mcp_servers',
      answers: '"authValueSet": true',
      run: callWith(mcp.listMcpServers.bind(mcp)),
    },
    {
      name: 'get_mcp_server',
      answers: '"authValueSet": true',
      run: callWith(mcp.getMcpServer.bind(mcp)),
    },
    {
      name: 'list_llms',
      answers: '"apiKeySet": true',
      run: callWith(rancher.listLlms.bind(rancher)),
    },
    {
      name: 'get_llm',
      answers: '"apiKeySet": true',
      run: callWith(llm.getLlm.bind(llm)),
    },
    {
      name: 'check_github_token',
      answers: '"login": "octo"',
      run: callWith(githubToken.checkGithubToken.bind(githubToken)),
    },
  ];
}

const ownerInPerson = () =>
  asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.Owner, 'owner');

describe('the read tools never return a stored secret, to anybody (CLEAN-275)', () => {
  let fetchSpy: jest.SpyInstance;
  beforeEach(() => {
    fetchSpy = jest
      .spyOn(global, 'fetch')
      // Both checks call fetch with the address as text.
      .mockImplementation((input) =>
        Promise.resolve(
          (input as string).startsWith(TELEGRAM_API)
            ? telegramAccepts(input as string)
            : github(200, { login: 'octo', name: 'Octo', type: 'User' }),
        ),
      );
  });
  afterEach(() => fetchSpy.mockRestore());

  const callers: [string, () => Request][] = [
    ['an operator agent', operator],
    ['the Owner, in person through the assistant', ownerInPerson],
  ];

  for (const [who, caller] of callers) {
    for (const c of readCases()) {
      it(`${c.name}, called by ${who}: answers, without the sentinel`, async () => {
        const text = textOf(await c.run(caller()));
        expect(text).toContain(c.answers);
        expect(leakPaths(text)).toEqual([]);
        // Not encoded either, whatever the field.
        expect(text).not.toContain(Buffer.from(SENTINEL).toString('base64'));
      });
    }
  }

  it('the Owner is answered exactly what an operator agent is', async () => {
    for (const c of readCases()) {
      expect([c.name, textOf(await c.run(ownerInPerson()))]).toEqual([
        c.name,
        textOf(await c.run(operator())),
      ]);
    }
  });

  it('get_agent_env withholds every credential, and a name filed nowhere, by name', async () => {
    const env = JSON.parse(
      textOf(
        await readCases()
          .find((c) => c.name === 'get_agent_env')!
          .run(operator()),
      ),
    ) as { name: string; value: string | null; withheld: boolean }[];
    for (const name of [
      'LLM_API_KEY',
      'LLM_AUX_API_KEY',
      'BRIDLE_API_KEY',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'TELEGRAM_BOT_TOKEN',
      'RANCH_API_TOKEN',
      'SOMETHING_NEW',
    ]) {
      expect(env.find((e) => e.name === name)).toEqual({
        name,
        value: null,
        withheld: true,
      });
    }
    expect(env.find((e) => e.name === 'AGENT_ID')).toEqual({
      name: 'AGENT_ID',
      value: 'agent-1',
      withheld: false,
    });
    const servers = JSON.parse(
      Buffer.from(
        env.find((e) => e.name === 'MCP_SERVERS_B64')!.value!,
        'base64',
      ).toString('utf8'),
    ) as Record<string, unknown>[];
    expect(servers).toEqual([
      expect.objectContaining({ id: 'mcp-1', authValueSet: true }),
    ]);
    expect(servers[0]).not.toHaveProperty('authValue');
    expect(servers[0]).not.toHaveProperty('headers');
  });

  it('check_github_token asks GitHub with the stored token and answers without it', async () => {
    const text = textOf(
      await readCases()
        .find((c) => c.name === 'check_github_token')!
        .run(operator()),
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.github.com/user',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: `Bearer ${SENTINEL}`,
        }) as unknown,
      }),
    );
    expect(text).toContain('"read:packages"');
    expect(text).not.toContain(SENTINEL);
  });

  it('check_github_token: an error that echoes the token is answered without it', async () => {
    const check = readCases().find((c) => c.name === 'check_github_token')!;
    fetchSpy.mockImplementationOnce(() =>
      Promise.resolve(
        github(401, { message: `Bad credentials for ${SENTINEL}` }),
      ),
    );
    const refused = textOf(await check.run(operator()));
    expect(refused).toContain('"status": 401');
    expect(refused).toContain('Bad credentials');
    expect(leakPaths(refused)).toEqual([]);

    fetchSpy.mockImplementationOnce(() =>
      Promise.reject(new Error(`socket closed while sending ${SENTINEL}`)),
    );
    const failed = textOf(await check.run(operator()));
    expect(failed).toContain('socket closed');
    expect(leakPaths(failed)).toEqual([]);
  });

  it('the channel tools ask Telegram with the token in the address, and answer without it whatever comes back (RANCH-126)', async () => {
    const cases = readCases();
    const save = cases.find((c) => c.name === 'set_agent_channels')!;
    const check = cases.find((c) => c.name === 'check_agent_channels')!;
    const address = `${TELEGRAM_API}bot${BOT_TOKEN}/getMe`;

    await save.run(operator());
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toContain(
      address,
    );

    // A refusal that repeats the token it was asked about.
    fetchSpy.mockImplementationOnce(() =>
      Promise.resolve(
        telegramApi(401, {
          ok: false,
          error_code: 401,
          description: `Unauthorized: bot${BOT_TOKEN}`,
        }),
      ),
    );
    const refused = textOf(await save.run(operator()));
    expect(refused).toContain('"code": "CHANNEL_TOKEN_REFUSED"');
    expect(leakPaths(refused)).toEqual([]);

    // A call that failed: the error names the address, and so the token.
    const failure = () =>
      Promise.reject(new TypeError(`fetch failed: ${address}`));
    fetchSpy.mockImplementationOnce(failure);
    const unreachable = textOf(await save.run(operator()));
    expect(unreachable).toContain('"code": "CHANNEL_CHECK_UNREACHABLE"');
    expect(leakPaths(unreachable)).toEqual([]);

    fetchSpy.mockImplementationOnce(failure);
    const unchecked = textOf(await check.run(operator()));
    expect(unchecked).toContain('"state": "unchecked"');
    expect(leakPaths(unchecked)).toEqual([]);
  });
});

/**
 * RANCH-79: a template row keeps the manifest it was installed from, and a
 * manifest may spell a tool server's credential out. No read of a template
 * returns it. The rows here are as an install before this change stored
 * them, with the sentinel wherever a manifest or a repository address could
 * carry one; the template gateway and its mapper are the real ones over a
 * stand-in for the table, because the mapper is where every answer about a
 * template is made (`agent/template/data/template.mapper.ts`).
 */
function templateTools() {
  const stored = () => ({
    id: 'tpl-1',
    name: 'Docs Helper',
    description: 'Answers from the documentation.',
    image: 'registry.example.com/runtime:1',
    defaultConfig: {},
    defaultResources: { cpu: '2000m', memory: '2Gi' },
    paddockConfig: {},
    defaultKnowledgeIds: [],
    exampleQuestions: [],
    useCase: null,
    longDescription: '',
    needs: [],
    sourceUrl: `https://deploy:${SENTINEL}@git.example.com/templates/docs-helper.git`,
    sourceType: 'git',
    manifestJson: {
      apiVersion: 'ranch/v1',
      kind: 'AgentTemplate',
      metadata: { id: 'tpl-1', name: 'Docs Helper', version: '1.0.0' },
      files: { agent: '.agent' },
      mcp: [
        {
          id: 'mcp-tools',
          url: 'https://tools.example.com/mcp',
          authType: 'bearer',
          authValue: SENTINEL,
          config: { token: SENTINEL, region: 'eu' },
        },
      ],
      secrets: [{ name: 'MCP_TOOLS_AUTH', required: true }],
      permissions: { apiKey: SENTINEL },
    },
    version: '1.0.0',
    toolAllowlist: null,
    createdById: null,
    audience: 'users',
    llmCredentialId: null,
    skills: [],
    mcpServers: [],
    createdAt: new Date('2026-09-22T00:00:00Z'),
    updatedAt: new Date('2026-09-22T00:00:00Z'),
  });
  const table = {
    findMany: jest.fn(async () => [stored(), stored()]),
    findUnique: jest.fn(async () => stored()),
    update: jest.fn(async () => stored()),
    create: jest.fn(async () => stored()),
  };
  const templates = new TemplateGateway(
    { template: table } as never,
    new TemplateMapper(),
    leakyGateway() as never,
  );
  const rancher = new RancherTool(
    leakyGateway() as never,
    leakyGateway() as never,
    templates,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    leakyGateway() as never,
    permissionOver(leakyGateway()),
    openAccess(),
    noPins(),
  );
  const admin = new TemplateAdminTool(
    templates,
    leakyGateway() as never,
    leakyGateway() as never,
    permissionOver(leakyGateway()),
  );
  const callWith =
    (fn: (...a: never[]) => Promise<unknown>, with_: object) =>
    (httpRequest: Request) =>
      fn(
        with_ as never,
        null as never,
        httpRequest as never,
      ) as Promise<Result>;
  const cases: ReadCase[] = [
    {
      name: 'list_templates',
      answers: '"authValueSet": true',
      run: callWith(rancher.listTemplates.bind(rancher), {}),
    },
    {
      name: 'get_template',
      answers: '"authValueSet": true',
      run: callWith(rancher.getTemplate.bind(rancher), { id: 'tpl-1' }),
    },
    {
      name: 'update_template',
      answers: '"authValueSet": true',
      run: callWith(rancher.updateTemplate.bind(rancher), {
        id: 'tpl-1',
        description: 'Answers from the documentation, briefly.',
      }),
    },
    {
      name: 'set_template_skills',
      answers: '"authValueSet": true',
      run: callWith(rancher.setTemplateSkills.bind(rancher), {
        id: 'tpl-1',
        skillIds: [],
      }),
    },
    {
      name: 'set_template_mcps',
      answers: '"authValueSet": true',
      run: callWith(admin.setTemplateMcps.bind(admin), {
        id: 'tpl-1',
        mcpServerIds: [],
      }),
    },
  ];
  return { cases, table };
}

describe('no read of a template returns a credential its manifest spelled out (RANCH-79)', () => {
  const callers: [string, () => Request][] = [
    ['an operator agent', operator],
    ['the Owner, in person through the assistant', ownerInPerson],
  ];

  for (const [who, caller] of callers) {
    for (const c of templateTools().cases) {
      it(`${c.name}, called by ${who}: answers, without the sentinel`, async () => {
        const text = textOf(await c.run(caller()));
        expect(text).toContain(c.answers);
        expect(leakPaths(text)).toEqual([]);
        expect(text).not.toContain(SENTINEL);
        // What is not a credential is still answered.
        expect(text).toContain('MCP_TOOLS_AUTH');
        expect(text).toContain('git.example.com/templates/docs-helper.git');
      });
    }
  }
});
