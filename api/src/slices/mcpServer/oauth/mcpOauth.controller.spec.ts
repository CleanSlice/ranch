import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  OutsideAddressRefused,
  checkOutsideAddressShape,
  outsideAddressRefusal,
} from '#/setup/outsideAddress';
import { McpOauthController } from './mcpOauth.controller';
import {
  McpOauthCallbackForbidden,
  McpOauthCallbackRefused,
} from './domain/mcpOauthCallbackRefusal';

/**
 * RANCH-79, A35. The callback page is public: whoever holds a link to it
 * reads it. It repeats a rejection only when this API worded it for the
 * person signing in. A remote server's answer, an address the rule refused
 * and anything unexpected are logged and shown as one fixed sentence.
 */
const MARKER = 'MARKER-7f3a-remote-words';
const GENERIC = 'Please try connecting again from the chat.';

/** The refusal the rule itself throws for this address. */
function refusalOf(address: string): OutsideAddressRefused {
  try {
    checkOutsideAddressShape(address, {
      internalHosts: [],
      runFromSource: false,
    });
  } catch (e) {
    if (e instanceof OutsideAddressRefused) return e;
  }
  throw new Error('the rule passed an address this spec needs refused');
}

function page(handleCallback: jest.Mock) {
  const controller = new McpOauthController({ handleCallback } as never);
  const status = jest.fn();
  const send = jest.fn();
  const res = { status, send, setHeader: jest.fn() } as unknown as Response;
  return {
    open: async (code = 'code-1', state = 'state-1') => {
      await controller.callback('srv-1', code, state, res);
      return String((send.mock.calls[0] as unknown[])[0]);
    },
    status,
  };
}

describe('McpOauthController.callback — what the public page says (RANCH-79)', () => {
  it('does not repeat what a remote server answered', async () => {
    const p = page(
      jest
        .fn()
        .mockRejectedValue(
          new BadGatewayException(`Token exchange failed (500): ${MARKER}`),
        ),
    );

    const html = await p.open();

    expect(html).not.toContain(MARKER);
    expect(html).not.toContain('Token exchange failed');
    expect(html).toContain('Connection failed');
    expect(html).toContain(GENERIC);
    expect(p.status).toHaveBeenCalledWith(400);
  });

  it('does not repeat a 400 that some other part of the API worded', async () => {
    const p = page(
      jest
        .fn()
        .mockRejectedValue(
          new BadRequestException(`The public API URL is ${MARKER}`),
        ),
    );

    const html = await p.open();

    expect(html).not.toContain(MARKER);
    expect(html).toContain(GENERIC);
  });

  it('does not name a host the address rule refused', async () => {
    const refused = refusalOf('https://tools.internal/token');
    const p = page(
      jest
        .fn()
        .mockRejectedValue(
          outsideAddressRefusal(refused, 'Token exchange is not possible. '),
        ),
    );

    const html = await p.open();

    expect(html).not.toContain('tools.internal');
    expect(html).not.toContain('Internal hosts');
    expect(html).toContain(GENERIC);
  });

  it('does not repeat an error nobody worded', async () => {
    const p = page(jest.fn().mockRejectedValue(new Error(`boom ${MARKER}`)));

    const html = await p.open();

    expect(html).not.toContain(MARKER);
    expect(html).toContain(GENERIC);
  });

  it('still says why a sign-in this API refused was refused', async () => {
    const expired = page(
      jest
        .fn()
        .mockRejectedValue(
          new McpOauthCallbackRefused('OAuth handshake expired — start again'),
        ),
    );
    expect(await expired.open()).toContain(
      'OAuth handshake expired — start again',
    );

    const forbidden = page(
      jest
        .fn()
        .mockRejectedValue(
          new McpOauthCallbackForbidden('Only the Owner connects this agent.'),
        ),
    );
    expect(await forbidden.open()).toContain(
      'Only the Owner connects this agent.',
    );
    expect(forbidden.status).toHaveBeenCalledWith(400);
  });

  it('keeps the kinds of the two worded rejections', () => {
    expect(new McpOauthCallbackRefused('x')).toBeInstanceOf(
      BadRequestException,
    );
    expect(new McpOauthCallbackForbidden('x')).toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('says a code or a state is missing, and asks the service nothing', async () => {
    const handleCallback = jest.fn();
    const p = page(handleCallback);

    const html = await p.open('', 'state-1');

    expect(html).toContain('Missing code or state');
    expect(handleCallback).not.toHaveBeenCalled();
  });

  it('shows the connected page and passes the return address on', async () => {
    const p = page(
      jest.fn().mockResolvedValue({
        agentId: 'agent-1',
        serverName: 'Docs Helper',
        subject: 'user-1',
        redirectBack: 'https://console.example.com/agents/agent-1',
      }),
    );

    const html = await p.open();

    expect(html).toContain('Connected to Docs Helper');
    expect(html).toContain('https://console.example.com/agents/agent-1');
    expect(p.status).not.toHaveBeenCalled();
  });
});
