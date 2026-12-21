import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ShareLinkService } from '#/agent/shareLink/domain';
import { BridleController } from './bridle.controller';
import { BridleAttachmentService } from './domain';
import type { ConsoleReachService } from './domain';
import type {
  IAttachmentRequester,
  IBridleAttachment,
  IBridleStoredAttachment,
  BridlePart,
} from './domain';
import type { IChatAuthRequest } from './guards/bridleChatAuth.guard';

/**
 * Chat identity on the HTTP path. Everything here is about WHO the hub is told
 * is talking: a share visitor must arrive as `share-<visitorId>` so the agent
 * runtime keys approval and history on one stable channel, and a token that no
 * longer works must fail loudly instead of being demoted to an anonymous
 * throwaway id — a silent demotion would look like a working chat that has
 * quietly lost its history.
 */

interface IRegistered {
  clientId: string;
  agentId: string;
  socketId: string;
}

interface IStubs {
  verify?: (token: string) => Record<string, unknown>;
  authorizeChat?: (
    token: string,
    agentId: string,
    visitorId: string,
  ) => Promise<string>;
  /** Closing a conversation (CLEAN-136). Defaults: a reachable, idle agent
   *  and no stored conversation — the route's long-standing early return. */
  agentConnected?: boolean;
  turnOpen?: boolean;
  syncFails?: boolean;
  /** What the live session file holds; undefined = it does not exist. */
  liveContent?: string;
  deleteLiveFails?: boolean;
  indexMoveFails?: boolean;
  /** The agent's request limit is full (CLEAN-224): the hub refuses the send. */
  rateLimited?: { retryAfterMs: number; window: 'minute' | 'hour' | 'day' };
  /** Room left in the tightest limit window; undefined = the agent has no limits. */
  limitRemaining?: { remaining: number; resetSec: number };
  /** Stands in for `ConsoleReachService.admits` (CLEAN-231); default: yes. */
  admits?: (session: unknown, agentId: string) => Promise<boolean>;
  /**
   * Stands in for `ConsoleReachService.manages` (CLEAN-236). Default: a
   * console session manages the agent, nobody else does.
   */
  manages?: (session: unknown, agentId: string) => Promise<boolean>;
  /** The console sessions that were ended (RANCH-79); default: none. */
  ended?: string[];
  /** What the attachment store answers for a download; default: nothing. */
  storedAttachment?: IBridleStoredAttachment;
}

function makeController(stubs: IStubs = {}) {
  const registered: IRegistered[] = [];
  const sent: Array<{ clientId: string; agentId: string; text: string }> = [];
  /** The options each send carried, refused ones included. */
  const sendOptions: Array<Record<string, unknown>> = [];
  /** The order the archive route did things in, across hub, files and index. */
  const order: string[] = [];

  const hub = {
    registerClient: (
      clientId: string,
      agentId: string,
      socketId: string,
      onEvent: (data: unknown) => void,
    ) => {
      registered.push({ clientId, agentId, socketId });
      // Answer immediately so `message/sync` resolves without its 120 s wait.
      setImmediate(() =>
        onEvent({ type: 'message', text: 'pong', messageId: 'm1', ts: 1 }),
      );
    },
    unregisterClient: jest.fn(),
    isAgentConnected: jest.fn(() => stubs.agentConnected ?? true),
    isTurnOpen: jest.fn(() => stubs.turnOpen ?? false),
    syncAgent: jest.fn(async (_agentId: string, _timeoutMs?: number) => {
      order.push('sync');
      if (stubs.syncFails) throw new Error('Sync timed out');
      return { agentOnline: true, pushed: 1 };
    }),
    resetConversation: jest.fn((_agentId: string, _clientId: string) => {
      order.push('reset');
    }),
    sendToAgent: (
      clientId: string,
      agentId: string,
      text: string,
      _parts: BridlePart[],
      _attachments?: IBridleAttachment[],
      options?: Record<string, unknown>,
    ) => {
      sendOptions.push(options ?? {});
      if (stubs.rateLimited) {
        return {
          status: 'rejected',
          code: 'RATE_LIMITED',
          ...stubs.rateLimited,
        };
      }
      sent.push({ clientId, agentId, text });
      return { status: 'accepted', messageId: 'sent-1', ts: 1 };
    },
    limitRemaining: () => stubs.limitRemaining ?? null,
    // The status routes. The counts are what the hub knows; who is told
    // them is the controller's question (RANCH-79). `health` answers with a
    // count on purpose, as a hub that still had one would.
    health: () => ({ ok: true, agentConnected: true, browserClients: 9 }),
    agentHealth: (agentId: string) => ({
      ok: true,
      agentConnected: true,
      browserClients: 3,
      agentId,
    }),
    listAgents: () => [
      { agentId: 'agent-1', clients: 3 },
      { agentId: 'agent-2', clients: 5 },
    ],
  };

  const jwt = {
    verify:
      stubs.verify ??
      (() => {
        throw new Error('invalid token');
      }),
  } as unknown as JwtService;

  const shareCalls: Array<[string, string, string]> = [];
  const shareLinks = {
    authorizeChat: async (
      token: string,
      agentId: string,
      visitorId: string,
    ) => {
      shareCalls.push([token, agentId, visitorId]);
      if (stubs.authorizeChat) {
        return stubs.authorizeChat(token, agentId, visitorId);
      }
      return `share-${visitorId}`;
    },
  } as unknown as ShareLinkService;

  const expandCalls: IAttachmentRequester[] = [];
  const attachments = {
    expand: async (
      _agentId: string,
      text: string,
      _ids: string[] | undefined,
      requester: IAttachmentRequester,
    ) => {
      expandCalls.push(requester);
      return { text, parts: [], attachments: [] };
    },
    upload: async (input: { owner?: string }) => ({ owner: input.owner }),
    fetchFor: async (
      _agentId: string,
      _id: string,
      requester: IAttachmentRequester,
    ) => {
      fetchCalls.push(requester);
      return stubs.storedAttachment ?? null;
    },
  } as unknown as BridleAttachmentService;

  const fetchCalls: IAttachmentRequester[] = [];
  const fileCalls: Array<{ op: string; path: string }> = [];
  const fileGateway = {
    delete: async (_agentId: string, path: string) => {
      fileCalls.push({ op: 'delete', path });
      order.push(path.endsWith('.archived.jsonl') ? 'undo' : 'delete');
      if (stubs.deleteLiveFails && !path.endsWith('.archived.jsonl')) {
        throw new Error('storage unavailable');
      }
    },
    read: async (_agentId: string, path: string) => {
      fileCalls.push({ op: 'read', path });
      order.push('read');
      if (stubs.liveContent !== undefined) {
        return { content: stubs.liveContent };
      }
      // "Nothing to archive" — the archive route's documented early return.
      throw Object.assign(new Error('not found'), { status: 404 });
    },
    saveRaw: async (_agentId: string, path: string, _content: string) => {
      fileCalls.push({ op: 'saveRaw', path });
      order.push('save');
    },
  };
  const transcriptReader = {
    read: async (_agentId: string, path: string) => {
      fileCalls.push({ op: 'transcript', path });
      return [];
    },
  };

  // The synchronous wait moved into BridleSyncService (CLEAN-74). The stub
  // records into the same `registered` list the hub does and forwards to
  // `sendToAgent`, because what these cases check is which chat identity the
  // controller resolved — that question outlived the refactor.
  const sync = {
    sendAndAwait: jest.fn(
      async (input: {
        clientId: string;
        agentId: string;
        text: string;
        source?: string;
      }) => {
        registered.push({
          clientId: input.clientId,
          agentId: input.agentId,
          socketId: 'sync-stub',
        });
        // The real service refuses its own way and returns at once
        // (bridleSync.service.spec.ts); here only what the controller does
        // with that outcome is under test.
        sendOptions.push({ source: input.source, silentRefusal: true });
        if (stubs.rateLimited) {
          return {
            text: '',
            messageId: '',
            ts: 1,
            timedOut: false,
            rateLimited: stubs.rateLimited,
          };
        }
        sent.push({
          clientId: input.clientId,
          agentId: input.agentId,
          text: input.text,
        });
        return { text: 'pong', messageId: 'm1', ts: 1, timedOut: false };
      },
    ),
  };

  // Proposals (CLEAN-112): the transcript replay asks for them and tolerates
  // an empty answer; the fixture never raises one.
  const proposals = {
    listForChat: jest.fn(async () => []),
    toViews: jest.fn(async () => []),
  };

  // The chat index (CLEAN-136): closing a conversation moves its row.
  const chats = {
    // Deleting a conversation removes its row (CLEAN-272).
    deleteSession: jest.fn(async (_agentId: string, _key: string) => {
      if (stubs.indexMoveFails) throw new Error('database unavailable');
      return true;
    }),
    archiveSession: jest.fn(
      async (_agentId: string, _key: string, _archivedKey: string) => {
        order.push('index');
        if (stubs.indexMoveFails) throw new Error('database unavailable');
      },
    ),
  };

  const admits = jest.fn(
    stubs.admits ??
      ((_session: unknown, _agentId: string) => Promise.resolve(true)),
  );
  const manages = jest.fn(
    stubs.manages ??
      ((session: unknown, _agentId: string) => Promise.resolve(!!session)),
  );

  const controller = new BridleController(
    hub as never,
    jwt,
    fileGateway as never,
    transcriptReader as never,
    attachments,
    shareLinks,
    sync as never,
    proposals as never,
    chats as never,
    // Sources (CLEAN-138) pass the page through untouched here; the overlay
    // has its own spec in chat/domain/chatSource.service.spec.ts.
    { attach: async (m: unknown) => m } as never,
    // The reader-facing source gate has its own spec (domain/sourceAccess.service.spec.ts).
    {} as never,
    // Acting tokens (CLEAN-232) have their own spec (bridle.acting.spec.ts).
    { mint: async () => 'acting-token' } as never,
    // The access lists (CLEAN-231): everybody is admitted and nothing is
    // filtered unless a test says otherwise.
    {
      admits,
      // The lists' answer; the public-agent rule has its own spec (RANCH-85).
      admitsFrom: (session: unknown, agentId: string) =>
        admits(session, agentId),
      manages,
      ended: (session: { sid: string } | null) =>
        Promise.resolve(!!session && (stubs.ended ?? []).includes(session.sid)),
      reached: jest.fn((_session: unknown, items: unknown[]) =>
        Promise.resolve(items),
      ),
      subjectOf: jest.fn().mockReturnValue(null),
      onChanged: jest.fn().mockReturnValue(() => undefined),
    } as unknown as ConsoleReachService,
  );

  // The two message routes take the response object since CLEAN-224 (they set
  // `Retry-After` and the pacing headers on it). Most tests here are about
  // identity and never look at headers, so they may leave it out.
  const noHeaders = { setHeader: () => undefined } as never;
  const real = {
    sendMessage: controller.sendMessage.bind(controller),
    sendMessageSync: controller.sendMessageSync.bind(controller),
  };
  type MessageBody = Parameters<BridleController['sendMessage']>[2];
  const lenient = Object.assign(controller, {
    sendMessage: (
      agentId: string,
      req: Record<string, unknown>,
      body: MessageBody,
      res: never = noHeaders,
    ) => real.sendMessage(agentId, req, body, res),
    sendMessageSync: (
      agentId: string,
      req: Record<string, unknown>,
      body: MessageBody,
      res: never = noHeaders,
    ) => real.sendMessageSync(agentId, req, body, res),
  });

  return {
    controller: lenient,
    hub,
    admits,
    chats,
    order,
    registered,
    sent,
    sendOptions,
    shareCalls,
    expandCalls,
    fetchCalls,
    fileCalls,
  };
}

