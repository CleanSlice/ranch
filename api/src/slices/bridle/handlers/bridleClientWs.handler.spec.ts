import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Socket } from 'socket.io';
import { ShareLinkErrorCodes } from '#/agent/shareLink/domain';
import { BridleClientWsHandler } from './bridleClientWs.handler';
import {
  BridleAttachmentKinds,
  BridleAttachmentService,
  BridlePartTypes,
  type BridlePart,
  type ConsoleReachService,
  type IBridleAttachment,
} from '../domain';

/**
 * Covers the socket path only: that a message carrying `attachmentIds` reaches
 * the agent expanded, and that a bad attachment surfaces as an event instead of
 * an exception. The expansion itself is tested in attachment.service.spec.ts —
 * duplicating it here would test the stub, not the handler.
 */

interface ISentToAgent {
  clientId: string;
  agentId: string;
  text: string;
  parts: BridlePart[];
  attachments?: IBridleAttachment[];
}

/** Stands in for `ShareLinkService.authorizeChat`; the default admits nobody. */
type AuthorizeChat = (
  token: string,
  agentId: string,
  presented: string,
) => Promise<string>;

/** What an exchange of an old share id tells its listeners (RANCH-79). */
interface IExchange {
  agentId: string;
  channel: string;
  legacyId: string;
}

/**
 * The rest of `ShareLinkService` the handler asks: no old id was exchanged,
 * and nobody is told of one. For the handlers built to test something else.
 */
const noShareExchanges = {
  knownExchanged: () => false,
  onLegacyExchanged: () => () => undefined,
};

const rejectEveryShare: AuthorizeChat = () =>
  Promise.reject(
    new ForbiddenException({ code: ShareLinkErrorCodes.LinkInvalid }),
  );

/** Stands in for `ConsoleReachService.admits`; the default admits everybody. */
type Admits = (session: unknown, agentId: string) => Promise<boolean>;

const admitEveryone: Admits = () => Promise.resolve(true);

/** Stands in for `ConsoleReachService.admitsFrom` (RANCH-85). */
type AdmitsFrom = (
  session: unknown,
  agentId: string,
  origin: unknown,
) => Promise<boolean>;

/** `ended`: the console sessions that were ended (RANCH-79); none by default. */
const reachOf = (
  admits: Admits,
  ended: (session: { sid: string } | null) => Promise<boolean> = () =>
    Promise.resolve(false),
  knownEnded: (session: { sid: string }) => boolean = () => false,
  admitsFrom: AdmitsFrom = (session, agentId) => admits(session, agentId),
) =>
  ({
    admits,
    admitsFrom: jest.fn(admitsFrom),
    ended,
    knownEnded,
    onSessionsEnded: jest.fn().mockReturnValue(() => undefined),
    reached: jest.fn((_s: unknown, items: unknown[]) => Promise.resolve(items)),
    subjectOf: jest.fn().mockReturnValue(null),
    onChanged: jest.fn().mockReturnValue(() => undefined),
    onRemoved: jest.fn().mockReturnValue(() => undefined),
  }) as unknown as ConsoleReachService;

function makeHandler(
  expand: BridleAttachmentService['expand'],
  authorizeChat: AuthorizeChat = rejectEveryShare,
  admits: Admits = admitEveryone,
) {
  const sent: ISentToAgent[] = [];
  const hub = {
    sendToAgent: (
      clientId: string,
      agentId: string,
      text: string,
      parts: BridlePart[],
      attachments?: IBridleAttachment[],
      options?: { source?: string },
    ) => {
      sent.push({ clientId, agentId, text, parts, attachments });
      sources.push(options?.source);
      return { status: 'accepted', messageId: 'm1', ts: 1 };
    },
  };
  /** Who each message was sent as, for the request limits (CLEAN-224). */
  const sources: Array<string | undefined> = [];
  const attachments = { expand } as BridleAttachmentService;

  const handler = new BridleClientWsHandler(
    hub as never,
    attachments,
    {} as never,
    {} as never,
    { ...noShareExchanges, authorizeChat } as never,
    {} as never,
    reachOf(admits),
  );

  const emitted: Array<{ event: string; payload: unknown }> = [];
  let disconnected = 0;
  const client = {
    data: { clientId: 'admin', agentId: 'agent-1' },
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
      return true;
    },
    disconnect: () => {
      disconnected++;
    },
  } as unknown as Socket;

  return {
    handler,
    client,
    sent,
    sources,
    emitted,
    disconnected: () => disconnected,
  };
}

describe('BridleClientWsHandler — request limits (CLEAN-224)', () => {
  const passThrough: BridleAttachmentService['expand'] = async (
    _agentId,
    text,
  ) => ({ text, parts: [], attachments: [] });

  it('sends an ordinary socket as a visitor', async () => {
    const { handler, client, sources } = makeHandler(passThrough);
    client.data = { clientId: 'u1', agentId: 'agent-1', isAdmin: false };

    await handler.handleMessage(client, { text: 'hi' });

    expect(sources).toEqual(['visitor']);
  });

  it('sends a socket that connected as an Owner or Admin as an operator', async () => {
    const { handler, client, sources } = makeHandler(passThrough);
    client.data = { clientId: 'admin', agentId: 'agent-1', isAdmin: true };

    await handler.handleMessage(client, { text: 'hi' });

    expect(sources).toEqual(['operator']);
  });

  it('does not take the word of a socket that only carries the admin channel name', async () => {
    // `isAdmin` is written at handshake from a verified token. A socket that
    // somehow has the shared channel name but no such flag is a visitor.
    const { handler, client, sources } = makeHandler(passThrough);
    client.data = { clientId: 'admin', agentId: 'agent-1' };

    await handler.handleMessage(client, { text: 'hi' });

    expect(sources).toEqual(['visitor']);
  });

  it('hands the hub refusal back as the acknowledgement', async () => {
    const hubRefusal = {
      status: 'rejected',
      code: 'RATE_LIMITED',
      retryAfterMs: 42_000,
      window: 'minute',
    };
    const { handler, client } = makeHandler(passThrough);
    (
      handler as unknown as { hub: { sendToAgent: () => unknown } }
    ).hub.sendToAgent = () => hubRefusal;

    await expect(
      handler.handleMessage(client, { text: 'hi', clientMessageId: 'c1' }),
    ).resolves.toEqual(hubRefusal);
  });
});

