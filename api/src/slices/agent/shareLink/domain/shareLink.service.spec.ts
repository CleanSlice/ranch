import { ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { ShareLinkService } from './shareLink.service';
import { ICreateShareLinkInput, IShareLinkGateway } from './shareLink.gateway';
import {
  ICreateShareVisitorInput,
  IShareConversations,
  IShareVisitorGateway,
} from './shareVisitor.gateway';
import {
  IShareLinkData,
  IShareVisitorData,
  SHARE_LEGACY_DOOR_DAYS,
  SHARE_LEGACY_RECENT_DAYS,
  SHARE_LEGACY_TAB_HOURS,
  ShareLinkErrorCodes,
} from './shareLink.types';
import { IAgentData, IAgentGateway } from '#/agent/agent/domain';
import { ITemplateData, ITemplateGateway } from '#/agent/template/domain';
import { ISkillData, ISkillGateway } from '#/skill/domain';
import { AgentLimitService, IAgentLimits } from '#/agent/limit/domain';

const TOKEN_RE = /^sl_[A-Za-z0-9_-]{43}$/;

// In-memory gateway stub enforcing the one-row-per-agent invariant the
// database gets from `agentId @unique`.
function makeGatewayStub() {
  const rows = new Map<string, IShareLinkData>();
  let now = 1000;
  const stamp = () => new Date((now += 1000)).toISOString();

  const gateway = {
    findByAgent: jest.fn(async (agentId: string) => rows.get(agentId) ?? null),
    findByToken: jest.fn(
      async (token: string) =>
        [...rows.values()].find((r) => r.token === token) ?? null,
    ),
    create: jest.fn(
      async ({ agentId, token, userId }: ICreateShareLinkInput) => {
        if (rows.has(agentId)) {
          throw Object.assign(new Error('Unique constraint failed'), {
            code: 'P2002',
          });
        }
        const at = stamp();
        const row: IShareLinkData = {
          id: `link-${agentId}`,
          agentId,
          token,
          revokedAt: null,
          rotatedAt: null,
          rotationCount: 0,
          createdBy: userId,
          updatedBy: userId,
          createdAt: at,
          updatedAt: at,
        };
        rows.set(agentId, row);
        return row;
      },
    ),
    rotate: jest.fn(async (agentId: string, token: string, userId: string) => {
      const row = rows.get(agentId)!;
      const at = stamp();
      const next: IShareLinkData = {
        ...row,
        token,
        revokedAt: null,
        rotatedAt: at,
        rotationCount: row.rotationCount + 1,
        updatedBy: userId,
        updatedAt: at,
      };
      rows.set(agentId, next);
      return next;
    }),
    revoke: jest.fn(async (agentId: string, userId: string) => {
      const row = rows.get(agentId)!;
      const at = stamp();
      const next: IShareLinkData = {
        ...row,
        revokedAt: at,
        updatedBy: userId,
        updatedAt: at,
      };
      rows.set(agentId, next);
      return next;
    }),
  };

  return {
    gateway: gateway as unknown as IShareLinkGateway,
    rows,
    spies: gateway,
  };
}

function makeAgentStub(agents: Partial<IAgentData>[] = [{ id: 'agent-1' }]) {
  const byId = new Map<string, IAgentData>();
  for (const a of agents) {
    byId.set(a.id!, {
      id: a.id!,
      name: a.name ?? 'Support bot',
      status: a.status ?? 'running',
      templateId: a.templateId ?? 'tpl-1',
      config: a.config ?? {},
    } as IAgentData);
  }
  const gateway = {
    findById: jest.fn(async (id: string) => byId.get(id) ?? null),
  };
  return { agents: gateway as unknown as IAgentGateway, spies: gateway };
}

// What the visitor summary is read from. The defaults are an agent with
// nothing to say: no template, no skills, no limits.
interface IInfoStub {
  template?: Partial<ITemplateData> | null | Error;
  skills?: Partial<ISkillData>[] | Error;
  limits?: IAgentLimits | null;
}

function makeInfoStub({
  template = null,
  skills = [],
  limits = null,
}: IInfoStub = {}) {
  const spies = {
    findTemplate: jest.fn(async () => {
      if (template instanceof Error) throw template;
      return template;
    }),
    findSkills: jest.fn(async () => {
      if (skills instanceof Error) throw skills;
      return skills;
    }),
    getLimits: jest.fn(() => limits),
  };
  return {
    templates: { findById: spies.findTemplate } as unknown as ITemplateGateway,
    skills: { findByIds: spies.findSkills } as unknown as ISkillGateway,
    limits: { getLimits: spies.getLimits } as unknown as AgentLimitService,
    spies,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

// What a browser holds. A proof is what the share page mints now; the old
// id is what it minted before the change, when that value was also the
// suffix of the conversation's name.
const PROOF = 'pRoofOfThisBrowser0001';
const OTHER_PROOF = 'pRoofOfAnotherBrowser2';
const LEGACY_ID = 'oLdVisitorIdFromBefore';

/** A row as the table holds it: the hash, never what was presented. */
type StoredVisitor = IShareVisitorData & { proofHash: string };

// In-memory visitor table with its two unique rules (the proof hash, and
// one row per conversation name of an agent), and the one moment the
// installation began asking for a proof.
function makeVisitorStub(proofsSince: Date = new Date()) {
  const rows: StoredVisitor[] = [];
  const state = { proofsSince };
  const unique = () =>
    Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

  const spies = {
    findByProofHash: jest.fn(
      async (proofHash: string) =>
        rows.find((r) => r.proofHash === proofHash) ?? null,
    ),
    findByChannel: jest.fn(
      async (linkId: string, channel: string) =>
        rows.find((r) => r.linkId === linkId && r.channel === channel) ?? null,
    ),
    create: jest.fn(async (input: ICreateShareVisitorInput) => {
      const clash = rows.some(
        (r) =>
          r.proofHash === input.proofHash ||
          (r.linkId === input.linkId && r.channel === input.channel),
      );
      if (clash) throw unique();
      const at = new Date().toISOString();
      const row: StoredVisitor = {
        id: `visitor-${rows.length + 1}`,
        linkId: input.linkId,
        channel: input.channel,
        legacy: input.legacy,
        createdAt: at,
        lastSeenAt: at,
        proofHash: input.proofHash,
      };
      rows.push(row);
      return row;
    }),
    rekey: jest.fn(async (id: string, proofHash: string) => {
      if (rows.some((r) => r.proofHash === proofHash)) throw unique();
      const row = rows.find((r) => r.id === id)!;
      row.proofHash = proofHash;
      return row;
    }),
    claim: jest.fn(async (id: string, channel: string) => {
      const row = rows.find((r) => r.id === id)!;
      const held = rows.some(
        (r) => r !== row && r.linkId === row.linkId && r.channel === channel,
      );
      if (held) throw unique();
      row.channel = channel;
      row.legacy = true;
      return row;
    }),
    touch: jest.fn(async (id: string, at: Date) => {
      const row = rows.find((r) => r.id === id);
      if (row) row.lastSeenAt = at.toISOString();
    }),
    prune: jest.fn(async (before: Date) => {
      const stale = rows.filter((r) => Date.parse(r.lastSeenAt) < +before);
      for (const row of stale) rows.splice(rows.indexOf(row), 1);
      return stale.length;
    }),
    proofsSince: jest.fn(async () => state.proofsSince),
  };
  return {
    visitors: spies as unknown as IShareVisitorGateway,
    visitorRows: rows,
    visitorSpies: spies,
    visitorState: state,
  };
}

interface IConversed {
  /** When the conversation began. Default: long before any release here. */
  createdAt?: Date;
  /** Its last message. Default: an hour ago. */
  lastMessageAt?: Date;
  /** Closed with New chat: the index keeps the row, and it is not live. */
  archived?: boolean;
}

// The chat index, as far as a share link asks it: the conversation an agent
// has under a name, open or closed, with its row id and two times.
function makeConversationStub() {
  const named = new Map<string, IConversed & { id: string }>();
  const spies = {
    bridleConversationNamed: jest.fn(async (agentId: string, name: string) => {
      const found = named.get(`${agentId}/${name}`);
      if (!found) return null;
      return {
        id: found.id,
        archived: found.archived === true,
        createdAt: found.createdAt ?? new Date(Date.now() - 90 * DAY_MS),
        lastMessageAt:
          found.lastMessageAt ?? new Date(Date.now() - 60 * 60 * 1000),
      };
    }),
  };
  return {
    conversations: spies as unknown as IShareConversations,
    /** A conversation of that name exists for the agent. */
    converse: (agentId: string, name: string, facts: IConversed = {}) =>
      void named.set(`${agentId}/${name}`, {
        ...facts,
        id: `conversation-${named.size + 1}`,
      }),
    conversationSpies: spies,
  };
}

function newService(
  agentStub = makeAgentStub(),
  info: IInfoStub = {},
  proofsSince: Date = new Date(),
) {
  const link = makeGatewayStub();
  const infoStub = makeInfoStub(info);
  const visitorStub = makeVisitorStub(proofsSince);
  const conversationStub = makeConversationStub();
  const service = new ShareLinkService(
    link.gateway,
    agentStub.agents,
    infoStub.templates,
    infoStub.skills,
    infoStub.limits,
    visitorStub.visitors,
    conversationStub.conversations,
  );
  return {
    service,
    ...link,
    ...visitorStub,
    ...conversationStub,
    agentSpies: agentStub.spies,
    infoSpies: infoStub.spies,
  };
}

describe('ShareLinkService.mint (token format)', () => {
  it('mints `sl_` + 43 base64url chars', async () => {
    const { service } = newService();
    const state = await service.share('agent-1', 'user-1');
    expect(state.token).toMatch(TOKEN_RE);
  });

  it('never mints the same token twice', async () => {
    const { service } = newService();
    const first = await service.share('agent-1', 'user-1');
    await service.revoke('agent-1', 'user-1');
    const second = await service.share('agent-1', 'user-1');
    expect(second.token).not.toBe(first.token);
  });
});

describe('ShareLinkService.getState', () => {
  it('reports the empty state for an agent that was never shared', async () => {
    const { service } = newService();
    expect(await service.getState('agent-1')).toEqual({
      active: false,
      token: null,
      createdAt: null,
      revokedAt: null,
      rotatedAt: null,
      rotationCount: 0,
    });
  });

  it('404s for an unknown agent', async () => {
    const { service } = newService();
    await expect(service.getState('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('ShareLinkService.share', () => {
  it('creates the link on first share and marks it active', async () => {
    const { service, spies } = newService();
    const state = await service.share('agent-1', 'user-1');
    expect(state.active).toBe(true);
    expect(state.rotationCount).toBe(0);
    expect(state.revokedAt).toBeNull();
    expect(spies.create).toHaveBeenCalledWith({
      agentId: 'agent-1',
      token: state.token,
      userId: 'user-1',
    });
  });

  it('is idempotent while the link is active (same token, no rotation)', async () => {
    const { service, spies } = newService();
    const first = await service.share('agent-1', 'user-1');
    const second = await service.share('agent-1', 'user-2');
    expect(second.token).toBe(first.token);
    expect(second.rotationCount).toBe(0);
    expect(spies.create).toHaveBeenCalledTimes(1);
    expect(spies.rotate).not.toHaveBeenCalled();
  });

  it('rotates to a brand-new token when the link was revoked', async () => {
    const { service, spies } = newService();
    const first = await service.share('agent-1', 'user-1');
    await service.revoke('agent-1', 'user-1');
    const again = await service.share('agent-1', 'user-2');

    expect(again.active).toBe(true);
    expect(again.token).not.toBe(first.token);
    expect(again.token).toMatch(TOKEN_RE);
    expect(again.revokedAt).toBeNull();
    expect(again.rotatedAt).not.toBeNull();
    expect(again.rotationCount).toBe(1);
    expect(spies.rotate).toHaveBeenCalledTimes(1);
  });

  it('404s for an unknown agent', async () => {
    const { service } = newService();
    await expect(service.share('nope', 'user-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  // Two console users pressing Share at the same moment: the loser's INSERT
  // hits `agentId @unique`. An idempotent POST must answer with the winner's
  // link, not a 500.
  it('recovers from a lost create race and returns the winning link', async () => {
    const { service, spies, rows } = newService();
    const winner = await service.share('agent-1', 'user-1');

    // Second actor reads no row (stale read), then loses the INSERT.
    spies.findByAgent.mockImplementationOnce(async () => null);
    const loser = await service.share('agent-1', 'user-2');

    expect(spies.create).toHaveBeenCalledTimes(2);
    expect(loser.token).toBe(winner.token);
    expect(loser.active).toBe(true);
    expect(rows.get('agent-1')!.rotationCount).toBe(0);
  });
});

describe('ShareLinkService.regenerate', () => {
  it('creates the link when the agent was never shared', async () => {
    const { service, spies } = newService();
    const state = await service.regenerate('agent-1', 'user-1');
    expect(state.active).toBe(true);
    expect(state.token).toMatch(TOKEN_RE);
    expect(spies.create).toHaveBeenCalledTimes(1);
    expect(spies.rotate).not.toHaveBeenCalled();
  });

  it('always rotates an active link', async () => {
    const { service } = newService();
    const first = await service.regenerate('agent-1', 'user-1');
    const second = await service.regenerate('agent-1', 'user-1');
    const third = await service.regenerate('agent-1', 'user-1');

    expect(second.token).not.toBe(first.token);
    expect(third.token).not.toBe(second.token);
    expect(second.rotationCount).toBe(1);
    expect(third.rotationCount).toBe(2);
    expect(third.active).toBe(true);
  });

  it('revives a revoked link with a new token', async () => {
    const { service } = newService();
    const first = await service.regenerate('agent-1', 'user-1');
    await service.revoke('agent-1', 'user-1');
    const revived = await service.regenerate('agent-1', 'user-1');

    expect(revived.active).toBe(true);
    expect(revived.revokedAt).toBeNull();
    expect(revived.token).not.toBe(first.token);
  });

  it('404s for an unknown agent', async () => {
    const { service } = newService();
    await expect(service.regenerate('nope', 'user-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('ShareLinkService.revoke', () => {
  it('deactivates an active link and hides the dead token', async () => {
    const { service } = newService();
    await service.share('agent-1', 'user-1');
    const state = await service.revoke('agent-1', 'user-2');

    expect(state.active).toBe(false);
    expect(state.token).toBeNull();
    expect(state.revokedAt).not.toBeNull();
  });

  it('is a no-op on an already revoked link', async () => {
    const { service, spies } = newService();
    await service.share('agent-1', 'user-1');
    const first = await service.revoke('agent-1', 'user-1');
    const second = await service.revoke('agent-1', 'user-1');

    expect(spies.revoke).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it('is a no-op when the agent was never shared', async () => {
    const { service, spies } = newService();
    const state = await service.revoke('agent-1', 'user-1');
    expect(state.active).toBe(false);
    expect(state.rotationCount).toBe(0);
    expect(spies.revoke).not.toHaveBeenCalled();
  });

  it('404s for an unknown agent', async () => {
    const { service } = newService();
    await expect(service.revoke('nope', 'user-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('ShareLinkService.resolveForVisitor', () => {
  const describedAgent = () =>
    makeAgentStub([
      {
        id: 'agent-1',
        name: 'Support bot',
        status: 'running',
        templateId: 'tpl-1',
        config: { description: 'Own text', botToken: 'SECRET' },
      },
    ]);

  it('returns exactly the allowlisted keys', async () => {
    const { service, infoSpies } = newService(describedAgent(), {
      template: {
        id: 'tpl-1',
        description: 'Tpl',
        skillIds: ['s1'],
        exampleQuestions: ['Where is my order?'],
      },
      skills: [
        {
          id: 's1',
          title: 'Orders',
          description: 'Tracks orders',
          body: 'SECRET',
        },
      ],
      limits: { perMinute: null, perHour: 20, perDay: 100 },
    });
    const { token } = await service.share('agent-1', 'user-1');
    const resolved = await service.resolveForVisitor(token!);

    expect(Object.keys(resolved).sort()).toEqual([
      'agentId',
      'agentName',
      'agentStatus',
      'attachments',
      'description',
      'exampleQuestions',
      'limits',
      'skills',
    ]);
    expect(resolved.agentId).toBe('agent-1');
    expect(resolved.agentName).toBe('Support bot');
    expect(resolved.agentStatus).toBe('running');
    expect(resolved.description).toBe('Own text');
    expect(resolved.skills).toEqual([
      { title: 'Orders', description: 'Tracks orders' },
    ]);
    expect(resolved.exampleQuestions).toEqual(['Where is my order?']);
    expect(resolved.limits).toEqual({
      perMinute: null,
      perHour: 20,
      perDay: 100,
    });
    expect(resolved.attachments.maxPerMessage).toBe(5);
    expect(JSON.stringify(resolved)).not.toContain('SECRET');
    expect(infoSpies.findTemplate).toHaveBeenCalledWith('tpl-1');
    expect(infoSpies.findSkills).toHaveBeenCalledWith(['s1']);
    expect(infoSpies.getLimits).toHaveBeenCalledWith('agent-1');
  });

  it('leaves out the texts written for people choosing a template (RANCH-117)', async () => {
    const { service } = newService(makeAgentStub(), {
      template: {
        id: 'tpl-1',
        description: 'Tpl',
        skillIds: [],
        useCase: 'documents',
        longDescription: 'NOT-FOR-OUTSIDERS',
        needs: ['NOT-FOR-OUTSIDERS'],
      },
    });
    const { token } = await service.share('agent-1', 'user-1');
    const resolved = await service.resolveForVisitor(token!);

    expect(resolved.description).toBe('Tpl');
    const json = JSON.stringify(resolved);
    expect(json).not.toContain('NOT-FOR-OUTSIDERS');
    expect(json).not.toContain('useCase');
  });

  it('falls back to the template description', async () => {
    const { service } = newService(makeAgentStub(), {
      template: { id: 'tpl-1', description: 'Tpl', skillIds: [] },
    });
    const { token } = await service.share('agent-1', 'user-1');
    expect((await service.resolveForVisitor(token!)).description).toBe('Tpl');
  });

  it('lists skills in the order the template has them', async () => {
    const { service } = newService(describedAgent(), {
      template: { id: 'tpl-1', description: 'Tpl', skillIds: ['s1', 's2'] },
      // The database answers in whatever order it likes.
      skills: [
        { id: 's2', title: 'Returns', description: null },
        { id: 's1', title: 'Orders', description: null },
      ],
    });
    const { token } = await service.share('agent-1', 'user-1');
    const resolved = await service.resolveForVisitor(token!);

    expect(resolved.skills.map((skill) => skill.title)).toEqual([
      'Orders',
      'Returns',
    ]);
  });

  it('still answers when the template cannot be read', async () => {
    const { service } = newService(describedAgent(), {
      template: new Error('db down'),
    });
    const { token } = await service.share('agent-1', 'user-1');
    const resolved = await service.resolveForVisitor(token!);

    expect(resolved.description).toBe('Own text');
    expect(resolved.skills).toEqual([]);
  });

  it('still answers when the skills cannot be read', async () => {
    const { service } = newService(describedAgent(), {
      template: {
        id: 'tpl-1',
        description: 'Tpl',
        skillIds: ['s1'],
        exampleQuestions: ['Where is my order?'],
      },
      skills: new Error('db down'),
    });
    const { token } = await service.share('agent-1', 'user-1');
    const resolved = await service.resolveForVisitor(token!);

    expect(resolved.description).toBe('Own text');
    expect(resolved.skills).toEqual([]);
  });

  it('answers with nothing extra for an agent that has nothing to say', async () => {
    const { service } = newService();
    const { token } = await service.share('agent-1', 'user-1');
    const resolved = await service.resolveForVisitor(token!);

    expect(resolved.description).toBeNull();
    expect(resolved.skills).toEqual([]);
    expect(resolved.limits).toBeNull();
  });

  it('404s with SHARE_LINK_NOT_FOUND for an unknown token, and a revoked token answers identically', async () => {
    const { service } = newService();
    const { token } = await service.share('agent-1', 'user-1');
    await service.revoke('agent-1', 'user-1');

    const revoked = await service
      .resolveForVisitor(token!)
      .catch((e: NotFoundException) => e);
    const unknown = await service
      .resolveForVisitor('sl_totally-unknown')
      .catch((e: NotFoundException) => e);

    expect(revoked).toBeInstanceOf(NotFoundException);
    expect(unknown).toBeInstanceOf(NotFoundException);
    expect((revoked as NotFoundException).getResponse()).toEqual({
      code: ShareLinkErrorCodes.NotFound,
    });
    // FR-013: a revoked link must be indistinguishable from a bogus one.
    expect((revoked as NotFoundException).getResponse()).toEqual(
      (unknown as NotFoundException).getResponse(),
    );
    expect((revoked as NotFoundException).getStatus()).toBe(
      (unknown as NotFoundException).getStatus(),
    );
  });

  it('404s with the same body when the agent behind the link is gone', async () => {
    const { service, rows } = newService();
    await service.share('agent-1', 'user-1');
    rows.get('agent-1')!.agentId = 'deleted-agent';

    const err = await service
      .resolveForVisitor(rows.get('agent-1')!.token)
      .catch((e: NotFoundException) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).getResponse()).toEqual({
      code: ShareLinkErrorCodes.NotFound,
    });
  });

  it('404s on an empty token without hitting the gateway', async () => {
    const { service, spies } = newService();
    await expect(service.resolveForVisitor('')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(spies.findByToken).not.toHaveBeenCalled();
  });
});

describe('ShareLinkService.authorizeChat', () => {
  it('maps a valid token + proof to a share client id', async () => {
    const { service } = newService();
    const { token } = await service.share('agent-1', 'user-1');
    await expect(
      service.authorizeChat(token!, 'agent-1', PROOF),
    ).resolves.toMatch(/^share-[A-Za-z0-9_-]{22}$/);
  });

  it('403s SHARE_LINK_INVALID for an unknown token', async () => {
    const { service } = newService();
    const err = await service
      .authorizeChat('sl_nope', 'agent-1', 'abc')
      .catch((e: ForbiddenException) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toEqual({
      code: ShareLinkErrorCodes.LinkInvalid,
    });
  });

  it('403s SHARE_LINK_INVALID once the link is revoked', async () => {
    const { service } = newService();
    const { token } = await service.share('agent-1', 'user-1');
    await service.revoke('agent-1', 'user-1');

    const err = await service
      .authorizeChat(token!, 'agent-1', 'abc')
      .catch((e: ForbiddenException) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toEqual({
      code: ShareLinkErrorCodes.LinkInvalid,
    });
  });

  it('403s SHARE_LINK_INVALID when the token belongs to another agent', async () => {
    const { service } = newService(
      makeAgentStub([{ id: 'agent-1' }, { id: 'agent-2' }]),
    );
    const { token } = await service.share('agent-1', 'user-1');

    const err = await service
      .authorizeChat(token!, 'agent-2', 'abc')
      .catch((e: ForbiddenException) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toEqual({
      code: ShareLinkErrorCodes.LinkInvalid,
    });
  });

  it('403s SHARE_VISITOR_INVALID for a malformed visitor id', async () => {
    const { service } = newService();
    const { token } = await service.share('agent-1', 'user-1');

    for (const visitor of ['a b', '', 'x'.repeat(65), 'a/b']) {
      const err = await service
        .authorizeChat(token!, 'agent-1', visitor)
        .catch((e: ForbiddenException) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toEqual({
        code: ShareLinkErrorCodes.VisitorInvalid,
      });
    }
  });

  it('never throws Unauthorized (401 would bounce the visitor to /login)', async () => {
    const { service } = newService();
    const err = await service
      .authorizeChat('sl_nope', 'agent-1', 'abc')
      .catch((e: ForbiddenException) => e);
    expect((err as ForbiddenException).getStatus()).toBe(403);
  });
});

// ── A visitor is proven by a proof, not by the name of the conversation ──
//
// RANCH-79, finding A39. The value the browser presented used to become the
// conversation's name (`share-<value>`), and that name is shown in the chat
// list, in logs and in exports: whoever read it could present it.

describe('ShareLinkService: the name of a conversation proves nobody', () => {
  const forbidden = async (attempt: Promise<unknown>) => {
    const err = await attempt.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ForbiddenException);
    return (err as ForbiddenException).getResponse() as {
      code: string;
      message?: string;
    };
  };

  async function shared(proofsSince: Date = new Date()) {
    const made = newService(
      makeAgentStub([{ id: 'agent-1' }, { id: 'agent-2' }]),
      {},
      proofsSince,
    );
    const { token } = await made.service.share('agent-1', 'user-1');
    const other = await made.service.share('agent-2', 'user-1');
    return { ...made, token: token!, otherToken: other.token! };
  }

  it('a new visitor gets a name that does not carry what they presented', async () => {
    const { service, token } = await shared();

    const channel = await service.authorizeChat(token, 'agent-1', PROOF);

    expect(channel).not.toBe(`share-${PROOF}`);
    expect(channel).not.toContain(PROOF);
    expect(channel).toMatch(/^share-[A-Za-z0-9_-]{22}$/);
    // And it is theirs from then on.
    expect(await service.authorizeChat(token, 'agent-1', PROOF)).toBe(channel);
  });

  it('removes the rows of visitors not seen for 90 days, and a failing prune stops nothing', async () => {
    const { service, token, visitorRows, visitorSpies } = await shared();
    const kept = await service.authorizeChat(token, 'agent-1', PROOF);
    await service.authorizeChat(token, 'agent-1', `${PROOF.slice(0, -1)}Z`);
    const day = 24 * 60 * 60 * 1000;
    visitorRows[0].lastSeenAt = new Date(Date.now() - 89 * day).toISOString();
    visitorRows[1].lastSeenAt = new Date(Date.now() - 91 * day).toISOString();

    await service.pruneVisitors();

    expect(visitorRows.map((r) => r.channel)).toEqual([kept]);
    // The same browser is still let into its conversation.
    expect(await service.authorizeChat(token, 'agent-1', PROOF)).toBe(kept);

    visitorSpies.prune.mockRejectedValueOnce(new Error('database is away'));
    await expect(service.pruneVisitors()).resolves.toBeUndefined();
  });

  it('stores a hash of the proof and nothing the proof could be read from', async () => {
    const { service, token, visitorRows } = await shared();

    await service.authorizeChat(token, 'agent-1', PROOF);

    expect(visitorRows).toHaveLength(1);
    expect(JSON.stringify(visitorRows)).not.toContain(PROOF);
    expect(visitorRows[0].proofHash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(visitorRows[0].legacy).toBe(false);
  });

  it('gives one browser value two unrelated conversations on two agents', async () => {
    const { service, token, otherToken, visitorRows } = await shared();

    const first = await service.authorizeChat(token, 'agent-1', PROOF);
    const second = await service.authorizeChat(otherToken, 'agent-2', PROOF);

    expect(second).not.toBe(first);
    expect(visitorRows[0].proofHash).not.toBe(visitorRows[1].proofHash);
  });

  it('refuses the name read off the chat list: a name is never taken as a proof', async () => {
    const { service, token, converse, visitorRows } = await shared();
    const listed = await service.authorizeChat(token, 'agent-1', PROOF);
    const shown = listed.slice('share-'.length);

    // Somebody else presents what the console shows after `share-`: before
    // the conversation has a message, and after.
    const early = await forbidden(
      service.authorizeChat(token, 'agent-1', shown),
    );
    converse('agent-1', listed);
    const late = await forbidden(
      service.authorizeChat(token, 'agent-1', shown),
    );
    // And as a "proof" of their own, with something else as the old id.
    const beside = await forbidden(
      service.enterAsVisitor(token, shown, LEGACY_ID),
    );

    for (const body of [early, late, beside]) {
      expect(body.code).toBe(ShareLinkErrorCodes.VisitorInvalid);
      expect(body.message).toMatch(/Reload the page/);
      expect(body.message).not.toContain(shown);
    }
    expect(visitorRows).toHaveLength(1);
    // The visitor still has their own.
    expect(await service.authorizeChat(token, 'agent-1', PROOF)).toBe(listed);
  });

  it('refuses a proof too short to be one', async () => {
    const { service, token, visitorRows } = await shared();

    const body = await forbidden(
      service.authorizeChat(token, 'agent-1', 'abc'),
    );

    expect(body.code).toBe(ShareLinkErrorCodes.VisitorInvalid);
    expect(visitorRows).toHaveLength(0);
  });

  it('answers two first requests of one browser with one conversation', async () => {
    const { service, token, visitorSpies, visitorRows } = await shared();
    // Both looked before either wrote: the second write meets the first row.
    visitorSpies.findByProofHash
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    const [a, b] = await Promise.all([
      service.authorizeChat(token, 'agent-1', PROOF),
      service.authorizeChat(token, 'agent-1', PROOF),
    ]);

    expect(a).toBe(b);
    expect(visitorRows).toHaveLength(1);
  });

  it('notes that a visitor was seen at most once an hour', async () => {
    const { service, token, visitorRows, visitorSpies } = await shared();
    await service.authorizeChat(token, 'agent-1', PROOF);
    await service.authorizeChat(token, 'agent-1', PROOF);
    expect(visitorSpies.touch).not.toHaveBeenCalled();

    visitorRows[0].lastSeenAt = new Date(
      Date.now() - 61 * 60 * 1000,
    ).toISOString();
    await service.authorizeChat(token, 'agent-1', PROOF);

    expect(visitorSpies.touch).toHaveBeenCalledTimes(1);
  });

  // ── Visitors from before the change ─────────────────────────────────

  describe('a visitor from before the change', () => {
    it('keeps their conversation: the old id is exchanged for the proof presented with it', async () => {
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);

      const entry = await service.enterAsVisitor(token, PROOF, LEGACY_ID);

      expect(entry).toEqual({
        agentId: 'agent-1',
        channel: `share-${LEGACY_ID}`,
      });
      expect(visitorRows).toHaveLength(1);
      expect(visitorRows[0].legacy).toBe(true);
      expect(JSON.stringify(visitorRows)).not.toContain(PROOF);
      // The proof opens the conversation on every door from now on.
      expect(await service.authorizeChat(token, 'agent-1', PROOF)).toBe(
        `share-${LEGACY_ID}`,
      );
    });

    it('accepts the old id once: after the exchange it opens nothing', async () => {
      const { service, token, converse } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);
      await service.enterAsVisitor(token, PROOF, LEGACY_ID);

      // Presented as it used to be, by an old page or by whoever read it.
      const alone = await forbidden(
        service.authorizeChat(token, 'agent-1', LEGACY_ID),
      );
      // Presented for a second exchange, with a proof of somebody's own.
      const again = await forbidden(
        service.enterAsVisitor(token, OTHER_PROOF, LEGACY_ID),
      );

      for (const body of [alone, again]) {
        expect(body.code).toBe(ShareLinkErrorCodes.VisitorReplaced);
        expect(body.message).toMatch(/Reload the page/);
        // What somebody shut out of their own conversation can do.
        expect(body.message).toMatch(/tell the person who gave you the link/);
        expect(body.message).not.toContain(LEGACY_ID);
        expect(body.message).not.toContain(PROOF);
      }
      // The same browser asking again is simply itself.
      await expect(
        service.enterAsVisitor(token, PROOF, LEGACY_ID),
      ).resolves.toEqual({ agentId: 'agent-1', channel: `share-${LEGACY_ID}` });
    });

    it(`is served on the old id alone for ${SHARE_LEGACY_TAB_HOURS} hours after the release, each time written down`, async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const lastHour = new Date(
        Date.now() - (SHARE_LEGACY_TAB_HOURS * 60 - 1) * 60_000,
      );
      const { service, token, converse, visitorRows } = await shared(lastHour);
      converse('agent-1', `share-${LEGACY_ID}`);

      // A tab loaded before the release presents the id alone and cannot
      // keep a proof.
      expect(await service.authorizeChat(token, 'agent-1', LEGACY_ID)).toBe(
        `share-${LEGACY_ID}`,
      );
      await service.authorizeChat(token, 'agent-1', LEGACY_ID);

      // Nothing is stored for it: the name is never written down as a proof.
      expect(visitorRows).toHaveLength(0);
      const written = log.mock.calls
        .map((call) => String(call[0]))
        .filter((line) => line.includes('conversationId='));
      expect(written).toHaveLength(2);
      for (const line of written) {
        expect(line).toMatch(
          /linkId=\S+ conversationId=conversation-1 at=\d{4}-/,
        );
        expect(line).not.toContain(LEGACY_ID);
        expect(line).not.toContain(token);
      }
      jest.restoreAllMocks();
    });

    it(`is refused on the old id alone after those ${SHARE_LEGACY_TAB_HOURS} hours, and told to reload; the reloaded page still exchanges it`, async () => {
      const over = new Date(
        Date.now() - (SHARE_LEGACY_TAB_HOURS * 60 + 1) * 60_000,
      );
      const { service, token, converse, visitorRows } = await shared(over);
      converse('agent-1', `share-${LEGACY_ID}`);

      const body = await forbidden(
        service.authorizeChat(token, 'agent-1', LEGACY_ID),
      );

      expect(body.code).toBe(ShareLinkErrorCodes.PageOutdated);
      expect(body.message).toMatch(/Reload the page/);
      expect(body.message).not.toContain(LEGACY_ID);
      expect(visitorRows).toHaveLength(0);
      // The page after the reload presents a proof beside the id.
      await expect(
        service.enterAsVisitor(token, PROOF, LEGACY_ID),
      ).resolves.toEqual({ agentId: 'agent-1', channel: `share-${LEGACY_ID}` });
    });

    it(`is refused once ${SHARE_LEGACY_DOOR_DAYS} days have passed since the release`, async () => {
      const closed = new Date(
        Date.now() - (SHARE_LEGACY_DOOR_DAYS * DAY_MS + 60_000),
      );
      const { service, token, converse, visitorRows } = await shared(closed);
      converse('agent-1', `share-${LEGACY_ID}`);

      const alone = await forbidden(
        service.authorizeChat(token, 'agent-1', LEGACY_ID),
      );
      const exchange = await forbidden(
        service.enterAsVisitor(token, PROOF, LEGACY_ID),
      );

      for (const body of [alone, exchange]) {
        expect(body.code).toBe(ShareLinkErrorCodes.VisitorExpired);
        expect(body.message).toContain(`${SHARE_LEGACY_DOOR_DAYS} days`);
        expect(body.message).not.toContain(LEGACY_ID);
      }
      expect(visitorRows).toHaveLength(0);
      // Without the old id the same browser starts a new conversation.
      const fresh = await service.enterAsVisitor(token, PROOF);
      expect(fresh.channel).not.toBe(`share-${LEGACY_ID}`);
      expect(fresh.channel).toMatch(/^share-[A-Za-z0-9_-]{22}$/);
    });

    it('is still accepted on the last day', async () => {
      const lastDay = new Date(
        Date.now() - (SHARE_LEGACY_DOOR_DAYS * DAY_MS - 60_000),
      );
      const { service, token, converse } = await shared(lastDay);
      converse('agent-1', `share-${LEGACY_ID}`);

      await expect(
        service.enterAsVisitor(token, PROOF, LEGACY_ID),
      ).resolves.toEqual({ agentId: 'agent-1', channel: `share-${LEGACY_ID}` });
    });

    it('starts a new conversation when the old id names none', async () => {
      const { service, token, visitorRows } = await shared();

      const entry = await service.enterAsVisitor(token, PROOF, LEGACY_ID);

      expect(entry.channel).not.toBe(`share-${LEGACY_ID}`);
      expect(entry.channel).toMatch(/^share-[A-Za-z0-9_-]{22}$/);
      expect(visitorRows[0].legacy).toBe(false);
    });

    it('never makes the old id its own proof', async () => {
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);

      // A client that sends the same value twice has exchanged nothing.
      await service.enterAsVisitor(token, LEGACY_ID, LEGACY_ID);

      expect(visitorRows).toHaveLength(0);
    });

    it('moves a conversation an old page began after the release to the new proof', async () => {
      const { service, token, visitorRows } = await shared();
      // The old page's value named nothing, so it was taken as a proof.
      const begun = await service.authorizeChat(token, 'agent-1', LEGACY_ID);

      const entry = await service.enterAsVisitor(token, PROOF, LEGACY_ID);

      expect(entry.channel).toBe(begun);
      expect(visitorRows).toHaveLength(1);
      expect(await service.authorizeChat(token, 'agent-1', PROOF)).toBe(begun);
    });

    it('tells whoever holds sockets that an old id was exchanged, and remembers it', async () => {
      const { service, token, converse } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);
      const heard: unknown[] = [];
      const stop = service.onLegacyExchanged((exchange) => {
        // In memory before anyone is told: a handshake that asks now knows.
        expect(service.knownExchanged('agent-1', LEGACY_ID)).toBe(true);
        heard.push(exchange);
      });
      expect(service.knownExchanged('agent-1', LEGACY_ID)).toBe(false);

      await service.enterAsVisitor(token, PROOF, LEGACY_ID);
      stop();

      expect(heard).toEqual([
        {
          agentId: 'agent-1',
          channel: `share-${LEGACY_ID}`,
          legacyId: LEGACY_ID,
        },
      ]);
      expect(service.knownExchanged('agent-1', PROOF)).toBe(false);
      expect(service.knownExchanged('agent-2', LEGACY_ID)).toBe(false);
    });

    it('lets one of two exchanges of the same old id win, and tells the other', async () => {
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);

      const results = await Promise.allSettled([
        service.enterAsVisitor(token, PROOF, LEGACY_ID),
        service.enterAsVisitor(token, OTHER_PROOF, LEGACY_ID),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const lost = results.find((r) => r.status === 'rejected');
      expect(
        (
          (lost as PromiseRejectedResult).reason as ForbiddenException
        ).getResponse(),
      ).toMatchObject({ code: ShareLinkErrorCodes.VisitorReplaced });
      expect(visitorRows).toHaveLength(1);
    });
  });

  // ── How far the old id's door opens ─────────────────────────────────
  //
  // The old id is the suffix of a name the console, the logs and an export
  // show, and it is all a returning browser can present that this side can
  // check. So the door is as narrow as it goes: a conversation from before
  // the change, still open, that somebody was in lately; once; and written
  // down each time it is used or tried again.

  describe('the door an old id opens', () => {
    const lines = (spy: jest.SpyInstance) =>
      spy.mock.calls.map((call) => String(call[0]));

    afterEach(() => jest.restoreAllMocks());

    it(`is shut for a conversation that had no message for ${SHARE_LEGACY_RECENT_DAYS} days`, async () => {
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`, {
        lastMessageAt: new Date(
          Date.now() - (SHARE_LEGACY_RECENT_DAYS * DAY_MS + 60_000),
        ),
      });

      const alone = await forbidden(
        service.authorizeChat(token, 'agent-1', LEGACY_ID),
      );
      const exchange = await forbidden(
        service.enterAsVisitor(token, PROOF, LEGACY_ID),
      );

      for (const body of [alone, exchange]) {
        expect(body.code).toBe(ShareLinkErrorCodes.VisitorExpired);
        expect(body.message).toContain(`${SHARE_LEGACY_RECENT_DAYS} days`);
        expect(body.message).toMatch(/Reload the page/);
        expect(body.message).not.toContain(LEGACY_ID);
      }
      expect(visitorRows).toHaveLength(0);
      // Without the old id the same browser starts a new conversation.
      const fresh = await service.enterAsVisitor(token, PROOF);
      expect(fresh.channel).not.toBe(`share-${LEGACY_ID}`);
    });

    it('is open on the last of those days', async () => {
      const { service, token, converse } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`, {
        lastMessageAt: new Date(
          Date.now() - (SHARE_LEGACY_RECENT_DAYS * DAY_MS - 60_000),
        ),
      });

      await expect(
        service.enterAsVisitor(token, PROOF, LEGACY_ID),
      ).resolves.toEqual({ agentId: 'agent-1', channel: `share-${LEGACY_ID}` });
    });

    it('is shut for a conversation that was closed: its name alone is refused, and the reloaded page starts a new one', async () => {
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`, { archived: true });

      const alone = await forbidden(
        service.authorizeChat(token, 'agent-1', LEGACY_ID),
      );
      const entry = await service.enterAsVisitor(token, PROOF, LEGACY_ID);

      // The name is on display: it is never stored as a proof.
      expect(alone.code).toBe(ShareLinkErrorCodes.VisitorInvalid);
      expect(entry.channel).toMatch(/^share-[A-Za-z0-9_-]{22}$/);
      expect(entry.channel).not.toBe(`share-${LEGACY_ID}`);
      expect(visitorRows).toHaveLength(1);
      expect(visitorRows[0].legacy).toBe(false);
      // Still refused afterwards.
      await forbidden(service.authorizeChat(token, 'agent-1', LEGACY_ID));
    });

    it('is shut for a conversation that began after the change and lost its holder', async () => {
      const since = new Date(Date.now() - DAY_MS);
      const { service, token, converse, visitorRows } = await shared(since);
      // A name the server made up after the release, with no row for it.
      converse('agent-1', `share-${LEGACY_ID}`, {
        createdAt: new Date(Date.now() - 60 * 60 * 1000),
      });

      const alone = await forbidden(
        service.authorizeChat(token, 'agent-1', LEGACY_ID),
      );
      const entry = await service.enterAsVisitor(token, OTHER_PROOF, LEGACY_ID);

      expect(alone.code).toBe(ShareLinkErrorCodes.VisitorInvalid);
      expect(entry.channel).not.toBe(`share-${LEGACY_ID}`);
      expect(visitorRows).toHaveLength(1);
      expect(visitorRows[0].legacy).toBe(false);
    });

    it('writes one line for an exchange: the link, the row and the time, never the id or the proof', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);

      await service.enterAsVisitor(token, PROOF, LEGACY_ID);

      const row = visitorRows[0];
      const written = lines(log).filter((line) => line.includes(row.id));
      expect(written).toHaveLength(1);
      expect(written[0]).toContain(`linkId=${row.linkId}`);
      expect(written[0]).toContain(`visitorId=${row.id}`);
      expect(written[0]).toMatch(/at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      for (const line of [...lines(log), ...lines(warn)]) {
        expect(line).not.toContain(LEGACY_ID);
        expect(line).not.toContain(PROOF);
      }
      expect(lines(warn)).toHaveLength(0);
    });

    it('warns, naming the same link and row, each time an exchanged id is presented again', async () => {
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);
      await service.enterAsVisitor(token, PROOF, LEGACY_ID);
      const row = visitorRows[0];
      jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      // Alone, as an old page or a reader of the name presents it.
      await forbidden(service.authorizeChat(token, 'agent-1', LEGACY_ID));
      // For a second exchange.
      await forbidden(service.enterAsVisitor(token, OTHER_PROOF, LEGACY_ID));
      // By a socket whose handshake raced the exchange.
      expect(service.knownExchanged('agent-1', LEGACY_ID)).toBe(true);

      expect(lines(warn)).toHaveLength(3);
      for (const line of lines(warn)) {
        expect(line).toContain(`linkId=${row.linkId}`);
        expect(line).toContain(`visitorId=${row.id}`);
        expect(line).toMatch(/at=\d{4}-\d{2}-\d{2}T/);
        expect(line).not.toContain(LEGACY_ID);
        expect(line).not.toContain(PROOF);
        expect(line).not.toContain(OTHER_PROOF);
      }
    });

    it('warns for the exchange that lost to another one', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);

      await Promise.allSettled([
        service.enterAsVisitor(token, PROOF, LEGACY_ID),
        service.enterAsVisitor(token, OTHER_PROOF, LEGACY_ID),
      ]);

      expect(visitorRows).toHaveLength(1);
      expect(lines(warn)).toHaveLength(1);
      expect(lines(warn)[0]).toContain(`visitorId=${visitorRows[0].id}`);
    });

    it('does not refuse a browser twice: told once, it keeps the conversation it started instead', async () => {
      const { service, token, converse } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);
      // Somebody else exchanged the id first.
      await service.enterAsVisitor(token, OTHER_PROOF, LEGACY_ID);
      await forbidden(service.enterAsVisitor(token, PROOF, LEGACY_ID));
      const started = await service.enterAsVisitor(token, PROOF);
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      // Its next loads still carry the old id it keeps.
      const again = await service.enterAsVisitor(token, PROOF, LEGACY_ID);

      expect(again.channel).toBe(started.channel);
      expect(lines(warn)).toHaveLength(0);
    });

    it('gives the conversation back once the claim on it is deleted by hand', async () => {
      const { service, token, converse, visitorRows } = await shared();
      converse('agent-1', `share-${LEGACY_ID}`);
      // Somebody who read the name exchanged it; the visitor was shut out
      // and has started a new conversation since.
      await service.enterAsVisitor(token, OTHER_PROOF, LEGACY_ID);
      await forbidden(service.enterAsVisitor(token, PROOF, LEGACY_ID));
      const started = await service.enterAsVisitor(token, PROOF);
      expect(started.channel).not.toBe(`share-${LEGACY_ID}`);

      // The operator deletes the row the two log lines named.
      const claim = visitorRows.findIndex((row) => row.legacy);
      visitorRows.splice(claim, 1);

      // The visitor reloads the page: the same proof, the old id beside it.
      const back = await service.enterAsVisitor(token, PROOF, LEGACY_ID);

      expect(back.channel).toBe(`share-${LEGACY_ID}`);
      expect(await service.authorizeChat(token, 'agent-1', PROOF)).toBe(
        `share-${LEGACY_ID}`,
      );
      expect(visitorRows).toHaveLength(1);
      expect(visitorRows[0].legacy).toBe(true);
      // Whoever held the claim is a new visitor now.
      const theirs = await service.enterAsVisitor(token, OTHER_PROOF);
      expect(theirs.channel).not.toBe(`share-${LEGACY_ID}`);
    });
  });

  describe('enterAsVisitor', () => {
    it('answers a dead link like resolve does: one 404', async () => {
      const { service, token } = await shared();
      await service.revoke('agent-1', 'user-1');

      for (const dead of [token, 'sl_nope', '']) {
        const err = await service
          .enterAsVisitor(dead, PROOF)
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(NotFoundException);
        expect((err as NotFoundException).getResponse()).toEqual({
          code: ShareLinkErrorCodes.NotFound,
        });
      }
    });

    it('refuses a proof of the wrong shape before looking anything up', async () => {
      const { service, token, visitorSpies } = await shared();

      for (const proof of ['', 'short', 'a b'.repeat(10), 'x'.repeat(65)]) {
        const body = await forbidden(service.enterAsVisitor(token, proof));
        expect(body.code).toBe(ShareLinkErrorCodes.VisitorInvalid);
      }
      expect(visitorSpies.findByProofHash).not.toHaveBeenCalled();
    });
  });
});