function request(headers: Record<string, string>): Record<string, unknown> {
  return { headers };
}

const AGENT = 'agent-1';
const SHARE_HEADERS = {
  'x-share-token': 'sl_live',
  'x-share-visitor': 'visitor-7',
};

describe('BridleController — share visitors on message/sync', () => {
  it('registers the visitor on the hub under their share client id', async () => {
    const { controller, registered, sent, shareCalls } = makeController();

    await controller.sendMessageSync(AGENT, request(SHARE_HEADERS), {
      text: 'hello',
    } as never);

    expect(registered).toHaveLength(1);
    expect(registered[0].clientId).toBe('share-visitor-7');
    expect(sent[0].clientId).toBe('share-visitor-7');
    // Validated against the agent in the path, on this very request.
    expect(shareCalls).toEqual([['sl_live', AGENT, 'visitor-7']]);
  });

  it('uses the same identity on the fire-and-forget route', async () => {
    const { controller, sent } = makeController();

    await controller.sendMessage(AGENT, request(SHARE_HEADERS), {
      text: 'hello',
    } as never);

    expect(sent[0].clientId).toBe('share-visitor-7');
  });
});

describe('BridleController — rejected share tokens', () => {
  it('answers 403 SHARE_LINK_INVALID for a revoked token and never reaches the hub', async () => {
    const { controller, registered } = makeController({
      authorizeChat: () =>
        Promise.reject(new ForbiddenException({ code: 'SHARE_LINK_INVALID' })),
    });

    await expect(
      controller.sendMessageSync(
        AGENT,
        request({ ...SHARE_HEADERS, 'x-share-token': 'sl_dead' }),
        { text: 'hello' } as never,
      ),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_LINK_INVALID' },
    });

    expect(registered).toHaveLength(0);
  });

  it('rejects a token minted for another agent', async () => {
    // The service compares the link's agentId with the path param; the
    // controller must hand it the path param and nothing else.
    const { controller, registered, shareCalls } = makeController({
      authorizeChat: (_t, agentId) =>
        agentId === 'agent-2'
          ? Promise.resolve('share-visitor-7')
          : Promise.reject(
              new ForbiddenException({ code: 'SHARE_LINK_INVALID' }),
            ),
    });

    await expect(
      controller.sendMessageSync(AGENT, request(SHARE_HEADERS), {
        text: 'hello',
      } as never),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_LINK_INVALID' },
    });
    expect(shareCalls[0][1]).toBe(AGENT);
    expect(registered).toHaveLength(0);
  });

  it('never falls back to an anonymous id when the token is present but bad', async () => {
    // The whole point of the 403: a demotion to `sync-<uuid>` would look like
    // a working chat that silently lost its history.
    const { controller, sent } = makeController({
      authorizeChat: () =>
        Promise.reject(
          new ForbiddenException({ code: 'SHARE_VISITOR_INVALID' }),
        ),
    });

    await expect(
      controller.sendMessage(
        AGENT,
        request({ 'x-share-token': 'sl_live', 'x-share-visitor': 'not ok!' }),
        { text: 'hello' } as never,
      ),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_VISITOR_INVALID' },
    });
    expect(sent).toHaveLength(0);
  });
});