describe('BridleClientWsHandler — attachments over the socket', () => {
  it('sends the expanded text and parts to the agent', async () => {
    const { handler, client, sent } = makeHandler(
      async (_agentId, baseText, ids) => ({
        text: `${baseText}\n\nfile contents`,
        parts: ids!.map((id) => ({
          type: BridlePartTypes.File as const,
          url: `/api/agent/agent-1/attachment/${id}`,
          name: `${id}.txt`,
        })),
        attachments: [],
      }),
    );

    await handler.handleMessage(client, {
      text: 'look at this',
      attachmentIds: ['a1'],
    });

    expect(sent).toHaveLength(1);
    // The inlined text is what the agent sees — not the text as typed.
    expect(sent[0].text).toBe('look at this\n\nfile contents');
    expect(sent[0].parts).toHaveLength(2);
    expect(sent[0].parts[0]).toEqual({
      type: BridlePartTypes.Text,
      text: 'look at this',
    });
    expect(sent[0].parts[1]).toMatchObject({ name: 'a1.txt' });
  });

  it('forwards the stored-attachment references to the agent', async () => {
    const attachment: IBridleAttachment = {
      id: 'a1',
      name: 'photo.png',
      mimeType: 'image/png',
      size: 9,
      kind: BridleAttachmentKinds.Image,
      url: '/api/agent/agent-1/attachment/a1',
      readableByAgent: true,
    };
    const { handler, client, sent } = makeHandler(async (_a, text) => ({
      text,
      parts: [
        { type: BridlePartTypes.Image, base64: 'AAAA', mediaType: 'image/png' },
      ],
      attachments: [attachment],
    }));

    await handler.handleMessage(client, {
      text: 'look',
      attachmentIds: ['a1'],
    });

    expect(sent).toHaveLength(1);
    expect(sent[0].attachments).toEqual([attachment]);
  });

  it('leaves a plain message untouched', async () => {
    const expand = jest.fn(async (_a: string, text: string) => ({
      text,
      parts: [],
      attachments: [],
    }));
    const { handler, client, sent } = makeHandler(
      expand as unknown as BridleAttachmentService['expand'],
    );

    await handler.handleMessage(client, { text: 'hello' });

    expect(sent).toHaveLength(1);
    expect(sent[0].text).toBe('hello');
    expect(sent[0].parts).toEqual([
      { type: BridlePartTypes.Text, text: 'hello' },
    ]);
  });

  it('reports a dead attachment to the client without sending anything', async () => {
    const { handler, client, sent, emitted } = makeHandler(async () => {
      throw new BadRequestException('Attachment a1 is no longer available');
    });

    await handler.handleMessage(client, {
      text: 'look at this',
      attachmentIds: ['a1'],
    });

    expect(sent).toHaveLength(0);
    expect(emitted).toEqual([
      {
        event: 'message_error',
        payload: { message: 'Attachment a1 is no longer available' },
      },
    ]);
  });

  it('ignores a message from a socket that never finished its handshake', async () => {
    const expand = jest.fn();
    const { handler, sent } = makeHandler(
      expand as unknown as BridleAttachmentService['expand'],
    );
    const stranger = { data: {}, emit: () => true } as unknown as Socket;

    await handler.handleMessage(stranger, { text: 'hello' });

    expect(sent).toHaveLength(0);
    expect(expand).not.toHaveBeenCalled();
  });
});

/**
 * The handshake decides `kind`, and `kind` is what the attachment ownership
 * rule reads on every later message — so a socket that mislabels itself hands
 * one visitor another's files. These two halves are pinned together: what
 * `handleConnection` writes onto `client.data`, and what `handleMessage`
 * forwards from it.
 */

interface IConnectOptions {
  auth?: Record<string, unknown>;
  origin?: string;
  agent?: { isPublic: boolean; allowedOrigins: string[] } | null;
  /** Stands in for `JwtService.verify`; the default rejects every token. */
  verify?: () => Record<string, unknown>;
  /** Stands in for `ShareLinkService.authorizeChat`; the default admits nobody. */
  authorizeChat?: AuthorizeChat;
  /** What the hub says about the agent's request limits at connect (CLEAN-224). */
  limit?: Record<string, unknown>;
  /** Stands in for `ConsoleReachService.admits`; the default admits everybody. */
  admits?: Admits;
  /** Stands in for `ConsoleReachService.ended`; the default: no session ended. */
  ended?: (session: { sid: string } | null) => Promise<boolean>;
  /** Stands in for `ConsoleReachService.knownEnded`; the default: none. */
  knownEnded?: (session: { sid: string }) => boolean;
  /** Stands in for `ShareLinkService.knownExchanged`; the default: none. */
  knownExchanged?: (agentId: string, presented: string) => boolean;
  /** Stands in for `ConsoleReachService.admitsFrom`; the default asks `admits`. */
  admitsFrom?: AdmitsFrom;
}

function makeConnection(options: IConnectOptions) {
  const registered: Array<{
    clientId: string;
    agentId: string;
    user?: { id: string; email?: string };
    origin?: string;
  }> = [];
  const hub = {
    registerClient: (
      clientId: string,
      agentId: string,
      _socketId: string,
      _send: unknown,
      _isAdmin: boolean,
      _prompt?: string,
      _capabilities?: string[],
      user?: { id: string; email?: string },
      origin?: string,
    ) => {
      registered.push({
        clientId,
        agentId,
        ...(user ? { user } : {}),
        ...(origin ? { origin } : {}),
      });
    },
    isAgentConnected: () => true,
    agentTools: () => null,
    currentSeq: () => 0,
    replaySince: () => [],
    agentLimitEvent: () => options.limit ?? null,
  };
  const shareLinks = {
    ...noShareExchanges,
    authorizeChat: options.authorizeChat ?? rejectEveryShare,
    ...(options.knownExchanged
      ? { knownExchanged: options.knownExchanged }
      : {}),
  };
  const jwt = {
    verify:
      options.verify ??
      (() => {
        throw new Error('invalid token');
      }),
  };
  const agentGateway = {
    findById: () => Promise.resolve(options.agent ?? null),
  };

  const admits = jest.fn(options.admits ?? admitEveryone);

  const handler = new BridleClientWsHandler(
    hub as never,
    {} as BridleAttachmentService,
    jwt as never,
    agentGateway as never,
    shareLinks as never,
    {} as never,
    reachOf(admits, options.ended, options.knownEnded, options.admitsFrom),
  );

  const emitted: Array<{ event: string; payload: unknown }> = [];
  let disconnected = 0;
  const client = {
    id: 'socket-1',
    data: {},
    handshake: {
      auth: options.auth ?? {},
      headers: options.origin ? { origin: options.origin } : {},
    },
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
      return true;
    },
    disconnect: () => {
      disconnected++;
    },
  } as unknown as Socket;

  return {
    handler,
    client,
    emitted,
    registered,
    admits,
    disconnected: () => disconnected,
  };
}

