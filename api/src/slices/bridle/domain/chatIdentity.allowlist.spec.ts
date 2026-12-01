import { clientIdFromJwtPayload, consoleSessionOf } from './chatIdentity';

/**
 * RANCH-8, audit §3 (`chatIdentity.ts:clientIdFromJwtPayload:purpose-token-
 * as-chat-identity`). Every chat surface takes its identity from this one
 * function: the HTTP message and transcript routes, the attachment guard,
 * the /ws/client handshake and /ws/me. It used to accept any signed payload
 * with a `sub`, so a token issued for one narrow job opened the person's
 * conversations on every agent, past their access lists: the link to a
 * browser session view (handed to the agent itself), the browser and
 * integration extension tokens (a year long) and a single-file open link.
 *
 * It is an allowlist now (FR-006, FR-007): a person's console session, a
 * chat embed token, or the agent's own token for its own side. Anything else
 * is no identity, which every caller answers as a missing credential.
 */

const SESSION = { sub: 'user-p', email: 'p@ranch.test', sid: 'sess-1' };

describe('clientIdFromJwtPayload accepts three kinds of credential (FR-006)', () => {
  it('a console session: the Owner is `admin`, anyone else their id', () => {
    expect(clientIdFromJwtPayload({ ...SESSION, roles: ['Owner'] })).toEqual({
      clientId: 'admin',
      isAdmin: true,
    });
    expect(clientIdFromJwtPayload({ ...SESSION, roles: ['Admin'] })).toEqual({
      clientId: 'user-p',
      isAdmin: true,
    });
    expect(clientIdFromJwtPayload({ ...SESSION, roles: ['User'] })).toEqual({
      clientId: 'user-p',
      isAdmin: false,
    });
  });

  it('an embed token, as before', () => {
    expect(
      clientIdFromJwtPayload({ sub: 'wslid-A1', roles: [], typ: 'embed' }),
    ).toEqual({ clientId: 'wslid-A1', isAdmin: false });
  });

  it('the agent’s own token, for its own side', () => {
    expect(
      clientIdFromJwtPayload({ sub: 'agent:agent-1', roles: ['Owner'] }),
    ).toEqual({ clientId: 'agent:agent-1', isAdmin: false });
  });
});

describe('and nothing else: every purpose token is no identity (FR-007, FR-008)', () => {
  const PURPOSE: [string, Record<string, unknown>][] = [
    // As BrowserlessClient.buildVncUrl signs it, before and after RANCH-8.
    ['browser view link', { sub: 'user-p', sid: 'bs-1', scope: 'browser:vnc' }],
    [
      'browser view link, typed',
      { sub: 'user-p', sid: 'bs-1', scope: 'browser:vnc', typ: 'vnc' },
    ],
    // As the browser extension's mint signs it.
    [
      'browser extension',
      {
        sub: 'user-p',
        agentId: 'agent-1',
        userId: 'user-p',
        scope: 'browser:cookies',
      },
    ],
    [
      'browser extension, typed',
      {
        sub: 'user-p',
        agentId: 'agent-1',
        userId: 'user-p',
        scope: 'browser:cookies',
        typ: 'ext-browser',
      },
    ],
    ['integration extension', { sub: 'user-o', scope: 'integration:cookies' }],
    [
      'integration extension, typed',
      { sub: 'user-o', scope: 'integration:cookies', typ: 'ext-integration' },
    ],
    // As OpenLinkService.mint signs it.
    [
      'single-file open link',
      { sub: 'open-link', agentId: 'agent-1', path: 'notes.md', kind: 'text' },
    ],
    [
      'single-file open link, typed',
      {
        sub: 'open-link',
        agentId: 'agent-1',
        path: 'notes.md',
        kind: 'text',
        typ: 'open-link',
      },
    ],
  ];

  it.each(PURPOSE)('%s', (_label, payload) => {
    expect(clientIdFromJwtPayload(payload)).toBeNull();
    expect(consoleSessionOf(payload)).toBeNull();
  });

  it('a purpose token never becomes a person by carrying roles too', () => {
    expect(
      clientIdFromJwtPayload({
        ...SESSION,
        roles: ['Owner'],
        scope: 'browser:vnc',
      }),
    ).toBeNull();
    expect(
      clientIdFromJwtPayload({ ...SESSION, roles: ['User'], typ: 'vnc' }),
    ).toBeNull();
    expect(
      clientIdFromJwtPayload({
        sub: 'open-link',
        sid: 's',
        roles: ['User'],
      }),
    ).toBeNull();
  });

  it('roles without a console session prove nobody', () => {
    expect(
      clientIdFromJwtPayload({ sub: 'user-p', roles: ['Owner'] }),
    ).toBeNull();
    expect(
      clientIdFromJwtPayload({ sub: 'user-p', roles: ['User'] }),
    ).toBeNull();
    expect(clientIdFromJwtPayload({ roles: ['Owner'] })).toBeNull();
  });

  it('an embed token that also names a scope proves nothing', () => {
    expect(
      clientIdFromJwtPayload({
        sub: 'wslid-A1',
        roles: [],
        typ: 'embed',
        scope: 'browser:vnc',
      }),
    ).toBeNull();
  });

  it('a call token too: the verifiers drop them first, this is the second wall', () => {
    for (const typ of ['acting', 'handover']) {
      expect(
        clientIdFromJwtPayload({ ...SESSION, roles: ['Owner'], typ }),
      ).toBeNull();
    }
  });
});