describe('BridleController — identity precedence', () => {
  it('lets a valid JWT win over share headers that ride along', async () => {
    const { controller, registered, shareCalls } = makeController({
      verify: () => ({ sub: 'user-1', sid: 'session-1', roles: ['User'] }),
    });

    await controller.sendMessageSync(
      AGENT,
      request({ authorization: 'Bearer jwt-token', ...SHARE_HEADERS }),
      { text: 'hello' } as never,
    );

    expect(registered[0].clientId).toBe('user-1');
    expect(shareCalls).toHaveLength(0);
  });

  // CLEAN-236. Every Owner and Admin used to be the client `admin`.
  it('gives the Owner the admin identity and an Admin their own', async () => {
    const identityOf = async (payload: Record<string, unknown>) => {
      const { controller, registered } = makeController({
        verify: () => payload,
      });
      await controller.sendMessageSync(
        AGENT,
        request({ authorization: 'Bearer jwt-token' }),
        { text: 'hello' } as never,
      );
      return registered[0].clientId;
    };

    expect(
      await identityOf({ sub: 'user-1', sid: 'session-1', roles: ['Owner'] }),
    ).toBe('admin');
    expect(
      await identityOf({ sub: 'user-9', sid: 'session-1', roles: ['Admin'] }),
    ).toBe('user-9');
  });

  it('answers 404 to a console person whose access lists hide the agent, on both routes', async () => {
    // The same answer as for an agent that does not exist (CLEAN-231), and
    // nothing reaches the hub. The session asked about is the token's own.
    const { controller, registered, sent, admits } = makeController({
      verify: () => ({ sub: 'user-9', sid: 'session-1', roles: ['Admin'] }),
      admits: () => Promise.resolve(false),
    });
    const bearer = request({ authorization: 'Bearer jwt-token' });

    for (const send of [controller.sendMessageSync, controller.sendMessage]) {
      await expect(
        send(AGENT, bearer, { text: 'hello' } as never),
      ).rejects.toMatchObject({ status: 404, message: 'Agent not found' });
    }

    expect(admits).toHaveBeenCalledWith(
      { userId: 'user-9', sid: 'session-1', role: 'Admin' },
      AGENT,
    );
    expect(registered).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it('keeps the anonymous fallback when no headers are offered at all', async () => {
    const { controller, registered, shareCalls } = makeController();

    await controller.sendMessageSync(AGENT, request({}), {
      text: 'hello',
    } as never);

    expect(registered[0].clientId).toMatch(/^sync-[0-9a-f-]{36}$/);
    expect(shareCalls).toHaveLength(0);
  });

  it('keeps the http- fallback on the fire-and-forget route', async () => {
    const { controller, sent } = makeController();

    await controller.sendMessage(AGENT, request({}), {
      text: 'hello',
    } as never);

    expect(sent[0].clientId).toMatch(/^http-[0-9a-f-]{36}$/);
  });

  it('answers 401 TOKEN_EXPIRED for an expired JWT with no share headers and never reaches the hub', async () => {
    // A silent demotion to `sync-<uuid>` would look like a working chat that
    // has quietly lost its history (CLEAN-72). The console renews and retries.
    const { controller, registered } = makeController({
      verify: () => {
        throw Object.assign(new Error('jwt expired'), {
          name: 'TokenExpiredError',
        });
      },
    });

    const err = await controller
      .sendMessageSync(AGENT, request({ authorization: 'Bearer stale' }), {
        text: 'hello',
      } as never)
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toMatchObject({
      code: 'TOKEN_EXPIRED',
    });
    expect(registered).toHaveLength(0);
  });

  it('answers 401 TOKEN_INVALID for a forged JWT on the fire-and-forget route', async () => {
    const { controller, sent } = makeController({
      verify: () => {
        throw Object.assign(new Error('invalid signature'), {
          name: 'JsonWebTokenError',
        });
      },
    });

    const err = await controller
      .sendMessage(AGENT, request({ authorization: 'Bearer forged' }), {
        text: 'hello',
      } as never)
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toMatchObject({
      code: 'TOKEN_INVALID',
    });
    expect(sent).toHaveLength(0);
  });

  it('lets an expired JWT fall through to valid share headers', async () => {
    // Same rule as BridleChatAuthGuard: a console user whose session died must
    // still be able to use a share page opened in the same browser.
    const { controller, registered } = makeController({
      verify: () => {
        throw Object.assign(new Error('jwt expired'), {
          name: 'TokenExpiredError',
        });
      },
    });

    await controller.sendMessageSync(
      AGENT,
      request({ authorization: 'Bearer stale', ...SHARE_HEADERS }),
      { text: 'hello' } as never,
    );

    expect(registered[0].clientId).toMatch(/^share-/);
  });
});

describe('BridleController — requester travels into attachment expansion', () => {
  it('hands the share visitor identity to expand, not just to the hub', async () => {
    // `attachmentIds` is a read; without the requester the expansion path is
    // an unguarded way to inline someone else's file.
    const { controller, expandCalls } = makeController();

    await controller.sendMessageSync(AGENT, request(SHARE_HEADERS), {
      text: 'hello',
      attachmentIds: ['a1'],
    } as never);

    expect(expandCalls).toEqual([
      { clientId: 'share-visitor-7', kind: 'share' },
    ]);
  });

  it('marks a token-less sender anonymous rather than borrowing its throwaway id', async () => {
    const { controller, expandCalls } = makeController();

    await controller.sendMessage(AGENT, request({}), {
      text: 'hello',
      attachmentIds: ['a1'],
    } as never);

    expect(expandCalls).toEqual([{ clientId: null, kind: 'anonymous' }]);
  });

  it('marks a console sender jwt', async () => {
    const { controller, expandCalls } = makeController({
      verify: () => ({ sub: 'user-1', sid: 'session-1', roles: ['User'] }),
    });

    await controller.sendMessage(
      AGENT,
      request({ authorization: 'Bearer jwt-token' }),
      { text: 'hello', attachmentIds: ['a1'] } as never,
    );

    expect(expandCalls).toEqual([
      {
        clientId: 'user-1',
        kind: 'jwt',
        user: { id: 'user-1' },
        console: { userId: 'user-1', sid: 'session-1', role: 'User' },
      },
    ]);
  });

  it('refuses a signed token with no subject as TOKEN_INVALID, never as an empty id', async () => {
    const { controller, expandCalls, registered } = makeController({
      verify: () => ({ email: 'nobody@example.com' }),
    });

    const err = await controller
      .sendMessageSync(AGENT, request({ authorization: 'Bearer jwt-token' }), {
        text: 'hello',
        attachmentIds: ['a1'],
      } as never)
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toMatchObject({
      code: 'TOKEN_INVALID',
    });
    expect(expandCalls).toHaveLength(0);
    expect(registered).toHaveLength(0);
  });

  it('counts an empty share token as offered and refuses the message', async () => {
    const { controller, shareCalls, expandCalls } = makeController({
      authorizeChat: () =>
        Promise.reject(new ForbiddenException({ code: 'SHARE_LINK_INVALID' })),
    });

    await expect(
      controller.sendMessage(AGENT, request({ 'x-share-token': '' }), {
        text: 'hello',
      } as never),
    ).rejects.toMatchObject({ status: 403 });
    expect(shareCalls).toEqual([['', AGENT, '']]);
    expect(expandCalls).toHaveLength(0);
  });
});

describe('BridleController — attachment routes read the guard verdict', () => {
  function guarded(chatAuth?: {
    clientId: string;
    kind: 'jwt' | 'share';
  }): IChatAuthRequest {
    return { chatAuth } as unknown as IChatAuthRequest;
  }

  const file = {
    originalname: 'a.txt',
    mimetype: 'text/plain',
    size: 1,
    buffer: Buffer.from('x'),
  };

  it('stamps the guard-proved identity as the uploaded object owner', async () => {
    const { controller } = makeController();

    const result = await controller.uploadAttachment(
      AGENT,
      guarded({ clientId: 'share-visitor-7', kind: 'share' }),
      file,
    );

    expect(result).toMatchObject({ owner: 'share-visitor-7' });
  });

  it('passes the guard verdict to fetchFor verbatim on download', async () => {
    // The kind must come from the guard, never from the shape of the id.
    const { controller, fetchCalls } = makeController();

    await expect(
      controller.downloadAttachment(
        AGENT,
        'a1',
        guarded({ clientId: 'share-visitor-7', kind: 'share' }),
        {} as never,
      ),
    ).rejects.toMatchObject({ status: 404 });

    expect(fetchCalls).toEqual([
      { clientId: 'share-visitor-7', kind: 'share' },
    ]);
  });

  it('401s rather than reading anything when the guard left no identity', async () => {
    const { controller, fetchCalls } = makeController();

    await expect(
      controller.downloadAttachment(AGENT, 'a1', guarded(), {} as never),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      controller.uploadAttachment(AGENT, guarded(), file),
    ).rejects.toMatchObject({ status: 401 });

    expect(fetchCalls).toHaveLength(0);
  });
});

/**
 * The attachment route sends by the one rule of `#/setup/browserContent`
 * (RANCH-79): an image, a PDF or plain text may be shown, everything else is
 * a download, and every answer tells the browser not to guess the type, to
 * sandbox it and not to keep it.
 */
describe('BridleController — an attachment is sent by the shared rule', () => {
  const ATTACHMENT_ID = '0b53c9a4-7f4e-4bb1-a6b1-6a1f2f9c8f21';
  const reader = {
    chatAuth: { clientId: 'admin', kind: 'jwt' },
  } as unknown as IChatAuthRequest;

  function fakeResponse() {
    const headers: Record<string, string> = {};
    let body: Buffer | null = null;
    const res = {
      headers,
      setHeader: (name: string, value: string | number) => {
        headers[name] = String(value);
      },
      end: (chunk: Buffer) => {
        body = chunk;
      },
      body: () => body,
    };
    return res;
  }

  async function download(stored: Partial<IBridleStoredAttachment>) {
    const bytes = Buffer.from('<script>alert(document.domain)</script>');
    const { controller } = makeController({
      storedAttachment: {
        id: ATTACHMENT_ID,
        name: 'a.txt',
        mimeType: 'text/plain',
        size: bytes.length,
        body: bytes,
        ...stored,
      },
    });
    const res = fakeResponse();
    await controller.downloadAttachment(
      AGENT,
      ATTACHMENT_ID,
      reader,
      res as never,
    );
    return { headers: res.headers, body: res.body(), bytes };
  }

  function expectGuarded(headers: Record<string, string>) {
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Content-Security-Policy']).toBe(
      "sandbox; default-src 'none'",
    );
    expect(headers['Cache-Control']).toBe('private, no-store');
  }

  it('shows an image under its own type', async () => {
    const { headers, body, bytes } = await download({
      name: 'скрин.png',
      mimeType: 'image/png',
    });
    expect(headers['Content-Type']).toBe('image/png');
    expect(headers['Content-Disposition']).toMatch(/^inline; /);
    expect(headers['Content-Disposition']).toContain(
      `filename*=UTF-8''${encodeURIComponent('скрин.png')}`,
    );
    expect(headers['Content-Length']).toBe(String(bytes.length));
    expectGuarded(headers);
    expect(body).toBe(bytes);
  });

  it('sends a type a browser is not shown as a download it will not interpret', async () => {
    for (const mimeType of [
      'application/json',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/html',
      'image/svg+xml',
    ]) {
      const { headers } = await download({ name: 'file', mimeType });
      expect(headers['Content-Type']).toBe('application/octet-stream');
      expect(headers['Content-Disposition']).toMatch(/^attachment; /);
      expectGuarded(headers);
    }
  });
});

describe('BridleController — transcripts on a share channel', () => {
  const SHARE_CHANNEL = 'share-visitor-7';

  const BEARER = request({ authorization: 'Bearer jwt-token' });
  const refused = { status: 403, response: { code: 'SHARE_LINK_INVALID' } };

  it('lets a console session that manages the agent read a share channel', async () => {
    const { controller, fileCalls } = makeController({
      verify: () => ({ sub: 'user-1', sid: 'session-1', roles: ['Admin'] }),
    });

    const out = await controller.transcript(AGENT, BEARER, {
      channel: SHARE_CHANNEL,
    } as never);

    expect(out.channel).toBe(SHARE_CHANNEL);
    expect(fileCalls[0].path).toContain(`bridle:${SHARE_CHANNEL}.jsonl`);
  });

  it('asks whether the person manages the agent, not what their role is: a User who does reads it', async () => {
    // A User manages the agents they created. The rule is the agent's, so
    // their session opens its share conversations like an Admin's.
    const { controller, fileCalls } = makeController({
      verify: () => ({ sub: 'user-9', sid: 'session-9', roles: ['User'] }),
      manages: (_session, agentId) => Promise.resolve(agentId === AGENT),
    });

    await controller.transcript(AGENT, BEARER, {
      channel: SHARE_CHANNEL,
    } as never);

    expect(fileCalls[0].path).toContain(`bridle:${SHARE_CHANNEL}.jsonl`);
  });

  // A share conversation used to open to any signed token (RANCH-79): the
  // check was "is a JWT". It is the visitor's, and a manager's.
  it.each([
    [
      'another agent’s service token',
      { sub: 'agent:agent-a', roles: ['Agent'] },
    ],
    [
      'the agent’s own service token',
      { sub: `agent:${AGENT}`, roles: ['Agent'] },
    ],
    [
      'the Ranch admin agent’s token, which carries Owner',
      { sub: 'agent:ranch-admin', roles: ['Owner'] },
    ],
    ['an embed token', { sub: 'wslid-A1234567', roles: [], typ: 'embed' }],
    [
      'an embed token minted with an administrator’s role',
      { sub: 'kiosk', sid: 'session-1', roles: ['Owner'], typ: 'embed' },
    ],
  ])(
    'refuses %s on all three routes, and reads nothing first',
    async (_name, payload) => {
      const { controller, hub, fileCalls } = makeController({
        verify: () => payload,
      });

      await expect(
        controller.transcript(AGENT, BEARER, {
          channel: SHARE_CHANNEL,
        } as never),
      ).rejects.toMatchObject(refused);
      await expect(
        controller.resetTranscript(AGENT, BEARER, SHARE_CHANNEL),
      ).rejects.toMatchObject(refused);
      await expect(
        controller.archiveTranscript(AGENT, BEARER, SHARE_CHANNEL),
      ).rejects.toMatchObject(refused);

      expect(fileCalls).toHaveLength(0);
      expect(hub.syncAgent).not.toHaveBeenCalled();
      expect(hub.resetConversation).not.toHaveBeenCalled();
    },
  );

  it('refuses a console session that does not manage the agent on all three routes', async () => {
    // An Admin may talk to an agent they do not manage; its visitors'
    // conversations are not theirs to read.
    const { controller, hub, fileCalls } = makeController({
      verify: () => ({ sub: 'user-1', sid: 'session-1', roles: ['Admin'] }),
      manages: () => Promise.resolve(false),
    });

    await expect(
      controller.transcript(AGENT, BEARER, {
        channel: SHARE_CHANNEL,
      } as never),
    ).rejects.toMatchObject(refused);
    await expect(
      controller.resetTranscript(AGENT, BEARER, SHARE_CHANNEL),
    ).rejects.toMatchObject(refused);
    await expect(
      controller.archiveTranscript(AGENT, BEARER, SHARE_CHANNEL),
    ).rejects.toMatchObject(refused);

    expect(fileCalls).toHaveLength(0);
    expect(hub.syncAgent).not.toHaveBeenCalled();
    expect(hub.resetConversation).not.toHaveBeenCalled();
  });

  it('lets the visitor read their own channel', async () => {
    const { controller, fileCalls } = makeController();

    await controller.transcript(AGENT, request(SHARE_HEADERS), {
      channel: SHARE_CHANNEL,
    } as never);

    expect(fileCalls[0].path).toContain(`bridle:${SHARE_CHANNEL}.jsonl`);
  });

  it('refuses the channel of another visitor with the uniform 403', async () => {
    // Same body whether or not the channel exists — nothing here confirms a
    // conversation is there to be found.
    const { controller, fileCalls } = makeController();

    await expect(
      controller.transcript(AGENT, request(SHARE_HEADERS), {
        channel: 'share-visitor-8',
      } as never),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_LINK_INVALID' },
    });
    expect(fileCalls).toHaveLength(0);
  });

  it('refuses an anonymous reader', async () => {
    const { controller, fileCalls } = makeController();

    await expect(
      controller.transcript(AGENT, request({}), {
        channel: SHARE_CHANNEL,
      } as never),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_LINK_INVALID' },
    });
    expect(fileCalls).toHaveLength(0);
  });

  it('refuses an anonymous DELETE of a share channel', async () => {
    const { controller, fileCalls } = makeController();

    await expect(
      controller.resetTranscript(AGENT, request({}), SHARE_CHANNEL),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_LINK_INVALID' },
    });
    expect(fileCalls).toHaveLength(0);
  });

  it('refuses a DELETE aimed at another visitor and allows the owner', async () => {
    const { controller, fileCalls } = makeController();

    await expect(
      controller.resetTranscript(AGENT, request(SHARE_HEADERS), 'share-other'),
    ).rejects.toMatchObject({ status: 403 });

    await controller.resetTranscript(
      AGENT,
      request(SHARE_HEADERS),
      SHARE_CHANNEL,
    );
    expect(fileCalls).toEqual([
      { op: 'delete', path: `data/sessions/bridle:${SHARE_CHANNEL}.jsonl` },
    ]);
  });

  it('refuses an anonymous archive of a share channel and allows the owner', async () => {
    const { controller, fileCalls } = makeController();

    await expect(
      controller.archiveTranscript(AGENT, request({}), SHARE_CHANNEL),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      controller.archiveTranscript(
        AGENT,
        request(SHARE_HEADERS),
        SHARE_CHANNEL,
      ),
    ).resolves.toEqual({});
    expect(fileCalls).toEqual([
      { op: 'read', path: `data/sessions/bridle:${SHARE_CHANNEL}.jsonl` },
    ]);
  });

  it('refuses an archive aimed at another visitor before anything is asked of the agent', async () => {
    const { controller, hub, fileCalls } = makeController();

    await expect(
      controller.archiveTranscript(
        AGENT,
        request(SHARE_HEADERS),
        'share-other',
      ),
    ).rejects.toMatchObject({ status: 403 });

    expect(hub.syncAgent).not.toHaveBeenCalled();
    expect(hub.resetConversation).not.toHaveBeenCalled();
    expect(fileCalls).toHaveLength(0);
  });

  it('no longer leaves the admin channel open to an anonymous reader (CLEAN-175)', async () => {
    // Until CLEAN-175 this case pinned the opposite: non-share channels were
    // readable by name. The share service is still not consulted for them.
    const { controller, fileCalls, shareCalls } = makeController();

    await expect(
      controller.transcript(AGENT, request({}), { channel: 'admin' } as never),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'CHANNEL_FORBIDDEN' },
    });
    expect(fileCalls).toHaveLength(0);
    expect(shareCalls).toHaveLength(0);
  });
});