const PUBLIC_AGENT = { isPublic: true, allowedOrigins: ['https://embed.test'] };

describe('BridleClientWsHandler — handshake identity', () => {
  it('stores the JWT sub and kind "jwt" on the socket', async () => {
    const { handler, client, registered } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      verify: () => ({
        sub: 'u1',
        email: 'u1@example.test',
        sid: 'session-1',
        roles: ['User'],
      }),
    });

    await handler.handleConnection(client);

    expect(client.data).toEqual({
      clientId: 'u1',
      agentId: 'agent-1',
      email: 'u1@example.test',
      isAdmin: false,
      kind: 'jwt',
      console: { userId: 'u1', sid: 'session-1', role: 'User' },
    });
    expect(registered).toEqual([
      {
        clientId: 'u1',
        agentId: 'agent-1',
        user: { id: 'u1', email: 'u1@example.test' },
      },
    ]);
  });

  it('keeps the admin sub as the user while the channel stays "admin" (CLEAN-80)', async () => {
    const { handler, client, registered } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      verify: () => ({
        sub: 'u2',
        email: 'boss@example.test',
        sid: 'session-1',
        roles: ['Owner'],
      }),
    });

    await handler.handleConnection(client);

    expect(registered).toEqual([
      {
        clientId: 'admin',
        agentId: 'agent-1',
        user: { id: 'u2', email: 'boss@example.test' },
      },
    ]);
  });

  it('hands the handshake origin to the hub so messages can point back to the page (CLEAN-120)', async () => {
    const { handler, client, registered } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      origin: 'https://admin.ranch.test',
      verify: () => ({
        sub: 'u2',
        email: 'boss@example.test',
        sid: 'session-1',
        roles: ['Owner'],
      }),
    });

    await handler.handleConnection(client);

    expect(registered).toEqual([
      {
        clientId: 'admin',
        agentId: 'agent-1',
        user: { id: 'u2', email: 'boss@example.test' },
        origin: 'https://admin.ranch.test',
      },
    ]);
  });

  it('folds an admin token onto the shared "admin" client id, still kind "jwt"', async () => {
    const { handler, client } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      verify: () => ({
        sub: 'u2',
        email: 'boss@example.test',
        sid: 'session-1',
        roles: ['Owner'],
      }),
    });

    await handler.handleConnection(client);

    expect(client.data).toMatchObject({
      clientId: 'admin',
      isAdmin: true,
      kind: 'jwt',
    });
  });

  it('stores kind "anonymous" for a token-less public-agent visitor', async () => {
    const { handler, client, registered } = makeConnection({
      auth: { agentId: 'agent-1', anonId: 'visitor7' },
      origin: 'https://embed.test',
      agent: PUBLIC_AGENT,
    });

    await handler.handleConnection(client);

    expect(client.data).toEqual({
      clientId: 'anon-visitor7',
      agentId: 'agent-1',
      email: undefined,
      isAdmin: false,
      kind: 'anonymous',
    });
    expect(registered).toEqual([
      {
        clientId: 'anon-visitor7',
        agentId: 'agent-1',
        origin: 'https://embed.test',
      },
    ]);
  });

  it('lets a subdomain of a wildcard origin in, and not the bare domain', async () => {
    const agent = { isPublic: true, allowedOrigins: ['https://*.embed.test'] };
    const inside = makeConnection({
      auth: { agentId: 'agent-1', anonId: 'visitor7' },
      origin: 'https://shop.embed.test',
      agent,
    });
    await inside.handler.handleConnection(inside.client);
    expect(inside.client.data).toMatchObject({ kind: 'anonymous' });

    const bare = makeConnection({
      auth: { agentId: 'agent-1', anonId: 'visitor7' },
      origin: 'https://embed.test',
      agent,
    });
    await bare.handler.handleConnection(bare.client);
    expect(bare.registered).toEqual([]);
    expect(bare.disconnected()).toBe(1);
  });

  it('keeps kind "anonymous" when a bad token degrades to the public path', async () => {
    const { handler, client } = makeConnection({
      auth: { agentId: 'agent-1', token: 'expired', anonId: 'visitor7' },
      origin: 'https://embed.test',
      agent: PUBLIC_AGENT,
    });

    await handler.handleConnection(client);

    expect(client.data).toMatchObject({
      clientId: 'anon-visitor7',
      kind: 'anonymous',
    });
  });

  it('rejects an expired token on a private agent with TOKEN_EXPIRED so the console can renew', async () => {
    const { handler, client, emitted } = makeConnection({
      auth: { agentId: 'agent-1', token: 'stale' },
      origin: 'https://embed.test',
      agent: { isPublic: false, allowedOrigins: [] },
      verify: () => {
        throw Object.assign(new Error('jwt expired'), {
          name: 'TokenExpiredError',
        });
      },
    });

    await handler.handleConnection(client);

    expect(client.data).toEqual({});
    expect(emitted[0].event).toBe('bridle_error');
    expect(emitted[0].payload).toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('keeps INVALID_TOKEN for a forged token on a private agent', async () => {
    const { handler, client, emitted } = makeConnection({
      auth: { agentId: 'agent-1', token: 'forged' },
      origin: 'https://embed.test',
      agent: { isPublic: false, allowedOrigins: [] },
    });

    await handler.handleConnection(client);

    expect(emitted[0].payload).toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('rejects a token-less handshake on a private agent without touching data', async () => {
    const { handler, client, emitted } = makeConnection({
      auth: { agentId: 'agent-1' },
      origin: 'https://embed.test',
      agent: { isPublic: false, allowedOrigins: [] },
    });

    await handler.handleConnection(client);

    expect(client.data).toEqual({});
    expect(emitted[0].event).toBe('bridle_error');
    expect(emitted[0].payload).toMatchObject({ code: 'MISSING_TOKEN' });
  });
});

describe('BridleClientWsHandler — requester forwarded to expand', () => {
  const socket = (data: Record<string, unknown>) =>
    ({ data, emit: () => true }) as unknown as Socket;

  const spyExpand = () =>
    jest.fn(async () => ({ text: 'hi', parts: [], attachments: [] }));

  it('passes the handshake clientId and kind through as the requester', async () => {
    const expand = spyExpand();
    const { handler } = makeHandler(
      expand as unknown as BridleAttachmentService['expand'],
    );

    await handler.handleMessage(
      socket({ clientId: 'u1', agentId: 'agent-1', kind: 'jwt' }),
      { text: 'hi', attachmentIds: ['a1'] },
    );

    expect(expand).toHaveBeenCalledWith('agent-1', 'hi', ['a1'], {
      clientId: 'u1',
      kind: 'jwt',
    });
  });

  it('hands over the console session of a signed-in person, so the same rule decides as on the HTTP routes', async () => {
    // "Any object of this agent" is for a console session that manages it
    // (RANCH-79). The attachment service asks; the socket has to say who.
    const expand = spyExpand();
    const { handler } = makeHandler(
      expand as unknown as BridleAttachmentService['expand'],
    );
    const session = { userId: 'u1', sid: 'session-1', role: 'Admin' };

    await handler.handleMessage(
      socket({
        clientId: 'u1',
        agentId: 'agent-1',
        kind: 'jwt',
        console: session,
      }),
      { text: 'hi', attachmentIds: ['a1'] },
    );

    expect(expand).toHaveBeenCalledWith('agent-1', 'hi', ['a1'], {
      clientId: 'u1',
      kind: 'jwt',
      console: session,
    });
  });

  it('forwards the share kind unchanged for a share-link visitor', async () => {
    const expand = spyExpand();
    const { handler } = makeHandler(
      expand as unknown as BridleAttachmentService['expand'],
    );

    await handler.handleMessage(
      socket({ clientId: 'share-v7', agentId: 'agent-1', kind: 'share' }),
      { text: 'hi', attachmentIds: ['a1'] },
    );

    expect(expand).toHaveBeenCalledWith('agent-1', 'hi', ['a1'], {
      clientId: 'share-v7',
      kind: 'share',
    });
  });

  it('falls back to anonymous when the socket carries no kind', async () => {
    const expand = spyExpand();
    const { handler } = makeHandler(
      expand as unknown as BridleAttachmentService['expand'],
    );

    await handler.handleMessage(socket({ clientId: 'anon-9', agentId: 'a2' }), {
      text: 'hi',
      attachmentIds: ['a1'],
    });

    expect(expand).toHaveBeenCalledWith('a2', 'hi', ['a1'], {
      clientId: 'anon-9',
      kind: 'anonymous',
    });
  });
});

/**
 * The share-link pair on the socket. The HTTP routes already accept it; the
 * handshake must admit the same visitor the same way, and a revoked link has
 * to stop a socket that is already open — a visitor who keeps the tab open
 * across a revoke must not chat for as long as the connection lives.
 */
describe('BridleClientWsHandler — share-link handshake', () => {
  const PRIVATE_AGENT = { isPublic: false, allowedOrigins: [] };
  const admitVisitor: AuthorizeChat = (token, agentId, visitorId) =>
    token === 'sl_good' && agentId === 'agent-1' && visitorId === 'v7'
      ? Promise.resolve('share-v7')
      : Promise.reject(
          new ForbiddenException({ code: ShareLinkErrorCodes.LinkInvalid }),
        );

  it('admits a valid pair as kind "share" and keeps the pair on the socket', async () => {
    const { handler, client, registered, emitted } = makeConnection({
      auth: { agentId: 'agent-1', shareToken: 'sl_good', shareVisitor: 'v7' },
      agent: PRIVATE_AGENT,
      authorizeChat: admitVisitor,
    });

    await handler.handleConnection(client);

    expect(client.data).toEqual({
      clientId: 'share-v7',
      agentId: 'agent-1',
      email: undefined,
      isAdmin: false,
      kind: 'share',
      share: { token: 'sl_good', proof: 'v7' },
    });
    expect(registered).toEqual([{ clientId: 'share-v7', agentId: 'agent-1' }]);
    expect(emitted[0]).toEqual({
      event: 'welcome',
      payload: { clientId: 'share-v7', seq: 0 },
    });
  });

  it('rejects a dead link with the service code and never registers the socket', async () => {
    const { handler, client, registered, emitted, disconnected } =
      makeConnection({
        auth: { agentId: 'agent-1', shareToken: 'sl_dead', shareVisitor: 'v7' },
        agent: PRIVATE_AGENT,
        authorizeChat: admitVisitor,
      });

    await handler.handleConnection(client);

    expect(client.data).toEqual({});
    expect(registered).toEqual([]);
    expect(emitted[0].event).toBe('bridle_error');
    expect(emitted[0].payload).toMatchObject({ code: 'SHARE_LINK_INVALID' });
    expect(disconnected()).toBe(1);
  });

  it('treats an empty token as offered, not as a token-less visitor', async () => {
    const { handler, client, emitted } = makeConnection({
      auth: { agentId: 'agent-1', shareToken: '', shareVisitor: 'v7' },
      origin: 'https://embed.test',
      agent: PUBLIC_AGENT,
      authorizeChat: admitVisitor,
    });

    await handler.handleConnection(client);

    // A public agent would have admitted an anonymous visitor — but a share
    // pair was offered, so the pair's verdict stands.
    expect(client.data).toEqual({});
    expect(emitted[0].payload).toMatchObject({ code: 'SHARE_LINK_INVALID' });
  });

  it('lets the pair decide when the console token next to it is unusable', async () => {
    const { handler, client } = makeConnection({
      auth: {
        agentId: 'agent-1',
        token: 'stale',
        shareToken: 'sl_good',
        shareVisitor: 'v7',
      },
      agent: PRIVATE_AGENT,
      authorizeChat: admitVisitor,
    });

    await handler.handleConnection(client);

    expect(client.data).toMatchObject({ clientId: 'share-v7', kind: 'share' });
  });

  it('still lets a valid console token win over the pair', async () => {
    const { handler, client } = makeConnection({
      auth: {
        agentId: 'agent-1',
        token: 'signed',
        shareToken: 'sl_good',
        shareVisitor: 'v7',
      },
      agent: PRIVATE_AGENT,
      verify: () => ({ sub: 'u1', sid: 'session-1', roles: ['User'] }),
      authorizeChat: admitVisitor,
    });

    await handler.handleConnection(client);

    expect(client.data).toMatchObject({ clientId: 'u1', kind: 'jwt' });
    expect(client.data).not.toHaveProperty('share');
  });

  it('drops an open share socket on the first message after the link is revoked', async () => {
    let revoked = false;
    const authorizeChat: AuthorizeChat = () =>
      revoked
        ? Promise.reject(
            new ForbiddenException({ code: ShareLinkErrorCodes.LinkInvalid }),
          )
        : Promise.resolve('share-v7');
    const { handler, client, sent, emitted, disconnected } = makeHandler(
      async () => ({ text: 'hi', parts: [], attachments: [] }),
      authorizeChat,
    );
    client.data = {
      clientId: 'share-v7',
      agentId: 'agent-1',
      kind: 'share',
      share: { token: 'sl_good', proof: 'v7' },
    };

    await handler.handleMessage(client, { text: 'hi' });
    expect(sent).toHaveLength(1);

    revoked = true;
    await handler.handleMessage(client, { text: 'still there?' });

    expect(sent).toHaveLength(1);
    expect(emitted).toEqual([
      {
        event: 'bridle_error',
        payload: { code: 'SHARE_LINK_INVALID', agentId: 'agent-1' },
      },
    ]);
    expect(disconnected()).toBe(1);
  });
});

/**
 * A visitor is proven by a proof, not by the name of their conversation
 * (RANCH-79). The socket presents the proof as `shareVisitor`; which
 * conversation it is comes from the service, and an id from before the
 * change stops opening one the moment it is exchanged for a proof, on a
 * socket that is already open too.
 */
describe('BridleClientWsHandler — the share visitor and their proof', () => {
  const PRIVATE_AGENT = { isPublic: false, allowedOrigins: [] };
  const PROOF = 'pRoofOfThisBrowser0001';
  const LEGACY_ID = 'oLdVisitorIdFromBefore';
  const NAME = 'share-made-up-by-the-server';

  it('takes the name of the conversation from the service, and sends the proof nowhere', async () => {
    const authorizeChat: AuthorizeChat = (_token, _agentId, presented) =>
      presented === PROOF
        ? Promise.resolve(NAME)
        : Promise.reject(
            new ForbiddenException({ code: ShareLinkErrorCodes.LinkInvalid }),
          );
    const { handler, client, registered, emitted } = makeConnection({
      auth: { agentId: 'agent-1', shareToken: 'sl_good', shareVisitor: PROOF },
      agent: PRIVATE_AGENT,
      authorizeChat,
    });

    await handler.handleConnection(client);

    expect(client.data).toMatchObject({
      clientId: NAME,
      kind: 'share',
      share: { token: 'sl_good', proof: PROOF },
    });
    expect(registered).toEqual([{ clientId: NAME, agentId: 'agent-1' }]);
    // Nothing the socket was sent, and nothing the hub was told, carries it.
    expect(JSON.stringify(emitted)).not.toContain(PROOF);
    expect(JSON.stringify(registered)).not.toContain(PROOF);
  });

  it.each([
    ShareLinkErrorCodes.VisitorReplaced,
    ShareLinkErrorCodes.VisitorExpired,
  ])('turns away an old id the service no longer takes: %s', async (code) => {
    const { handler, client, registered, emitted, disconnected } =
      makeConnection({
        auth: {
          agentId: 'agent-1',
          shareToken: 'sl_good',
          shareVisitor: LEGACY_ID,
        },
        agent: PRIVATE_AGENT,
        authorizeChat: () =>
          Promise.reject(
            new ForbiddenException({ code, message: 'What to do about it.' }),
          ),
      });

    await handler.handleConnection(client);

    expect(client.data).toEqual({});
    expect(registered).toEqual([]);
    expect(emitted[0].event).toBe('bridle_error');
    expect(emitted[0].payload).toMatchObject({ code });
    expect(JSON.stringify(emitted)).not.toContain(LEGACY_ID);
    expect(disconnected()).toBe(1);
  });

  it('sees an exchange that landed while the handshake waited, before the socket takes its place', async () => {
    // The id was still taken when the service was asked, and exchanged
    // before the handshake ended: no listener could have seen this socket.
    const knownExchanged = jest.fn(
      (agentId: string, presented: string) =>
        agentId === 'agent-1' && presented === LEGACY_ID,
    );
    const { handler, client, registered, emitted, disconnected } =
      makeConnection({
        auth: {
          agentId: 'agent-1',
          shareToken: 'sl_good',
          shareVisitor: LEGACY_ID,
        },
        agent: PRIVATE_AGENT,
        authorizeChat: () => Promise.resolve(`share-${LEGACY_ID}`),
        knownExchanged,
      });

    await handler.handleConnection(client);

    expect(knownExchanged).toHaveBeenCalledWith('agent-1', LEGACY_ID);
    expect(client.data).toEqual({});
    expect(registered).toEqual([]);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].payload).toMatchObject({
      code: 'SHARE_VISITOR_REPLACED',
    });
    expect(disconnected()).toBe(1);
  });

  // The holder of a conversation can change under an open socket: a claim
  // deleted by hand, or a browser that took its old conversation back. The
  // routes ask on every request and use the answer; so does the socket.
  it('closes a socket whose proof no longer opens the conversation it is in, on its next message', async () => {
    const { handler, client, sent, emitted, disconnected } = makeHandler(
      (_agentId, text) => Promise.resolve({ text, parts: [], attachments: [] }),
      // The proof is still somebody's: it opens another conversation now.
      () => Promise.resolve('share-a-new-one-of-their-own'),
    );
    client.data = {
      clientId: `share-${LEGACY_ID}`,
      agentId: 'agent-1',
      kind: 'share',
      share: { token: 'sl_good', proof: PROOF },
    };

    const ack = await handler.handleMessage(client, { text: 'still me' });

    expect(sent).toEqual([]);
    expect(emitted).toEqual([
      {
        event: 'bridle_error',
        payload: { code: 'SHARE_VISITOR_REPLACED', agentId: 'agent-1' },
      },
    ]);
    expect(disconnected()).toBe(1);
    expect(ack).toMatchObject({ status: 'rejected' });
    expect(JSON.stringify([emitted, ack])).not.toContain(PROOF);
  });

  it('sends the message of a socket whose proof still opens its conversation', async () => {
    const { handler, client, sent, disconnected } = makeHandler(
      (_agentId, text) => Promise.resolve({ text, parts: [], attachments: [] }),
      () => Promise.resolve(NAME),
    );
    client.data = {
      clientId: NAME,
      agentId: 'agent-1',
      kind: 'share',
      share: { token: 'sl_good', proof: PROOF },
    };

    await handler.handleMessage(client, { text: 'hello' });

    expect(sent.map((m) => m.clientId)).toEqual([NAME]);
    expect(disconnected()).toBe(0);
  });

  function openShareSockets() {
    let exchanged: ((exchange: IExchange) => void) | undefined;
    const shareLinks = {
      knownExchanged: () => false,
      onLegacyExchanged: (listener: (exchange: IExchange) => void) => {
        exchanged = listener;
        return () => undefined;
      },
    };
    const handler = new BridleClientWsHandler(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      shareLinks as never,
      {} as never,
      reachOf(admitEveryone),
    );
    const socket = (data: Record<string, unknown>) => {
      const state = { emitted: [] as unknown[], disconnected: 0 };
      const client = {
        data,
        emit: (event: string, payload: unknown) => {
          state.emitted.push({ event, payload });
          return true;
        },
        disconnect: () => {
          state.disconnected++;
        },
      } as unknown as Socket;
      return { client, state };
    };
    const name = `share-${LEGACY_ID}`;
    const share = (agentId: string, proof: string) =>
      socket({
        clientId: name,
        agentId,
        kind: 'share',
        share: { token: 'sl_good', proof },
      });
    const open = [
      // Admitted on the old id alone: an old page, or whoever read the name.
      share('agent-1', LEGACY_ID),
      // The browser that made the exchange, on the same conversation.
      share('agent-1', PROOF),
      // The same value on another agent is another agent's matter.
      share('agent-2', LEGACY_ID),
      // A console person reading the conversation they manage.
      socket({
        clientId: 'user-ada',
        agentId: 'agent-1',
        kind: 'jwt',
        console: { userId: 'user-ada', sid: 'session-1', role: 'User' },
      }),
    ];
    handler.server = {
      sockets: new Map(open.map((s, i) => [`socket-${i}`, s.client])),
    } as never;
    handler.onModuleInit();
    return {
      open: open.map((s) => s.state),
      exchange: () =>
        exchanged?.({ agentId: 'agent-1', channel: name, legacyId: LEGACY_ID }),
    };
  }

  it('closes the sockets admitted on an old id when it is exchanged, each told why first', () => {
    const { open, exchange } = openShareSockets();

    exchange();

    const [onTheOldId] = open;
    expect(onTheOldId.emitted).toEqual([
      {
        event: 'bridle_error',
        payload: { code: 'SHARE_VISITOR_REPLACED', agentId: 'agent-1' },
      },
    ]);
    expect(onTheOldId.disconnected).toBe(1);
  });

  it('leaves the proof’s own socket, another agent’s and a console person’s connected', () => {
    const { open, exchange } = openShareSockets();

    exchange();

    const [, proven, otherAgent, person] = open;
    expect([proven, otherAgent, person].map((s) => s.disconnected)).toEqual([
      0, 0, 0,
    ]);
    expect([proven, otherAgent, person].flatMap((s) => s.emitted)).toEqual([]);
  });
});

