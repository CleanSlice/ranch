import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import type { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { asGuest, asPerson, asTrustedAgent } from '#/mcp/testing';
import { audienceAllows, type ToolResult } from '#/mcp/tooling';
import { MCP_TOOL_METADATA_KEY, toolAudienceOf } from '#/mcp/decorators';
import { UserRoleTypes } from '#/user/user/domain';
import {
  ACCESS_SCOPE_FIELD,
  ACCESS_SCOPE_NOTE,
  ACCESS_SCOPE_TEXT,
} from '#/mcp/tooling';
import {
  ACCESS_AGENT_UNKNOWN,
  AgentAccessTool,
  OUTSIDE_VIEW_SENTENCE,
  outcomeSentence,
} from './agentAccess.tool';
import {
  ADMIN,
  ADMIN2,
  OWNER,
  USER,
  accessHarness,
  usersGateway,
} from './domain/__fixtures__/agentAccess';

/**
 * Agent access from the chat (CLEAN-231): the same service as the routes,
 * so the same rules and the same sentences. What is the tools' own: who is
 * listed them, the dry run before a yes, and names next to ids.
 */

const NAMES: Record<string, string> = {
  A: 'alpha',
  B: 'bravo',
  C: 'charlie-secret',
};

const agents = {
  findAll: () =>
    Promise.resolve(Object.entries(NAMES).map(([id, name]) => ({ id, name }))),
} as unknown as IAgentGateway;

/** The Ranch admin agent's request: its token carries Owner. */
const ranchRequest = (): Request =>
  ({
    user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

const forPerson = (p: { id: string; role: UserRoleTypes }) =>
  asPerson(ranchRequest(), p.role, p.id);

function harness() {
  const h = accessHarness();
  const tool = new AgentAccessTool(h.service, usersGateway(), agents);
  return { ...h, tool };
}

const textOf = (result: ToolResult): string =>
  result.content.map((c) => c.text).join('\n');
const dataOf = <T>(result: ToolResult): T => JSON.parse(textOf(result)) as T;

describe('AgentAccessTool: who has it', () => {
  it('audience admin on both tools', () => {
    for (const method of [
      'getUserAgentAccess',
      'setUserAgentAccess',
    ] as const) {
      expect(
        toolAudienceOf(AgentAccessTool, AgentAccessTool.prototype[method]),
      ).toBe('admin');
    }
  });

  it('listed for the Owner, an Admin and the trusted agent; not for a User or a guest', async () => {
    const { tool } = harness();
    const listed = (req: Request) =>
      tool
        .isListedForRequest(req)
        .then((own) => own && audienceAllows('admin', req));
    expect(await listed(forPerson(OWNER))).toBe(true);
    expect(await listed(forPerson(ADMIN))).toBe(true);
    expect(await listed(asTrustedAgent(ranchRequest()))).toBe(true);
    expect(await listed(forPerson(USER))).toBe(false);
    expect(await listed(asGuest(ranchRequest()))).toBe(false);
  });

  it('the body refuses a User and a guest too, whatever was listed', async () => {
    const { tool } = harness();
    for (const req of [forPerson(USER), asGuest(ranchRequest())]) {
      await expect(
        tool.getUserAgentAccess({ userId: USER.id }, null, req),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        tool.setUserAgentAccess(
          { userId: USER.id, deny: ['A'], confirm: true },
          null,
          req,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
  });
});

describe('get_user_agent_access', () => {
  it('shows the lists with names and the outcome as a sentence', async () => {
    const { tool, gateway } = harness();
    gateway.seed(USER.id, true, [
      { agentId: 'A', list: 'allowed' },
      { agentId: 'B', list: 'denied' },
    ]);
    const result = await tool.getUserAgentAccess(
      { userId: USER.id },
      null,
      forPerson(OWNER),
    );
    expect(result.isError).toBeUndefined();
    expect(dataOf(result)).toMatchObject({
      userId: USER.id,
      allowed: [{ id: 'A', name: 'alpha' }],
      denied: [{ id: 'B', name: 'bravo' }],
      visibleOutcome: { kind: 'only', count: 1 },
      sentence: 'Reaches only these 1',
      needsReview: false,
      hasEntriesOutsideView: false,
    });
  });

  it('an Admin is shown only agents they reach: neither the id nor the name of another', async () => {
    const { tool, gateway } = harness();
    gateway.seed(ADMIN.id, true, [
      { agentId: 'A', list: 'allowed' },
      { agentId: 'B', list: 'allowed' },
    ]);
    gateway.seed(USER.id, true, [
      { agentId: 'A', list: 'allowed' },
      { agentId: 'C', list: 'allowed' },
    ]);
    const text = textOf(
      await tool.getUserAgentAccess(
        { userId: USER.id },
        null,
        forPerson(ADMIN),
      ),
    );
    expect(text).toContain('alpha');
    expect(text).not.toContain('charlie-secret');
    expect(text).not.toContain('"C"');
    expect(
      dataOf<{ hasEntriesOutsideView: boolean }>({
        content: [{ type: 'text', text }],
      }).hasEntriesOutsideView,
    ).toBe(true);
  });

  it('refuses, in the route’s sentence, an account the caller may not read', async () => {
    const { tool } = harness();
    const result = await tool.getUserAgentAccess(
      { userId: OWNER.id },
      null,
      forPerson(ADMIN),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('The Owner reaches every agent');
  });

  it('an unknown user names the next move', async () => {
    const { tool } = harness();
    const result = await tool.getUserAgentAccess(
      { userId: 'user-x' },
      null,
      forPerson(OWNER),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      'User user-x not found — call list_users to find the id',
    );
  });
});

describe('set_user_agent_access', () => {
  it('without confirm changes nothing and states what the access would be', async () => {
    const { tool, service } = harness();
    const result = await tool.setUserAgentAccess(
      { userId: USER.id, allow: ['A'] },
      null,
      forPerson(OWNER),
    );
    const data = dataOf<{
      changed: boolean;
      wouldBe: { sentence: string; allowed: unknown[] };
      message: string;
    }>(result);
    expect(data.changed).toBe(false);
    expect(data.wouldBe.sentence).toBe('Reaches only these 1');
    expect(data.wouldBe.allowed).toEqual([{ id: 'A', name: 'alpha' }]);
    expect(data.message).toContain('confirm: true');
    // Nothing was saved.
    expect(
      (await service.view({ kind: 'trusted' }, USER.id)).version,
    ).toBeNull();
  });

  it('with confirm applies the moves: allow, deny and clear', async () => {
    const { tool, service } = harness();
    const owner = forPerson(OWNER);
    await tool.setUserAgentAccess(
      { userId: USER.id, allow: ['A', 'B'], confirm: true },
      null,
      owner,
    );
    const moved = dataOf<{
      changed: boolean;
      access: { allowed: { id: string }[]; denied: { id: string }[] };
    }>(
      await tool.setUserAgentAccess(
        { userId: USER.id, deny: ['A'], confirm: true },
        null,
        owner,
      ),
    );
    expect(moved.changed).toBe(true);
    // A moved from allowed to denied: on one list only.
    expect(moved.access.allowed.map((a) => a.id)).toEqual(['B']);
    expect(moved.access.denied.map((a) => a.id)).toEqual(['A']);

    await tool.setUserAgentAccess(
      { userId: USER.id, clear: ['A'], confirm: true },
      null,
      owner,
    );
    const view = await service.view({ kind: 'trusted' }, USER.id);
    expect(view.allowed).toEqual(['B']);
    expect(view.denied).toEqual([]);
  });

  it('warns in the dry run when the change opens the account, and the yes covers it', async () => {
    const { tool, gateway, service } = harness();
    gateway.seed(USER.id, true, [{ agentId: 'A', list: 'allowed' }]);
    const owner = forPerson(OWNER);
    const dry = dataOf<{ changed: boolean; warning?: string }>(
      await tool.setUserAgentAccess(
        { userId: USER.id, clear: ['A'] },
        null,
        owner,
      ),
    );
    expect(dry.changed).toBe(false);
    expect(dry.warning).toBe(
      'This account will reach every agent that is not denied.',
    );
    await tool.setUserAgentAccess(
      { userId: USER.id, clear: ['A'], confirm: true },
      null,
      owner,
    );
    expect((await service.outcome(USER.id)).kind).toBe('all');
  });

  it('an Admin meets the ceiling exactly as in the console, dry run included', async () => {
    const { tool, gateway, service } = harness();
    gateway.seed(ADMIN.id, true, [
      { agentId: 'A', list: 'allowed' },
      { agentId: 'B', list: 'allowed' },
    ]);
    gateway.seed(USER.id, true, [{ agentId: 'A', list: 'allowed' }]);
    const admin = forPerson(ADMIN);

    for (const confirm of [undefined, true]) {
      const result = await tool.setUserAgentAccess(
        { userId: USER.id, clear: ['A'], confirm },
        null,
        admin,
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        'This would open agents you do not have. Ask the Owner.',
      );
    }
    // An agent outside the Admin's view is an unknown agent, by any move.
    const outside = await tool.setUserAgentAccess(
      { userId: USER.id, allow: ['C'], confirm: true },
      null,
      admin,
    );
    expect(outside.isError).toBe(true);
    expect(textOf(outside)).toBe(ACCESS_AGENT_UNKNOWN);
    expect(
      await service.reaches({ userId: USER.id, role: USER.role }, 'C'),
    ).toBe(false);
  });

  it('nobody changes the Owner’s access or their own, the trusted agent included', async () => {
    const { tool } = harness();
    const onOwner = await tool.setUserAgentAccess(
      { userId: OWNER.id, deny: ['A'], confirm: true },
      null,
      asTrustedAgent(ranchRequest()),
    );
    expect(onOwner.isError).toBe(true);
    const onSelf = await tool.setUserAgentAccess(
      { userId: ADMIN.id, deny: ['A'], confirm: true },
      null,
      forPerson(ADMIN),
    );
    expect(onSelf.isError).toBe(true);
    expect(textOf(onSelf)).toContain('your own agent access');
  });

  it('an agent named twice across the moves is refused', async () => {
    const { tool } = harness();
    const result = await tool.setUserAgentAccess(
      { userId: USER.id, allow: ['A'], deny: ['A'], confirm: true },
      null,
      forPerson(OWNER),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('both allowed and denied');
  });

  it('results carry ids, names and sentences, never a credential-shaped field', async () => {
    const { tool } = harness();
    const text = textOf(
      await tool.setUserAgentAccess(
        { userId: USER.id, allow: ['A'], confirm: true },
        null,
        forPerson(OWNER),
      ),
    );
    for (const key of ['password', 'token', 'apiKey', 'secret']) {
      expect(text.toLowerCase()).not.toContain(key.toLowerCase());
    }
  });
});

describe('outcomeSentence', () => {
  it('is the four sentences of the data model', () => {
    expect(outcomeSentence({ kind: 'all', count: 0 })).toBe(
      'Reaches every agent',
    );
    expect(outcomeSentence({ kind: 'all_except', count: 2 })).toBe(
      'Reaches every agent except 2',
    );
    expect(outcomeSentence({ kind: 'only', count: 3 })).toBe(
      'Reaches only these 3',
    );
    expect(outcomeSentence({ kind: 'none', count: 0 })).toBe(
      'Reaches no agents — needs review',
    );
  });
});

// ── What a limited Admin is told (CLEAN-284) ─────────────────
//
// On 2026-11-30 an Admin limited to one agent asked the assistant to take
// an agent away from a user. That agent is outside the Admin's view, so it
// was not found, which is right. The assistant then read the user's access:
// empty lists, "Reaches only these 0", and `hasEntriesOutsideView: true`,
// and said that the user had no agents at all, and that the agent was maybe
// deleted or its id mistyped. Both were false.
//
// The Admin is not told which agents outside their view a user has, nor
// whether an agent exists. They are told that such access exists: no names,
// no ids, no count.

describe('get_user_agent_access: the part the caller can see, and that there is more', () => {
  const ALL_NAMES: Record<string, string> = {
    A: 'alpha',
    B: 'bravo',
    C: 'charlie-secret',
    D: 'delta-secret',
  };
  const allAgents = {
    findAll: () =>
      Promise.resolve(
        Object.entries(ALL_NAMES).map(([id, name]) => ({ id, name })),
      ),
  } as unknown as IAgentGateway;
  const HIDDEN = ['"C"', '"D"', 'charlie', 'delta'];
  const OUT = OUTSIDE_VIEW_SENTENCE;

  /** ADMIN sees A and B; ADMIN2 and the Owner see all four. */
  function four() {
    const h = accessHarness(['A', 'B', 'C', 'D']);
    h.gateway.seed(ADMIN.id, true, [
      { agentId: 'A', list: 'allowed' },
      { agentId: 'B', list: 'allowed' },
    ]);
    const tool = new AgentAccessTool(h.service, usersGateway(), allAgents);
    return { ...h, tool };
  }

  type Entry = { agentId: string; list: 'allowed' | 'denied' };
  const allowed = (...ids: string[]): Entry[] =>
    ids.map((agentId) => ({ agentId, list: 'allowed' }));
  const denied = (...ids: string[]): Entry[] =>
    ids.map((agentId) => ({ agentId, list: 'denied' }));

  interface IShown {
    allowed: { id: string }[];
    denied: { id: string }[];
    visibleOutcome: { kind: string; count: number };
    sentence: string;
    needsReview: boolean;
    hasEntriesOutsideView: boolean;
    scope?: string;
  }

  const read = async (
    state: { limited: boolean; entries: Entry[] },
    req: Request,
  ) => {
    const { tool, gateway } = four();
    gateway.seed(USER.id, state.limited, state.entries);
    const result = await tool.getUserAgentAccess(
      { userId: USER.id },
      null,
      req,
    );
    expect(result.isError).toBeUndefined();
    const text = textOf(result);
    return { text, data: JSON.parse(text) as IShown };
  };

  // Every combination of the whole state's kind, what the limited Admin can
  // see of it, and whether there is more.
  const CASES: {
    name: string;
    limited: boolean;
    entries: Entry[];
    admin: [kind: string, count: number, outside: boolean, sentence: string];
    owner: [kind: string, count: number, sentence: string];
    needsReview?: boolean;
  }[] = [
    {
      name: 'only, every allowed agent outside the view (the incident)',
      limited: true,
      entries: allowed('C'),
      admin: [
        'only',
        0,
        true,
        `Reaches none of the agents you can see. ${OUT}`,
      ],
      owner: ['only', 1, 'Reaches only these 1'],
    },
    {
      name: 'only, allowed agents inside and outside',
      limited: true,
      entries: allowed('A', 'C', 'D'),
      admin: [
        'only',
        1,
        true,
        `Reaches only these 1 of the agents you can see. ${OUT}`,
      ],
      owner: ['only', 3, 'Reaches only these 3'],
    },
    {
      name: 'only, every allowed agent inside',
      limited: true,
      entries: allowed('A', 'B'),
      admin: ['only', 2, false, 'Reaches only these 2'],
      owner: ['only', 2, 'Reaches only these 2'],
    },
    {
      name: 'all_except, every denied agent outside the view',
      limited: false,
      entries: denied('C'),
      admin: ['all', 0, true, `Reaches every agent you can see. ${OUT}`],
      owner: ['all_except', 1, 'Reaches every agent except 1'],
    },
    {
      name: 'all_except, denied agents inside and outside',
      limited: false,
      entries: denied('A', 'C', 'D'),
      admin: [
        'all_except',
        1,
        true,
        `Reaches every agent you can see except 1. ${OUT}`,
      ],
      owner: ['all_except', 3, 'Reaches every agent except 3'],
    },
    {
      name: 'all_except, every denied agent inside (it still reaches agents outside)',
      limited: false,
      entries: denied('B'),
      admin: [
        'all_except',
        1,
        true,
        `Reaches every agent you can see except 1. ${OUT}`,
      ],
      owner: ['all_except', 1, 'Reaches every agent except 1'],
    },
    {
      name: 'all, nothing listed (it reaches agents outside)',
      limited: false,
      entries: [],
      admin: ['all', 0, true, `Reaches every agent you can see. ${OUT}`],
      owner: ['all', 0, 'Reaches every agent'],
    },
    {
      name: 'none, needs review, with a denial outside the view',
      limited: true,
      entries: denied('C'),
      admin: ['none', 0, true, `Reaches no agents — needs review. ${OUT}`],
      owner: ['none', 0, 'Reaches no agents — needs review'],
      needsReview: true,
    },
    {
      name: 'none, needs review, nothing outside',
      limited: true,
      entries: [],
      admin: ['none', 0, false, 'Reaches no agents — needs review'],
      owner: ['none', 0, 'Reaches no agents — needs review'],
      needsReview: true,
    },
  ];

  describe.each(CASES)('$name', (c) => {
    const state = { limited: c.limited, entries: c.entries };

    it('a limited Admin: the part they can see, in fields and a sentence that say so', async () => {
      const [kind, count, outside, sentence] = c.admin;
      const { data } = await read(state, forPerson(ADMIN));

      expect(data.visibleOutcome).toEqual({ kind, count });
      expect(data.hasEntriesOutsideView).toBe(outside);
      expect(data.sentence).toBe(sentence);
      expect(data.needsReview).toBe(c.needsReview === true);
      // The Admin's own lists narrow what they see: the CLEAN-268 field.
      expect(data.scope).toBe(ACCESS_SCOPE_TEXT);
    });

    it('a limited Admin: no id, name or number of anything outside the view', async () => {
      const { text, data } = await read(state, forPerson(ADMIN));

      for (const hidden of HIDDEN) expect(text).not.toContain(hidden);
      // The one number in the sentence is the visible count.
      const numbers = data.sentence.match(/\d+/g) ?? [];
      for (const n of numbers) {
        expect(Number(n)).toBe(data.visibleOutcome.count);
      }
      // And that count is of the lists shown.
      const shown =
        data.visibleOutcome.kind === 'only'
          ? data.allowed.length
          : data.visibleOutcome.kind === 'all_except'
            ? data.denied.length
            : 0;
      expect(data.visibleOutcome.count).toBe(shown);
    });

    it('a needs-review account is reported as such, and the sentence agrees', async () => {
      for (const req of [forPerson(ADMIN), forPerson(OWNER)]) {
        const { data } = await read(state, req);
        expect(data.needsReview).toBe(c.needsReview === true);
        expect(data.visibleOutcome.kind === 'none').toBe(data.needsReview);
        expect(data.sentence.includes('needs review')).toBe(data.needsReview);
      }
    });

    it('the Owner, an Admin who sees every agent and the assistant for itself: the whole account, no note, no scope', async () => {
      const [kind, count, sentence] = c.owner;
      for (const req of [
        forPerson(OWNER),
        forPerson(ADMIN2),
        asTrustedAgent(ranchRequest()),
      ]) {
        const { data } = await read(state, req);

        expect(data.visibleOutcome).toEqual({ kind, count });
        expect(data.hasEntriesOutsideView).toBe(false);
        expect(data.sentence).toBe(sentence);
        expect(data.needsReview).toBe(c.needsReview === true);
        expect(data).not.toHaveProperty(ACCESS_SCOPE_FIELD);
      }
    });
  });

  it('what is outside the view cannot be counted: more of it reads the same', async () => {
    const asAdmin = async (limited: boolean, entries: Entry[]) =>
      (await read({ limited, entries }, forPerson(ADMIN))).text;

    // One hidden allowed agent or two.
    expect(await asAdmin(true, allowed('C'))).toBe(
      await asAdmin(true, allowed('C', 'D')),
    );
    expect(await asAdmin(true, [...allowed('A'), ...denied('C')])).toBe(
      await asAdmin(true, [...allowed('A'), ...denied('C', 'D')]),
    );
    // Open with nothing listed, one hidden denial or two: whether a hidden
    // agent is denied is not told either.
    const open = await asAdmin(false, []);
    expect(await asAdmin(false, denied('C'))).toBe(open);
    expect(await asAdmin(false, denied('C', 'D'))).toBe(open);
    // Needs review with one hidden denial or two.
    expect(await asAdmin(true, denied('C'))).toBe(
      await asAdmin(true, denied('C', 'D')),
    );
  });

  it('the incident: the sentence no longer reads as "reaches nothing"', async () => {
    const { data } = await read(
      { limited: true, entries: allowed('C') },
      forPerson(ADMIN),
    );
    expect(data.allowed).toEqual([]);
    expect(data.denied).toEqual([]);
    expect(data.sentence).not.toMatch(/only these 0|no agents/);
    expect(data.sentence).toContain('you can see');
    expect(data.sentence).toContain('The Owner sees all of it');
  });

  it('the line about the rest names nothing and counts nothing', () => {
    expect(OUTSIDE_VIEW_SENTENCE).not.toMatch(/\d/);
    expect(OUTSIDE_VIEW_SENTENCE).not.toMatch(
      /\b(one|two|three|some|several|many)\b/i,
    );
  });

  it('the description says what the flag means, and what `scope` means', () => {
    const { description } = Reflect.getMetadata(
      MCP_TOOL_METADATA_KEY,
      AgentAccessTool.prototype['getUserAgentAccess'],
    ) as { description: string };
    expect(description).toContain(
      'When `hasEntriesOutsideView` is true the account also has access ' +
        'the caller cannot see, which the Owner sees: say that, and never ' +
        'describe the account as having no access or no agents.',
    );
    expect(description).toContain(ACCESS_SCOPE_NOTE);
  });

  it('a dry run of a change says the same about what the Admin cannot see', async () => {
    const { tool, gateway } = four();
    gateway.seed(USER.id, true, allowed('C'));
    const text = textOf(
      await tool.setUserAgentAccess(
        { userId: USER.id, deny: ['A'] },
        null,
        forPerson(ADMIN),
      ),
    );
    const data = JSON.parse(text) as { wouldBe: IShown; message: string };
    for (const hidden of HIDDEN) expect(text).not.toContain(hidden);
    expect(data.wouldBe.sentence).toBe(
      `Reaches none of the agents you can see. ${OUT}`,
    );
    expect(data.wouldBe.scope).toBe(ACCESS_SCOPE_TEXT);
    expect(data.message).toContain(`${OUT}. Say that`);
  });
});

describe('set_user_agent_access: an agent outside the view, or none at all', () => {
  function three() {
    const h = accessHarness(['A', 'B', 'C']);
    h.gateway.seed(ADMIN.id, true, [{ agentId: 'A', list: 'allowed' }]);
    h.gateway.seed(USER.id, true, [{ agentId: 'C', list: 'allowed' }]);
    const tool = new AgentAccessTool(h.service, usersGateway(), agents);
    return { ...h, tool };
  }

  it.each(['allow', 'deny', 'clear'] as const)(
    '%s: a hidden agent and an unknown id get the same answer, byte for byte, and nothing changes',
    async (move) => {
      const { tool, gateway } = three();
      const before = await gateway.load(USER.id);
      for (const confirm of [undefined, true]) {
        const ask = (id: string) =>
          tool.setUserAgentAccess(
            { userId: USER.id, [move]: [id], confirm },
            null,
            forPerson(ADMIN),
          );
        const hidden = await ask('C');
        const unknown = await ask('agent-no-such');

        expect(hidden.isError).toBe(true);
        expect(JSON.stringify(hidden)).toBe(JSON.stringify(unknown));
        expect(textOf(hidden)).toBe(ACCESS_AGENT_UNKNOWN);
      }
      expect(await gateway.load(USER.id)).toEqual(before);
    },
  );

  it('says it is one of the two and that it cannot tell which; no guess, no other way to look', () => {
    expect(ACCESS_AGENT_UNKNOWN).toContain(
      'not available to you or does not exist',
    );
    expect(ACCESS_AGENT_UNKNOWN).toContain('I cannot tell which');
    expect(ACCESS_AGENT_UNKNOWN).not.toMatch(
      /delet|mistyp|typo|misspel|wrong id|list_agents|search/i,
    );
    expect(ACCESS_AGENT_UNKNOWN).not.toMatch(/\d/);
  });

  it('the Owner naming an id that does not exist gets the same sentence', async () => {
    const { tool } = three();
    const result = await tool.setUserAgentAccess(
      { userId: USER.id, deny: ['agent-no-such'], confirm: true },
      null,
      forPerson(OWNER),
    );
    expect(textOf(result)).toBe(ACCESS_AGENT_UNKNOWN);
  });
});