/**
 * "New chat" (CLEAN-136). The route either closes the conversation for real —
 * old one set aside complete, index moved, agent and every browser told — or
 * refuses and changes nothing. It never reports a clean slate it did not make.
 */
describe('BridleController — closing a conversation', () => {
  const OWNER = {
    verify: () => ({ sub: 'user-1', sid: 'session-1', roles: ['Owner'] }),
  };
  const BEARER = request({ authorization: 'Bearer jwt-token' });
  const LIVE = 'data/sessions/bridle:admin.jsonl';
  const TRANSCRIPT = '{"type":"user","data":{"text":"hi"}}\n';

  it('refuses while the agent is off the hub, and touches nothing', async () => {
    const { controller, hub, fileCalls } = makeController({
      ...OWNER,
      agentConnected: false,
      liveContent: TRANSCRIPT,
    });

    await expect(
      controller.archiveTranscript(AGENT, BEARER, 'admin'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'AGENT_OFFLINE' },
    });

    expect(fileCalls).toHaveLength(0);
    expect(hub.syncAgent).not.toHaveBeenCalled();
    expect(hub.resetConversation).not.toHaveBeenCalled();
  });

  it('refuses while the agent is still answering, and touches nothing', async () => {
    const { controller, hub, fileCalls } = makeController({
      ...OWNER,
      turnOpen: true,
      liveContent: TRANSCRIPT,
    });

    await expect(
      controller.archiveTranscript(AGENT, BEARER, 'admin'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'TURN_IN_PROGRESS' },
    });

    expect(hub.isTurnOpen).toHaveBeenCalledWith(AGENT, 'admin');
    expect(fileCalls).toHaveLength(0);
    expect(hub.resetConversation).not.toHaveBeenCalled();
  });

  it('refuses when the agent does not push its files in time, and touches nothing', async () => {
    const { controller, hub, fileCalls } = makeController({
      ...OWNER,
      syncFails: true,
      liveContent: TRANSCRIPT,
    });

    await expect(
      controller.archiveTranscript(AGENT, BEARER, 'admin'),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'SYNC_FAILED' },
    });

    expect(fileCalls).toHaveLength(0);
    expect(hub.resetConversation).not.toHaveBeenCalled();
  });

  it('pushes, copies, deletes, moves the index row and only then resets', async () => {
    const { controller, hub, chats, order } = makeController({
      ...OWNER,
      liveContent: TRANSCRIPT,
    });

    const out = await controller.archiveTranscript(AGENT, BEARER, 'admin');

    expect(order).toEqual(['sync', 'read', 'save', 'delete', 'index', 'reset']);
    expect(hub.syncAgent).toHaveBeenCalledWith(AGENT, 5000);
    expect(hub.resetConversation).toHaveBeenCalledTimes(1);
    expect(hub.resetConversation).toHaveBeenCalledWith(AGENT, 'admin');

    const archivedPath = out.archivedPath as string;
    expect(
      /^data\/sessions\/bridle:admin\.[0-9TZ-]+\.archived\.jsonl$/.test(
        archivedPath,
      ),
    ).toBe(true);
    // The index key is the archived file's basename — what reconciliation
    // will look the row up by.
    expect(chats.archiveSession).toHaveBeenCalledWith(
      AGENT,
      'bridle:admin',
      archivedPath.slice('data/sessions/'.length, -'.jsonl'.length),
    );
  });

  it('closes a visitor’s conversation under the visitor’s own channel', async () => {
    const { controller, hub, chats, fileCalls } = makeController({
      liveContent: TRANSCRIPT,
    });

    const out = await controller.archiveTranscript(
      AGENT,
      request(SHARE_HEADERS),
      'share-visitor-7',
    );

    expect(fileCalls.map((c) => c.op)).toEqual(['read', 'saveRaw', 'delete']);
    expect(out.archivedPath).toContain('bridle:share-visitor-7.');
    expect(chats.archiveSession).toHaveBeenCalledTimes(1);
    expect(hub.resetConversation).toHaveBeenCalledWith(
      AGENT,
      'share-visitor-7',
    );
  });

  it('still resets when there is nothing to close, and creates no empty copy', async () => {
    const { controller, hub, chats, fileCalls } = makeController(OWNER);

    await expect(
      controller.archiveTranscript(AGENT, BEARER, 'admin'),
    ).resolves.toEqual({});

    expect(fileCalls).toEqual([{ op: 'read', path: LIVE }]);
    expect(chats.archiveSession).not.toHaveBeenCalled();
    expect(hub.resetConversation).toHaveBeenCalledTimes(1);
  });

  it('treats a blank session file as nothing to close', async () => {
    const { controller, hub, fileCalls } = makeController({
      ...OWNER,
      liveContent: '  \n',
    });

    await expect(
      controller.archiveTranscript(AGENT, BEARER, 'admin'),
    ).resolves.toEqual({});

    expect(fileCalls.map((c) => c.op)).toEqual(['read']);
    expect(hub.resetConversation).toHaveBeenCalledTimes(1);
  });

  it('takes the copy back and does not reset when the live file cannot be removed', async () => {
    const { controller, hub, chats, order } = makeController({
      ...OWNER,
      liveContent: TRANSCRIPT,
      deleteLiveFails: true,
    });

    await expect(
      controller.archiveTranscript(AGENT, BEARER, 'admin'),
    ).rejects.toThrow('storage unavailable');

    expect(order).toEqual(['sync', 'read', 'save', 'delete', 'undo']);
    expect(chats.archiveSession).not.toHaveBeenCalled();
    expect(hub.resetConversation).not.toHaveBeenCalled();
  });

  it('finishes the reset even when the index cannot be updated', async () => {
    const { controller, hub } = makeController({
      ...OWNER,
      liveContent: TRANSCRIPT,
      indexMoveFails: true,
    });

    const out = await controller.archiveTranscript(AGENT, BEARER, 'admin');

    expect(typeof out.archivedPath).toBe('string');
    expect(hub.resetConversation).toHaveBeenCalledTimes(1);
  });

  it('tells every browser when the admin console deletes a conversation', async () => {
    const { controller, hub } = makeController(OWNER);

    await controller.resetTranscript(AGENT, BEARER, 'admin');

    expect(hub.resetConversation).toHaveBeenCalledWith(AGENT, 'admin');
  });

  // CLEAN-272. The row used to stay: both consoles went on listing the
  // conversation with its old counts, and it opened empty.
  it('removes the conversation from the chat index when it is deleted', async () => {
    const { controller, chats } = makeController(OWNER);

    await controller.resetTranscript(AGENT, BEARER, 'admin');

    expect(chats.deleteSession).toHaveBeenCalledWith(AGENT, 'bridle:admin');
  });

  it('still resets the conversation when the index row cannot be removed', async () => {
    const { controller, hub } = makeController({
      ...OWNER,
      indexMoveFails: true,
    });

    await controller.resetTranscript(AGENT, BEARER, 'admin');

    expect(hub.resetConversation).toHaveBeenCalledWith(AGENT, 'admin');
  });
});