/**
 * The access lists on the socket (CLEAN-231). A console person whose lists
 * hide the agent is turned away as from an agent that does not exist, at
 * the handshake and again on every message, because access can be taken
 * away while the socket stays open. Only a person's own console token is
 * asked; whether the lists reach the agent is `ConsoleReachService`'s
 * answer, stubbed here.
 */
describe('BridleClientWsHandler — access lists (CLEAN-231)', () => {
  const SESSION = { userId: 'u1', sid: 'session-1', role: 'Admin' };
  const consoleToken = () => ({
    sub: 'u1',
    sid: 'session-1',
    roles: ['Admin'],
  });

  it('rejects the handshake with AGENT_NOT_FOUND and never registers the socket', async () => {
    const { handler, client, emitted, registered, admits, disconnected } =
      makeConnection({
        auth: { agentId: 'agent-1', token: 'signed' },
        verify: consoleToken,
        admits: () => Promise.resolve(false),
      });

    await handler.handleConnection(client);

    expect(admits).toHaveBeenCalledWith(SESSION, 'agent-1');
    expect(emitted).toEqual([
      {
        event: 'bridle_error',
        payload: { code: 'AGENT_NOT_FOUND', agentId: 'agent-1' },
      },
    ]);
    expect(disconnected()).toBe(1);
    expect(registered).toEqual([]);
    expect(client.data).toEqual({});
  });

  describe('a public agent stays open to a person its lists leave out (RANCH-85)', () => {
    it('asks the reach with the address the browser is on', async () => {
      const seen: unknown[] = [];
      const { handler, client, registered, disconnected } = makeConnection({
        auth: { agentId: 'agent-1', token: 'signed' },
        verify: consoleToken,
        admits: () => Promise.resolve(false),
        admitsFrom: (_s, _a, origin) => {
          seen.push(origin);
          return Promise.resolve(origin === 'https://embed.test');
        },
        agent: PUBLIC_AGENT,
        origin: 'https://embed.test',
      });

      await handler.handleConnection(client);

      expect(seen).toEqual(['https://embed.test']);
      expect(registered).toHaveLength(1);
      expect(disconnected()).toBe(0);
    });

    it('turns them away when the reach says no', async () => {
      const { handler, client, registered, emitted } = makeConnection({
        auth: { agentId: 'agent-1', token: 'signed' },
        verify: consoleToken,
        admits: () => Promise.resolve(false),
        agent: PUBLIC_AGENT,
        origin: 'https://elsewhere.test',
      });

      await handler.handleConnection(client);

      expect(registered).toEqual([]);
      expect(emitted[0]?.payload).toMatchObject({
        code: 'AGENT_NOT_FOUND',
        agentId: 'agent-1',
      });
    });
  });

  it('keeps the session on an admitted socket, for the checks that follow', async () => {
    const { handler, client, registered, disconnected } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      verify: consoleToken,
    });

    await handler.handleConnection(client);

    // An Admin is their own client since CLEAN-236, and still an administrator.
    expect(client.data).toMatchObject({
      clientId: 'u1',
      isAdmin: true,
      console: SESSION,
    });
    expect(registered).toHaveLength(1);
    expect(disconnected()).toBe(0);
  });

  it('does not ask the lists about a token that is no console session', async () => {
    // An embed token names no person the lists apply to; a refusal here
    // would lock visitors out. (A token with roles and no session id is no
    // chat identity at all since RANCH-8: see the allowlist spec.)
    for (const payload of [
      { sub: 'u1', sid: 'session-1', roles: ['User'], typ: 'embed' },
    ]) {
      const { handler, client, registered, admits } = makeConnection({
        auth: { agentId: 'agent-1', token: 'signed' },
        verify: () => payload,
        admits: () => Promise.resolve(false),
      });

      await handler.handleConnection(client);

      expect(admits).not.toHaveBeenCalled();
      expect(registered).toHaveLength(1);
    }
  });

  it('rejects a message and drops the socket once the agent is out of reach', async () => {
    let reached = true;
    const { handler, client, sent, emitted, disconnected } = makeHandler(
      async () => ({ text: 'hi', parts: [], attachments: [] }),
      rejectEveryShare,
      () => Promise.resolve(reached),
    );
    client.data = { clientId: 'u1', agentId: 'agent-1', kind: 'jwt' };

    // A socket with no console session is not asked at all.
    reached = false;
    await handler.handleMessage(client, { text: 'hi' });
    expect(sent).toHaveLength(1);

    client.data = { ...client.data, console: SESSION };
    const ack = await handler.handleMessage(client, { text: 'still there?' });

    expect(ack).toEqual({
      status: 'rejected',
      code: 'AGENT_NOT_FOUND',
      message: 'Agent not found',
    });
    expect(sent).toHaveLength(1);
    expect(emitted).toEqual([
      {
        event: 'bridle_error',
        payload: { code: 'AGENT_NOT_FOUND', agentId: 'agent-1' },
      },
    ]);
    expect(disconnected()).toBe(1);
  });
});

