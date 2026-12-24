import {
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ShareLinkController } from './shareLink.controller';
import { ShareController } from './share.controller';
import {
  IShareLinkState,
  IShareResolved,
  ShareLinkErrorCodes,
  ShareLinkService,
} from './domain';
import { ShareResolveRequestDto, ShareVisitorRequestDto } from './dtos';
import { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import {
  JwtAuthGuard,
  ROLES_METADATA_KEY,
  RolesGuard,
} from '#/user/auth/guards';
import { UserRoleTypes } from '#/user/user/domain';

const AGENT = 'agent-1';
const AGENT_NAME = 'Support bot';
const AGENT_STATUS = 'running';
const SUB = 'user-1';
const OTHER_SUB = 'user-2';

/** Same shape the service mints (`sl_` + 43 base64url chars). */
const TOKEN_RE = /^sl_[A-Za-z0-9_-]{43}$/;
const UNKNOWN_TOKEN = `sl_${'z'.repeat(43)}`;

const CREATED_AT = '2026-09-07T10:00:00.000Z';
const ROTATED_AT = '2026-09-07T10:10:00.000Z';
const REVOKED_AT = '2026-09-07T10:20:00.000Z';

interface IFakeRow {
  token: string;
  createdAt: string;
  revokedAt: string | null;
  rotatedAt: string | null;
  rotationCount: number;
  updatedBy: string;
}

/**
 * An in-memory stand-in for ShareLinkService. Every method is a jest.fn (so
 * the specs can assert what the controller forwarded) but it also *behaves*
 * like the real service — share is idempotent while active, regenerate always
 * rotates, revoke hides the token — because the controller contract the tasks
 * describe ("POST twice returns the same token", "POST after revoke returns a
 * new one") is only observable across several calls.
 */
function makeService() {
  const rows = new Map<string, IFakeRow>();
  const agents = new Map([[AGENT, { name: AGENT_NAME, status: AGENT_STATUS }]]);
  let minted = 0;

  // Deterministic, still `sl_` + 43 url-safe chars.
  const mint = () => `sl_${String(minted++).padStart(43, 'q')}`;

  const state = (row?: IFakeRow): IShareLinkState => {
    if (!row) {
      return {
        active: false,
        token: null,
        createdAt: null,
        revokedAt: null,
        rotatedAt: null,
        rotationCount: 0,
      };
    }
    const active = row.revokedAt === null;
    return {
      active,
      token: active ? row.token : null,
      createdAt: row.createdAt,
      revokedAt: row.revokedAt,
      rotatedAt: row.rotatedAt,
      rotationCount: row.rotationCount,
    };
  };

  const requireAgent = (agentId: string): void => {
    if (!agents.has(agentId)) throw new NotFoundException('Agent not found');
  };

  const rotateOrCreate = (agentId: string, userId: string): IFakeRow => {
    const row = rows.get(agentId);
    if (!row) {
      const fresh: IFakeRow = {
        token: mint(),
        createdAt: CREATED_AT,
        revokedAt: null,
        rotatedAt: null,
        rotationCount: 0,
        updatedBy: userId,
      };
      rows.set(agentId, fresh);
      return fresh;
    }
    row.token = mint();
    row.revokedAt = null;
    row.rotatedAt = ROTATED_AT;
    row.rotationCount += 1;
    row.updatedBy = userId;
    return row;
  };

  const getState = jest.fn((agentId: string): Promise<IShareLinkState> => {
    requireAgent(agentId);
    return Promise.resolve(state(rows.get(agentId)));
  });

  const share = jest.fn(
    (agentId: string, userId: string): Promise<IShareLinkState> => {
      requireAgent(agentId);
      const row = rows.get(agentId);
      if (row && !row.revokedAt) return Promise.resolve(state(row));
      return Promise.resolve(state(rotateOrCreate(agentId, userId)));
    },
  );

  const regenerate = jest.fn(
    (agentId: string, userId: string): Promise<IShareLinkState> => {
      requireAgent(agentId);
      return Promise.resolve(state(rotateOrCreate(agentId, userId)));
    },
  );

  const revoke = jest.fn(
    (agentId: string, userId: string): Promise<IShareLinkState> => {
      requireAgent(agentId);
      const row = rows.get(agentId);
      if (!row || row.revokedAt) return Promise.resolve(state(row));
      row.revokedAt = REVOKED_AT;
      row.updatedBy = userId;
      return Promise.resolve(state(row));
    },
  );

  const resolveForVisitor = jest.fn(
    (token: string): Promise<IShareResolved> => {
      const notFound = new NotFoundException({
        code: ShareLinkErrorCodes.NotFound,
      });
      for (const [agentId, row] of rows) {
        if (row.token !== token || row.revokedAt) continue;
        const agent = agents.get(agentId);
        if (!agent) return Promise.reject(notFound);
        return Promise.resolve({
          agentId,
          agentName: agent.name,
          agentStatus: agent.status,
          description: 'Answers questions about orders.',
          // Deliberate extra keys, top level and nested: the controller must
          // not pass any of them through.
          skills: [{ title: 'Orders', description: null, body: 'do-not-leak' }],
          exampleQuestions: ['Where is my order?'],
          limits: { perMinute: null, perHour: 20, perDay: 100, used: 7 },
          attachments: {
            maxPerMessage: 5,
            maxFileBytes: 10,
            maxMessageBytes: 25,
            kinds: ['image'],
            bucket: 'do-not-leak',
          },
          secret: 'do-not-leak',
        } as unknown as IShareResolved);
      }
      return Promise.reject(notFound);
    },
  );

  // Answers with more than the route may pass on, like the one above.
  const enterAsVisitor = jest.fn(
    (token: string, _proof: string, legacyId?: string) => {
      for (const [agentId, row] of rows) {
        if (row.token !== token || row.revokedAt) continue;
        return Promise.resolve({
          agentId,
          channel: legacyId
            ? `share-${legacyId}`
            : 'share-made-up-by-the-server',
          proofHash: 'do-not-leak',
        });
      }
      return Promise.reject(
        new NotFoundException({ code: ShareLinkErrorCodes.NotFound }),
      );
    },
  );

  const service = {
    getState,
    share,
    regenerate,
    revoke,
    resolveForVisitor,
    enterAsVisitor,
  } as unknown as ShareLinkService;

  return {
    service,
    getState,
    share,
    regenerate,
    revoke,
    resolveForVisitor,
    enterAsVisitor,
  };
}

function makeControllers() {
  const stubs = makeService();
  return {
    ...stubs,
    owner: new ShareLinkController(stubs.service),
    visitor: new ShareController(stubs.service),
  };
}

type AuthedRequest = Request & { user?: IAuthTokenPayload };

const req = (sub: string | null = SUB): AuthedRequest =>
  ({
    user: sub
      ? ({ sub, email: '', roles: [] } as IAuthTokenPayload)
      : undefined,
  }) as AuthedRequest;

/** Reject-and-return so the body of two failures can be compared byte for byte. */
async function rejection(
  run: () => Promise<unknown>,
): Promise<NotFoundException> {
  try {
    await run();
  } catch (err) {
    return err as NotFoundException;
  }
  throw new Error('expected the call to reject');
}

describe('ShareLinkController (owner side)', () => {
  it('returns the empty state for an agent that was never shared', async () => {
    const { owner } = makeControllers();
    await expect(owner.get(AGENT)).resolves.toEqual({
      active: false,
      token: null,
      createdAt: null,
      revokedAt: null,
      rotatedAt: null,
      rotationCount: 0,
    });
  });

  it('POST returns the same token twice for an active link', async () => {
    const { owner, share } = makeControllers();
    const first = await owner.create(AGENT, req());
    const second = await owner.create(AGENT, req());

    expect(first.token).toMatch(TOKEN_RE);
    expect(second.token).toBe(first.token);
    expect(second.active).toBe(true);
    expect(second.rotationCount).toBe(0);
    expect(share).toHaveBeenCalledTimes(2);
  });

  it('GET reads back the link the owner just created', async () => {
    const { owner } = makeControllers();
    const created = await owner.create(AGENT, req());
    const read = await owner.get(AGENT);

    expect(read).toEqual(created);
    expect(read.createdAt).toBe(CREATED_AT);
  });

  it('returns exactly the documented ShareLinkDto fields', async () => {
    // The service state is poisoned with fields that must never reach the
    // wire — createdBy is an internal audit column, secret is nonsense.
    const poisoned = {
      getState: jest.fn(() =>
        Promise.resolve({
          active: true,
          token: `sl_${'q'.repeat(43)}`,
          createdAt: CREATED_AT,
          revokedAt: null,
          rotatedAt: null,
          rotationCount: 0,
          createdBy: SUB,
          secret: 'do-not-leak',
        } as unknown as IShareLinkState),
      ),
    } as unknown as ShareLinkService;

    const res = await new ShareLinkController(poisoned).get(AGENT);

    expect(Object.keys(res).sort()).toEqual([
      'active',
      'createdAt',
      'revokedAt',
      'rotatedAt',
      'rotationCount',
      'token',
    ]);
  });

  it('passes req.user.sub as the userId on every mutating route', async () => {
    const { owner, share, regenerate, revoke } = makeControllers();
    await owner.create(AGENT, req());
    expect(share).toHaveBeenCalledWith(AGENT, SUB);

    await owner.regenerate(AGENT, req(OTHER_SUB));
    expect(regenerate).toHaveBeenCalledWith(AGENT, OTHER_SUB);

    await owner.revoke(AGENT, req(OTHER_SUB));
    expect(revoke).toHaveBeenCalledWith(AGENT, OTHER_SUB);
  });

  it('refuses a request that carries no authenticated user', async () => {
    const { owner, share } = makeControllers();
    await expect(owner.create(AGENT, req(null))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(share).not.toHaveBeenCalled();
  });

  it('404s every route for an unknown agent', async () => {
    const { owner } = makeControllers();
    await expect(owner.get('nope')).rejects.toBeInstanceOf(NotFoundException);
    await expect(owner.create('nope', req())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(owner.regenerate('nope', req())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(owner.revoke('nope', req())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('ShareLinkController rotation and revocation', () => {
  it('regenerate returns a different token and rotationCount + 1', async () => {
    const { owner } = makeControllers();
    const created = await owner.create(AGENT, req());
    const rotated = await owner.regenerate(AGENT, req());

    expect(rotated.token).toMatch(TOKEN_RE);
    expect(rotated.token).not.toBe(created.token);
    expect(rotated.rotationCount).toBe(created.rotationCount + 1);
    expect(rotated.active).toBe(true);
    expect(rotated.rotatedAt).toBe(ROTATED_AT);
  });

  it('revoke returns active: false and token: null', async () => {
    const { owner } = makeControllers();
    await owner.create(AGENT, req());
    const revoked = await owner.revoke(AGENT, req());

    expect(revoked.active).toBe(false);
    expect(revoked.token).toBeNull();
    expect(revoked.revokedAt).toBe(REVOKED_AT);
  });

  it('revoke twice resolves and is idempotent', async () => {
    const { owner } = makeControllers();
    await owner.create(AGENT, req());
    const once = await owner.revoke(AGENT, req());
    const twice = await owner.revoke(AGENT, req());

    expect(twice).toEqual(once);
  });

  it('POST after revoke returns a new token', async () => {
    const { owner } = makeControllers();
    const created = await owner.create(AGENT, req());
    await owner.revoke(AGENT, req());
    const reshared = await owner.create(AGENT, req());

    expect(reshared.active).toBe(true);
    expect(reshared.token).toMatch(TOKEN_RE);
    expect(reshared.token).not.toBe(created.token);
    expect(reshared.revokedAt).toBeNull();
  });
});

describe('ShareController.resolve (visitor side)', () => {
  it('returns exactly the allowlisted fields, at every level', async () => {
    const { owner, visitor, resolveForVisitor } = makeControllers();
    const created = await owner.create(AGENT, req());
    const token = created.token as string;

    const res = await visitor.resolve({ token });

    // toEqual is exact about keys: `used`, `body`, `bucket` and `secret`
    // from the stub would each fail it.
    expect(res).toEqual({
      agentId: AGENT,
      agentName: AGENT_NAME,
      agentStatus: AGENT_STATUS,
      description: 'Answers questions about orders.',
      skills: [{ title: 'Orders', description: null }],
      exampleQuestions: ['Where is my order?'],
      limits: { perMinute: null, perHour: 20, perDay: 100 },
      attachments: {
        maxPerMessage: 5,
        maxFileBytes: 10,
        maxMessageBytes: 25,
        kinds: ['image'],
      },
    });
    expect(JSON.stringify(res)).not.toContain('do-not-leak');
    expect(resolveForVisitor).toHaveBeenCalledWith(token);
  });

  it('answers a revoked and an unknown token with identical 404s', async () => {
    const { owner, visitor } = makeControllers();
    const created = await owner.create(AGENT, req());
    const token = created.token as string;
    await owner.revoke(AGENT, req());

    const revoked = await rejection(() => visitor.resolve({ token }));
    const unknown = await rejection(() =>
      visitor.resolve({ token: UNKNOWN_TOKEN }),
    );

    expect(revoked).toBeInstanceOf(NotFoundException);
    expect(unknown).toBeInstanceOf(NotFoundException);
    expect(revoked.getStatus()).toBe(404);
    expect(unknown.getStatus()).toBe(revoked.getStatus());
    expect(revoked.getResponse()).toEqual({ code: 'SHARE_LINK_NOT_FOUND' });
    expect(unknown.getResponse()).toEqual(revoked.getResponse());
  });
});

describe('ShareController.enter (the visitor and their proof, RANCH-79)', () => {
  const PROOF = 'pRoofOfThisBrowser0001';
  const LEGACY_ID = 'oLdVisitorIdFromBefore';

  it('answers with the name of the conversation and nothing else', async () => {
    const { owner, visitor, enterAsVisitor } = makeControllers();
    const token = (await owner.create(AGENT, req())).token as string;

    const res = await visitor.enter({ token, proof: PROOF });

    // toEqual is exact about keys: `agentId` and `proofHash` from the stub
    // would each fail it.
    expect(res).toEqual({ conversation: 'share-made-up-by-the-server' });
    expect(JSON.stringify(res)).not.toContain(PROOF);
    expect(enterAsVisitor).toHaveBeenCalledWith(token, PROOF, undefined);
  });

  it('hands the old id to the service beside the proof', async () => {
    const { owner, visitor, enterAsVisitor } = makeControllers();
    const token = (await owner.create(AGENT, req())).token as string;

    const res = await visitor.enter({
      token,
      proof: PROOF,
      legacyId: LEGACY_ID,
    });

    expect(res).toEqual({ conversation: `share-${LEGACY_ID}` });
    expect(enterAsVisitor).toHaveBeenCalledWith(token, PROOF, LEGACY_ID);
  });

  it("passes the service's refusal on as it is: a dead link is the 404 of resolve", async () => {
    const { visitor } = makeControllers();

    const unknown = await rejection(() =>
      visitor.enter({ token: UNKNOWN_TOKEN, proof: PROOF }),
    );

    expect(unknown).toBeInstanceOf(NotFoundException);
    expect(unknown.getResponse()).toEqual({ code: 'SHARE_LINK_NOT_FOUND' });
  });
});

describe('ShareVisitorRequestDto', () => {
  const TOKEN = 'sl_mCV1jC5G3nre2dz7hEx7Y8PnbwfyZTVaTKJ8L2SAaDU';
  const PROOF = 'pRoofOfThisBrowser0001';
  const errorsFor = (body: Record<string, unknown>) =>
    validate(plainToInstance(ShareVisitorRequestDto, body));

  it('accepts a token and a proof, with or without an old id', async () => {
    await expect(
      errorsFor({ token: TOKEN, proof: PROOF }),
    ).resolves.toHaveLength(0);
    await expect(
      errorsFor({ token: TOKEN, proof: PROOF, legacyId: 'v-123' }),
    ).resolves.toHaveLength(0);
  });

  it.each([
    ['missing', undefined],
    ['shorter than a proof', 'a'.repeat(21)],
    ['too long', 'a'.repeat(65)],
    ['an illegal character', `${'a'.repeat(21)}/`],
    ['not a string', 42],
  ])('rejects a proof that is %s', async (_label, proof) => {
    await expect(errorsFor({ token: TOKEN, proof })).resolves.not.toHaveLength(
      0,
    );
  });

  it.each([
    ['empty', ''],
    ['too long', 'a'.repeat(65)],
    ['an illegal character', 'a b'],
    ['not a string', 7],
  ])('rejects an old id that is %s', async (_label, legacyId) => {
    await expect(
      errorsFor({ token: TOKEN, proof: PROOF, legacyId }),
    ).resolves.not.toHaveLength(0);
  });

  it('rejects a malformed token', async () => {
    await expect(
      errorsFor({ token: 'sl_short', proof: PROOF }),
    ).resolves.not.toHaveLength(0);
  });
});

describe('ShareResolveRequestDto', () => {
  const errorsFor = (token: unknown) =>
    validate(plainToInstance(ShareResolveRequestDto, { token }));

  it('accepts a well-formed share token', async () => {
    await expect(
      errorsFor('sl_mCV1jC5G3nre2dz7hEx7Y8PnbwfyZTVaTKJ8L2SAaDU'),
    ).resolves.toHaveLength(0);
  });

  it.each([
    ['no prefix', 'mCV1jC5G3nre2dz7hEx7Y8PnbwfyZTVaTKJ8L2SAaDU'],
    ['too short', `sl_${'a'.repeat(42)}`],
    ['too long', `sl_${'a'.repeat(44)}`],
    ['illegal character', `sl_${'a'.repeat(42)}$`],
    ['empty', ''],
  ])('rejects a token with %s', async (_label, token) => {
    await expect(errorsFor(token)).resolves.not.toHaveLength(0);
  });

  it('rejects a non-string token', async () => {
    await expect(errorsFor(42)).resolves.not.toHaveLength(0);
  });
});

describe('route status codes', () => {
  // Every share-link route answers 200, which is what @ApiOkResponse (and
  // therefore the generated SDK) promises — including the two POSTs, whose
  // Nest default would be 201. Both are idempotent: create usually hands back
  // a link that already existed, regenerate replaces one in place.
  // The handler is read off the prototype by name rather than referenced
  // directly, so no unbound method is ever passed around.
  const httpCode = (ctor: { prototype: object }, method: string): unknown => {
    const handler: unknown = Object.getOwnPropertyDescriptor(
      ctor.prototype,
      method,
    )?.value;
    return Reflect.getMetadata(HTTP_CODE_METADATA, handler as object);
  };

  const ROUTES: [string, { prototype: object }, string][] = [
    ['createAgentShareLink', ShareLinkController, 'create'],
    ['regenerateAgentShareLink', ShareLinkController, 'regenerate'],
    ['revokeAgentShareLink', ShareLinkController, 'revoke'],
    ['resolveShareLink', ShareController, 'resolve'],
    ['enterShareConversation', ShareController, 'enter'],
  ];

  it.each(ROUTES)('%s answers 200', (_operationId, ctor, method) => {
    expect(httpCode(ctor, method)).toBe(200);
  });

  it('leaves GET on its default (no explicit @HttpCode)', () => {
    // Proves the assertions above are reading real metadata, not a constant.
    expect(httpCode(ShareLinkController, 'get')).toBeUndefined();
  });
});

describe('owner routes are console users only', () => {
  // Agent runtimes carry a perfectly valid JWT (`sub=agent:<id>`,
  // `roles: ['Agent']`), so JwtAuthGuard on its own would let an agent mint or
  // revoke its own public link. The class pairs RolesGuard with @Roles(User):
  // `hasAtLeastRole` admits Owner/Admin/User and matches Agent exactly, so the
  // User threshold means "any human console user, no runtime".

  /** Read off the prototype by name so no unbound method is passed around. */
  const handlerOf = (method: string): object =>
    Object.getOwnPropertyDescriptor(ShareLinkController.prototype, method)
      ?.value as object;

  /** Exactly what RolesGuard reads: the controller's own metadata, plus a
   *  request carrying these roles. */
  const contextFor = (roles: UserRoleTypes[]): ExecutionContext =>
    ({
      getHandler: () => handlerOf('create'),
      getClass: () => ShareLinkController,
      switchToHttp: () => ({
        getRequest: () => ({ user: { sub: SUB, email: '', roles } }),
      }),
    }) as unknown as ExecutionContext;

  const guard = new RolesGuard(new Reflector());

  it('runs RolesGuard after JwtAuthGuard on the whole controller', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, ShareLinkController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
  });

  it('declares the User role threshold at class level', () => {
    expect(
      Reflect.getMetadata(ROLES_METADATA_KEY, ShareLinkController),
    ).toEqual([UserRoleTypes.User]);
  });

  it('refuses an agent-runtime token', () => {
    expect(() => guard.canActivate(contextFor([UserRoleTypes.Agent]))).toThrow(
      ForbiddenException,
    );
  });

  it.each([[UserRoleTypes.Owner], [UserRoleTypes.Admin], [UserRoleTypes.User]])(
    'lets a %s through',
    (role) => {
      expect(guard.canActivate(contextFor([role]))).toBe(true);
    },
  );

  it('refuses a token that carries no roles at all', () => {
    expect(() => guard.canActivate(contextFor([]))).toThrow(ForbiddenException);
  });
});