describe('BridleController — transcripts on a jwt channel (CLEAN-175)', () => {
  // A channel named by a JWT sub (an embed visitor such as wslid-…, or a
  // console user's id) belongs to the holder of a token with that sub, or to
  // an admin. Everyone else gets one 403 whether or not the channel exists,
  // and nothing is read before the decision.
  const OWN = 'wslid-A1234567';
  const OTHER = 'wslid-B9999999';
  const BEARER = request({ authorization: 'Bearer embed-token' });
  const asVisitor = {
    verify: () => ({ sub: OWN, sid: 'session-1', roles: [], typ: 'embed' }),
  };

  it('lets the owner read, reset and archive their own channel', async () => {
    const { controller, fileCalls } = makeController(asVisitor);

    const out = await controller.transcript(AGENT, BEARER, {
      channel: OWN,
    } as never);
    expect(out.channel).toBe(OWN);
    expect(fileCalls[0].path).toContain(`bridle:${OWN}.jsonl`);

    await controller.resetTranscript(AGENT, BEARER, OWN);
    await expect(
      controller.archiveTranscript(AGENT, BEARER, OWN),
    ).resolves.toEqual({});
  });

  it('refuses another visitor with CHANNEL_FORBIDDEN on all three routes', async () => {
    const { controller, fileCalls } = makeController(asVisitor);
    const forbidden = { status: 403, response: { code: 'CHANNEL_FORBIDDEN' } };

    await expect(
      controller.transcript(AGENT, BEARER, { channel: OTHER } as never),
    ).rejects.toMatchObject(forbidden);
    await expect(
      controller.resetTranscript(AGENT, BEARER, OTHER),
    ).rejects.toMatchObject(forbidden);
    await expect(
      controller.archiveTranscript(AGENT, BEARER, OTHER),
    ).rejects.toMatchObject(forbidden);
    expect(fileCalls).toHaveLength(0);
  });

  it('refuses an anonymous reader, and does not read first', async () => {
    const { controller, fileCalls } = makeController();

    await expect(
      controller.transcript(AGENT, request({}), { channel: OWN } as never),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'CHANNEL_FORBIDDEN' },
    });
    expect(fileCalls).toHaveLength(0);
  });

  it('answers the same 403 for a channel nobody has talked on', async () => {
    const { controller, fileCalls } = makeController();

    await expect(
      controller.transcript(AGENT, request({}), {
        channel: 'wslid-NOBODY',
      } as never),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'CHANNEL_FORBIDDEN' },
    });
    expect(fileCalls).toHaveLength(0);
  });

  it('refuses a share visitor on a jwt channel', async () => {
    const { controller } = makeController();

    await expect(
      controller.transcript(AGENT, request(SHARE_HEADERS), {
        channel: OWN,
      } as never),
    ).rejects.toMatchObject({ status: 403 });
  });

  // Supervision (CLEAN-236). It used to come with the client id every Owner
  // and Admin shared; it is now an administrator who manages the agent.
  const asAdmin = (over: Record<string, unknown> = {}) => ({
    verify: () => ({
      sub: 'user-1',
      sid: 'session-1',
      roles: ['Admin'],
      ...over,
    }),
  });

  it('lets an administrator who manages the agent read another channel of it', async () => {
    const { controller, fileCalls } = makeController(asAdmin());

    await controller.transcript(AGENT, BEARER, { channel: OWN } as never);
    expect(fileCalls[0].path).toContain(`bridle:${OWN}.jsonl`);

    // The Owner's own conversation with it too.
    await controller.transcript(AGENT, BEARER, { channel: 'admin' } as never);
    expect(fileCalls[1].path).toContain('bridle:admin.jsonl');
  });

  it('refuses an administrator who does not manage the agent, the Owner’s conversation included', async () => {
    // The Ranch admin agent: an Admin may talk to it and manages nothing.
    const { controller, fileCalls } = makeController({
      ...asAdmin(),
      manages: () => Promise.resolve(false),
    });
    const forbidden = { status: 403, response: { code: 'CHANNEL_FORBIDDEN' } };

    for (const channel of ['admin', OWN, 'user-2']) {
      await expect(
        controller.transcript(AGENT, BEARER, { channel } as never),
      ).rejects.toMatchObject(forbidden);
    }
    expect(fileCalls).toHaveLength(0);
  });

  it('an Admin who names no channel reads their own, not the Owner’s', async () => {
    const { controller, fileCalls } = makeController({
      ...asAdmin(),
      manages: () => Promise.resolve(false),
    });

    const out = await controller.transcript(AGENT, BEARER, {} as never);

    expect(out.channel).toBe('user-1');
    expect(fileCalls[0].path).toContain('bridle:user-1.jsonl');
  });

  it('the Owner who names no channel reads the conversation the administrators shared', async () => {
    const { controller, fileCalls } = makeController(
      asAdmin({ roles: ['Owner'] }),
    );

    const out = await controller.transcript(AGENT, BEARER, {} as never);

    expect(out.channel).toBe('admin');
    expect(fileCalls[0].path).toContain('bridle:admin.jsonl');
  });

  it('an embed token minted with an administrator’s role reads its own channel and no other', async () => {
    const { controller, fileCalls } = makeController({
      verify: () => ({
        sub: 'kiosk',
        sid: 'session-1',
        roles: ['Owner'],
        typ: 'embed',
      }),
    });

    await controller.transcript(AGENT, BEARER, { channel: 'kiosk' } as never);
    expect(fileCalls).toHaveLength(1);
    for (const channel of ['admin', OWN]) {
      await expect(
        controller.transcript(AGENT, BEARER, { channel } as never),
      ).rejects.toMatchObject({ status: 403 });
    }
    expect(fileCalls).toHaveLength(1);
  });

  it('keeps anonymous channels open as before', async () => {
    const { controller, fileCalls } = makeController();

    await controller.transcript(AGENT, request({}), {
      channel: 'anon-x',
    } as never);
    await controller.transcript(AGENT, request({}), {
      channel: 'http-y',
    } as never);
    expect(fileCalls).toHaveLength(2);
  });
});