describe('BridleClientWsHandler — limit state at connect (CLEAN-224)', () => {
  const FULL = {
    type: 'agent_limit',
    agentId: 'agent-1',
    limited: true,
    retryAfterMs: 1_800_000,
    window: 'hour',
  };

  it('tells a chat that opens while an hour or day limit is full, after welcome', async () => {
    const { handler, client, emitted } = makeConnection({
      auth: { agentId: 'agent-1' },
      origin: 'https://embed.test',
      agent: PUBLIC_AGENT,
      limit: FULL,
    });

    await handler.handleConnection(client);

    const events = emitted.map((e) => e.event);
    expect(events).toContain('agent_limit');
    expect(events.indexOf('agent_limit')).toBeGreaterThan(
      events.indexOf('welcome'),
    );
    expect(emitted.find((e) => e.event === 'agent_limit')?.payload).toEqual(
      FULL,
    );
  });

  it('tells an operator too, so their chat can say visitors are waiting', async () => {
    const { handler, client, emitted } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      verify: () => ({ sub: 'u2', sid: 'session-1', roles: ['Owner'] }),
      limit: FULL,
    });

    await handler.handleConnection(client);

    expect(emitted.map((e) => e.event)).toContain('agent_limit');
  });

  it('says nothing when no limit is full', async () => {
    const { handler, client, emitted } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      verify: () => ({ sub: 'u1', sid: 'session-1', roles: ['User'] }),
    });

    await handler.handleConnection(client);

    expect(emitted.map((e) => e.event)).not.toContain('agent_limit');
  });
});