/**
 * Request limits on the HTTP path (CLEAN-224). An integration must be able to
 * tell "the agent is at its limit" from every other failure, learn how long
 * to wait, and never be left hanging on the synchronous route.
 */
describe('BridleController — request limits', () => {
  /** The response object the routes set headers on. */
  function response() {
    const headers: Record<string, string> = {};
    return {
      headers,
      res: {
        setHeader: (name: string, value: string) => {
          headers[name] = value;
        },
      } as never,
    };
  }
  const FULL = {
    rateLimited: { retryAfterMs: 41_200, window: 'minute' as const },
  };
  const ownerToken = () => ({
    sub: 'user-1',
    sid: 'session-1',
    roles: ['Owner'],
  });
  const userToken = () => ({
    sub: 'user-9',
    sid: 'session-1',
    roles: ['User'],
  });
  const WITH_TOKEN = { authorization: 'Bearer jwt-token' };

  it('answers 429 with the wait on the fire-and-forget route', async () => {
    const { controller, sent } = makeController(FULL);
    const { res, headers } = response();

    const refusal = controller.sendMessage(
      AGENT,
      request({}),
      { text: 'hi' } as never,
      res,
    );

    await expect(refusal).rejects.toMatchObject({ status: 429 });
    await refusal.catch((err: { getResponse: () => unknown }) => {
      expect(err.getResponse()).toEqual({
        code: 'RATE_LIMITED',
        message: 'This agent has reached its message limit.',
        // Rounded up: never shorter than the real wait.
        retryAfterSec: 42,
        window: 'minute',
      });
    });
    expect(headers['Retry-After']).toBe('42');
    expect(sent).toEqual([]);
  });

  it('answers 429 at once on the synchronous route, without waiting for an agent', async () => {
    const { controller, registered } = makeController({
      rateLimited: { retryAfterMs: 3 * 60 * 60_000, window: 'day' },
    });
    const { res, headers } = response();

    const started = Date.now();
    await expect(
      controller.sendMessageSync(
        AGENT,
        request({}),
        { text: 'hi' } as never,
        res,
      ),
    ).rejects.toMatchObject({ status: 429 });

    expect(Date.now() - started).toBeLessThan(1_000);
    expect(headers['Retry-After']).toBe('10800');
    // It registered to hear the reply and must not leave that behind.
    expect(registered).toHaveLength(1);
  });

  it('renders the refusal itself: the hub adds no sentence to the conversation', async () => {
    const { controller, sendOptions } = makeController(FULL);
    const { res } = response();

    await controller
      .sendMessage(AGENT, request({}), { text: 'hi' } as never, res)
      .catch(() => undefined);
    await controller
      .sendMessageSync(AGENT, request({}), { text: 'hi' } as never, res)
      .catch(() => undefined);

    expect(sendOptions).toHaveLength(2);
    for (const options of sendOptions) {
      expect(options.silentRefusal).toBe(true);
    }
  });

  it('sends an Owner or Admin as an operator, and everyone else as a visitor', async () => {
    const asOwner = makeController({ verify: ownerToken });
    await asOwner.controller.sendMessage(
      AGENT,
      request(WITH_TOKEN),
      { text: 'hi' } as never,
      response().res,
    );
    expect(asOwner.sendOptions[0].source).toBe('operator');

    const asUser = makeController({ verify: userToken });
    await asUser.controller.sendMessage(
      AGENT,
      request(WITH_TOKEN),
      { text: 'hi' } as never,
      response().res,
    );
    expect(asUser.sendOptions[0].source).toBe('visitor');

    const anonymous = makeController();
    await anonymous.controller.sendMessage(
      AGENT,
      request({}),
      { text: 'hi' } as never,
      response().res,
    );
    expect(anonymous.sendOptions[0].source).toBe('visitor');

    const share = makeController();
    await share.controller.sendMessageSync(
      AGENT,
      request(SHARE_HEADERS),
      { text: 'hi' } as never,
      response().res,
    );
    expect(share.sendOptions[0].source).toBe('visitor');
  });

  it('tells a caller with a credential how much of the tightest window is left', async () => {
    const { controller } = makeController({
      verify: userToken,
      limitRemaining: { remaining: 17, resetSec: 38 },
    });

    const one = response();
    await controller.sendMessage(
      AGENT,
      request(WITH_TOKEN),
      { text: 'hi' } as never,
      one.res,
    );
    expect(one.headers).toEqual({
      'X-RateLimit-Remaining': '17',
      'X-RateLimit-Reset': '38',
    });

    const two = response();
    await controller.sendMessageSync(
      AGENT,
      request(WITH_TOKEN),
      { text: 'hi' } as never,
      two.res,
    );
    expect(two.headers['X-RateLimit-Remaining']).toBe('17');
  });

  it('tells an anonymous or share caller nothing about the limit or the load', async () => {
    const { controller } = makeController({
      limitRemaining: { remaining: 17, resetSec: 38 },
    });

    const anonymous = response();
    await controller.sendMessage(
      AGENT,
      request({}),
      { text: 'hi' } as never,
      anonymous.res,
    );
    expect(anonymous.headers).toEqual({});

    const share = response();
    await controller.sendMessageSync(
      AGENT,
      request(SHARE_HEADERS),
      { text: 'hi' } as never,
      share.res,
    );
    expect(share.headers).toEqual({});
  });

  it('adds no header when the agent has no limits', async () => {
    const { controller } = makeController({ verify: userToken });
    const { res, headers } = response();
    await controller.sendMessage(
      AGENT,
      request(WITH_TOKEN),
      { text: 'hi' } as never,
      res,
    );
    expect(headers).toEqual({});
  });
});