/**
 * An account that is deleted (CLEAN-231). Its token is still a valid token
 * for a few minutes, so nothing may be left to a question about its access:
 * every socket it holds is closed, on whatever agent, and nobody else's.
 */
describe('BridleClientWsHandler — a deleted account’s sockets', () => {
  function sockets() {
    let removed: ((userId: string) => void) | undefined;
    const admits = jest.fn<Promise<boolean>, [unknown, string]>(() =>
      // Nobody may be asked; if somebody is, the answer would keep the socket.
      Promise.resolve(true),
    );
    const reach = {
      admits,
      onChanged: jest.fn().mockReturnValue(() => undefined),
      onRemoved: jest.fn((listener: (userId: string) => void) => {
        removed = listener;
        return () => undefined;
      }),
      onSessionsEnded: jest.fn().mockReturnValue(() => undefined),
    } as unknown as ConsoleReachService;
    const handler = new BridleClientWsHandler(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      noShareExchanges as never,
      {} as never,
      reach,
    );
    const socket = (userId: string | null, agentId: string) => {
      const state = { emitted: [] as unknown[], disconnected: 0 };
      const client = {
        data: {
          clientId: userId ?? 'anon-1',
          agentId,
          ...(userId
            ? { console: { userId, sid: `sid-${userId}`, role: 'User' } }
            : {}),
        },
        emit: (event: string, payload: unknown) => {
          state.emitted.push({ event, payload });
          return true;
        },
        disconnect: () => {
          state.disconnected++;
        },
      } as unknown as Socket;
      return { client, state };
    };
    const open = [
      socket('user-gone', 'agent-1'),
      socket('user-gone', 'agent-2'),
      socket('user-stays', 'agent-1'),
      socket(null, 'agent-1'),
    ];
    handler.server = {
      sockets: new Map(open.map((s, i) => [`socket-${i}`, s.client])),
    } as never;
    handler.onModuleInit();
    return { open, admits, remove: (userId: string) => removed?.(userId) };
  }

  it('closes every socket of that account, without asking the lists', () => {
    const { open, admits, remove } = sockets();

    remove('user-gone');

    const [first, second, other, anonymous] = open.map((s) => s.state);
    expect(first.disconnected).toBe(1);
    expect(second.disconnected).toBe(1);
    expect(first.emitted).toEqual([
      {
        event: 'bridle_error',
        payload: { code: 'AGENT_NOT_FOUND', agentId: 'agent-1' },
      },
    ]);
    // Another person on the same agent, and a visitor, are left alone.
    expect(other.disconnected).toBe(0);
    expect(anonymous.disconnected).toBe(0);
    // Unconditional: a wrong or failed answer cannot keep a socket open.
    expect(admits).not.toHaveBeenCalled();
  });
});