/**
 * How many browsers are connected to an agent is how many people are talking
 * to it right now. The three status routes are public and used to say it to
 * anyone (RANCH-79); it is for a console session that manages the agent.
 */
describe('BridleController — connection counts go to managers', () => {
  const BEARER = request({ authorization: 'Bearer jwt-token' });
  const asAdmin = () => ({
    sub: 'user-1',
    sid: 'session-1',
    roles: ['Admin'],
  });

  it('tells nobody the count of the whole installation', async () => {
    const anonymous = makeController();
    expect(await anonymous.controller.health()).toEqual({
      ok: true,
      agentConnected: true,
    });
  });

  it('answers an anonymous caller without a count, for one agent and in the list', async () => {
    const { controller } = makeController();

    expect(await controller.agentHealth(AGENT, request({}))).toEqual({
      ok: true,
      agentConnected: true,
      agentId: AGENT,
    });
    expect(await controller.listAgents(request({}))).toEqual([
      { agentId: 'agent-1' },
      { agentId: 'agent-2' },
    ]);
  });

  it('gives the count to a console session that manages the agent', async () => {
    const { controller } = makeController({ verify: asAdmin });

    expect(await controller.agentHealth(AGENT, BEARER)).toEqual({
      ok: true,
      agentConnected: true,
      browserClients: 3,
      agentId: AGENT,
    });
  });

  it('gives it in the list for the agents the person manages, and for no other', async () => {
    const { controller } = makeController({
      verify: asAdmin,
      manages: (_session, agentId) => Promise.resolve(agentId === 'agent-2'),
    });

    expect(await controller.listAgents(BEARER)).toEqual([
      { agentId: 'agent-1' },
      { agentId: 'agent-2', clients: 5 },
    ]);
  });

  it('gives none to a console session that does not manage the agent', async () => {
    const { controller } = makeController({
      verify: asAdmin,
      manages: () => Promise.resolve(false),
    });

    expect(await controller.agentHealth(AGENT, BEARER)).toEqual({
      ok: true,
      agentConnected: true,
      agentId: AGENT,
    });
    expect(await controller.listAgents(BEARER)).toEqual([
      { agentId: 'agent-1' },
      { agentId: 'agent-2' },
    ]);
  });

  it.each([
    ['an agent’s service token', { sub: 'agent:agent-1', roles: ['Agent'] }],
    [
      'an embed token minted with an administrator’s role',
      { sub: 'kiosk', sid: 'session-1', roles: ['Owner'], typ: 'embed' },
    ],
  ])('gives none to %s', async (_name, payload) => {
    const { controller } = makeController({ verify: () => payload });

    expect(await controller.agentHealth(AGENT, BEARER)).not.toHaveProperty(
      'browserClients',
    );
    for (const row of await controller.listAgents(BEARER)) {
      expect(row).not.toHaveProperty('clients');
    }
  });
});