/**
 * RANCH-8, audit §3: the live stream, its replay buffer and the sends of a
 * socket open only for a chat credential. A purpose token gets the answer a
 * forged token gets.
 */
describe('BridleClientWsHandler — purpose tokens (RANCH-8)', () => {
  it.each([
    ['browser view link', { sub: 'u1', sid: 'bs-1', scope: 'browser:vnc' }],
    [
      'browser extension',
      { sub: 'u1', agentId: 'agent-1', userId: 'u1', scope: 'browser:cookies' },
    ],
    [
      'integration extension',
      { sub: 'u1', scope: 'integration:cookies', typ: 'ext-integration' },
    ],
    [
      'file open link',
      { sub: 'open-link', agentId: 'agent-1', path: 'a.md', typ: 'open-link' },
    ],
  ])('%s is refused at the handshake', async (_label, payload) => {
    const { handler, client, emitted, registered } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      origin: 'https://embed.test',
      agent: { isPublic: false, allowedOrigins: [] },
      verify: () => payload,
    });

    await handler.handleConnection(client);

    expect(registered).toHaveLength(0);
    expect(emitted[0].payload).toMatchObject({ code: 'INVALID_TOKEN' });
  });
});

/**
 * RANCH-79 (A7, FR-036). A console session that was ended (a sign-out, a
 * new password, a disabling, a new role, a deletion) loses the chat socket
 * with it: a handshake with its token is refused, and the sockets it holds
 * open are closed at that moment. The code is the one both consoles renew
 * on; the renewal is refused for an ended session, and the console then
 * says the session is over instead of reconnecting for ever.
 */