/**
 * RANCH-79 (A7, FR-036). A console session that was ended is no chat
 * credential from that moment, though its token still verifies: the message
 * routes say so with the code the consoles renew on, and the routes that
 * only look for a console session see none.
 */
describe('BridleController — a console session that was ended (RANCH-79)', () => {
  const BEARER = request({ authorization: 'Bearer jwt-token' });
  const asAdmin = () => ({
    sub: 'user-9',
    sid: 'session-1',
    roles: ['Admin'],
  });

  it('answers 401 TOKEN_INVALID with what happened on both message routes, and nothing reaches the hub', async () => {
    const { controller, registered, sent, admits } = makeController({
      verify: asAdmin,
      ended: ['session-1'],
    });

    for (const send of [controller.sendMessageSync, controller.sendMessage]) {
      const err = await send(AGENT, BEARER, { text: 'hello' } as never).catch(
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).getResponse()).toEqual({
        code: 'TOKEN_INVALID',
        message: 'This session has ended. Sign in again.',
      });
    }

    expect(admits).not.toHaveBeenCalled();
    expect(registered).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it('leaves another session of the same person as it was', async () => {
    const { controller, registered } = makeController({
      verify: asAdmin,
      ended: ['session-0'],
    });

    await controller.sendMessageSync(AGENT, BEARER, { text: 'hello' } as never);

    expect(registered[0].clientId).toBe('user-9');
  });

  it('lets valid share headers decide when they ride along, as for any dead token', async () => {
    const { controller, registered } = makeController({
      verify: asAdmin,
      ended: ['session-1'],
    });

    await controller.sendMessageSync(
      AGENT,
      request({ authorization: 'Bearer jwt-token', ...SHARE_HEADERS }),
      { text: 'hello' } as never,
    );

    expect(registered[0].clientId).toMatch(/^share-/);
  });

  it('is told what an anonymous caller is told about connections: no count', async () => {
    const { controller } = makeController({
      verify: asAdmin,
      ended: ['session-1'],
    });

    expect(await controller.agentHealth(AGENT, BEARER)).toEqual({
      ok: true,
      agentConnected: true,
      agentId: AGENT,
    });
    expect(await controller.listAgents(BEARER)).toEqual([
      { agentId: 'agent-1' },
      { agentId: 'agent-2' },
    ]);
  });
});