describe('BridleClientWsHandler — a console session that was ended (RANCH-79)', () => {
  const asUser = () => ({
    sub: 'u1',
    email: 'u1@example.test',
    sid: 'session-1',
    roles: ['User'],
  });
  const endedIs =
    (...sids: string[]) =>
    (session: { sid: string } | null) =>
      Promise.resolve(!!session && sids.includes(session.sid));

  it('is refused at the handshake with TOKEN_EXPIRED; nobody is registered and the lists are not asked', async () => {
    const { handler, client, emitted, registered, admits, disconnected } =
      makeConnection({
        auth: { agentId: 'agent-1', token: 'signed' },
        verify: asUser,
        ended: endedIs('session-1'),
      });

    await handler.handleConnection(client);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      event: 'bridle_error',
      payload: { code: 'TOKEN_EXPIRED', agentId: 'agent-1' },
    });
    expect(disconnected()).toBe(1);
    expect(registered).toHaveLength(0);
    expect(admits).not.toHaveBeenCalled();
    expect(client.data).toEqual({});
  });

  it('lets another session of the same person connect', async () => {
    const { handler, client, registered, disconnected } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      verify: asUser,
      ended: endedIs('session-0'),
    });

    await handler.handleConnection(client);

    expect(disconnected()).toBe(0);
    expect(registered).toHaveLength(1);
  });

  it('refuses the handshake as well when the question cannot be answered', async () => {
    const { handler, client, emitted, registered, disconnected } =
      makeConnection({
        auth: { agentId: 'agent-1', token: 'signed' },
        verify: asUser,
        ended: () => Promise.reject(new Error('database is down')),
      });

    await handler.handleConnection(client);

    expect(emitted[0]).toMatchObject({ payload: { code: 'TOKEN_EXPIRED' } });
    expect(disconnected()).toBe(1);
    expect(registered).toHaveLength(0);
  });

  it('is a visitor like any other on a public embed: no person, no console session', async () => {
    const { handler, client, registered } = makeConnection({
      auth: { agentId: 'agent-1', token: 'signed' },
      verify: asUser,
      ended: endedIs('session-1'),
      agent: PUBLIC_AGENT,
      origin: 'https://embed.test',
    });

    await handler.handleConnection(client);

    expect(registered).toHaveLength(1);
    expect(registered[0].clientId).toMatch(/^anon-/);
    expect(registered[0].user).toBeUndefined();
    expect((client.data as Record<string, unknown>).console).toBeUndefined();
  });

  // The handshake asks whether the session has ended, then waits for other
  // answers before the socket carries its session. A session that ends in
  // that wait has passed the first question, and the pass that closes the
  // sockets of ended sessions cannot see this one yet.
  it('is disconnected when the session ends while the handshake is still asking whether the person reaches the agent', async () => {
    const over = new Set<string>();
    const { handler, client, emitted, registered, disconnected } =
      makeConnection({
        auth: { agentId: 'agent-1', token: 'signed' },
        verify: asUser,
        // Not ended when the handshake asks first.
        ended: (session) => Promise.resolve(!!session && over.has(session.sid)),
        // The sign-out lands while the lists are being asked.
        admits: () => {
          over.add('session-1');
          return Promise.resolve(true);
        },
        knownEnded: (session) => over.has(session.sid),
      });

    await handler.handleConnection(client);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      event: 'bridle_error',
      payload: { code: 'TOKEN_EXPIRED', agentId: 'agent-1' },
    });
    expect(disconnected()).toBe(1);
    expect(registered).toHaveLength(0);
    expect(client.data).toEqual({});
  });

  function openSockets() {
    let sessionsEnded: ((sessionIds: readonly string[]) => void) | undefined;
    const admits = jest.fn<Promise<boolean>, [unknown, string]>(() =>
      Promise.resolve(true),
    );
    const reach = {
      admits,
      onChanged: jest.fn().mockReturnValue(() => undefined),
      onRemoved: jest.fn().mockReturnValue(() => undefined),
      onSessionsEnded: jest.fn(
        (listener: (sessionIds: readonly string[]) => void) => {
          sessionsEnded = listener;
          return () => undefined;
        },
      ),
    } as unknown as ConsoleReachService;
    const handler = new BridleClientWsHandler(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      noShareExchanges as never,
      {} as never,
      reach,
    );
    const socket = (userId: string | null, sid: string, agentId: string) => {
      const state = { emitted: [] as unknown[], disconnected: 0 };
      const client = {
        data: {
          clientId: userId ?? 'anon-1',
          agentId,
          ...(userId ? { console: { userId, sid, role: 'User' } } : {}),
        },
        emit: (event: string, payload: unknown) => {
          state.emitted.push({ event, payload });
          return true;
        },
        disconnect: () => {
          state.disconnected++;
        },
      } as unknown as Socket;
      return { client, state };
    };
    const open = [
      socket('user-ada', 'session-old', 'agent-1'),
      socket('user-ada', 'session-old', 'agent-2'),
      socket('user-ada', 'session-kept', 'agent-1'),
      socket('user-bob', 'session-bob', 'agent-1'),
      socket(null, '', 'agent-1'),
    ];
    handler.server = {
      sockets: new Map(open.map((s, i) => [`socket-${i}`, s.client])),
    } as never;
    handler.onModuleInit();
    return {
      open: open.map((s) => s.state),
      admits,
      end: (...sessionIds: string[]) => sessionsEnded?.(sessionIds),
    };
  }

  it('loses the sockets it holds open, on every agent, each told why first', () => {
    const { open, end } = openSockets();

    end('session-old');

    const [first, second] = open;
    expect(first.emitted).toEqual([
      {
        event: 'bridle_error',
        payload: { code: 'TOKEN_EXPIRED', agentId: 'agent-1' },
      },
    ]);
    expect(first.disconnected).toBe(1);
    expect(second.emitted).toEqual([
      {
        event: 'bridle_error',
        payload: { code: 'TOKEN_EXPIRED', agentId: 'agent-2' },
      },
    ]);
    expect(second.disconnected).toBe(1);
  });

  it('leaves the same person’s other session, other people and visitors connected, and asks no list', () => {
    const { open, admits, end } = openSockets();

    end('session-old');

    const [, , kept, bob, anonymous] = open;
    expect([kept, bob, anonymous].map((s) => s.disconnected)).toEqual([
      0, 0, 0,
    ]);
    expect([kept, bob, anonymous].flatMap((s) => s.emitted)).toEqual([]);
    expect(admits).not.toHaveBeenCalled();
  });
});
