import { Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import { CONFIRM_SENTENCE, confirmed, ok, requirePerson } from '#/mcp/tooling';
import {
  IBrowserGateway,
  BrowserSessionStatusTypes,
  viewOfConnection,
} from './domain';

const accountKeyParam = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_:-]+$/, {
    message:
      'accountKey may only contain alphanumerics, underscore, colon, dash',
  })
  .describe(
    'Account label scoped to the person this call is made for, e.g. "instagram:miybot", "paypal:main".',
  );

const statusEnum = z.nativeEnum(BrowserSessionStatusTypes);

/**
 * The pool has one display (RANCH-79, A10): a tool that puts a browser on
 * it, or hands out a link to it, may be told to wait. Said to the model in
 * advance, so that the refusal is passed on and not retried in a loop.
 */
const ONE_SESSION_AT_A_TIME =
  ' The pool shows one browser session at a time: while another person is using it, this call is refused and says until when. Tell the person that time, and do not call again before it. An open of a session that already exists answers with the session and no vncUrl instead: there is no link to give until then.';

/**
 * MCP tools the runtime calls before/after `browser_play` to mediate access
 * to the shared browser pool. The agent never sees the pool's control
 * address: a tool result is a model's context and a transcript, and that
 * address carries the pool's shared token. The runtime gets it over its own
 * door (`browser.internal.controller.ts`); an open and a reset here answer
 * with `viewOfConnection` (RANCH-79). The VNC URL is the one piece the
 * agent CAN surface to the end user (e.g. forward it via Telegram so they
 * can finish a 2FA login).
 *
 * Audience `person` (CLEAN-232). The sessions belong to a console account,
 * and that account is the party the call is made for (`requirePerson`): the
 * person's own console token, or the acting token the hub minted for their
 * message. These tools used to take a `userId` argument the model filled in,
 * which let any agent runtime open, reset or list the sessions of any user
 * it could name. There is no argument now, and no call without a person.
 */
@ToolAudience('person')
@Injectable()
export class BrowserTool {
  private readonly logger = new Logger(BrowserTool.name);

  constructor(private readonly gateway: IBrowserGateway) {}

  @Tool({
    name: 'browser_session_open',
    topic: ToolTopics.Browser,
    effect: 'write',
    title: 'Open a browser session',
    template: 'Open a browser session for «account» at «login url»',
    description:
      'Open or reuse a browser session for the given accountKey. Returns the session metadata and a VNC URL the user can open to finish a login manually. Pass loginUrl so the VNC view renders the right page immediately instead of about:blank.' +
      ONE_SESSION_AT_A_TIME,
    parameters: z.object({
      accountKey: accountKeyParam,
      loginUrl: z
        .string()
        .url()
        .optional()
        .describe(
          "Page the pool's Chrome should land on before the user opens vncUrl (e.g. https://www.instagram.com/accounts/login/). Defaults to about:blank.",
        ),
    }),
  })
  async open(
    { accountKey, loginUrl }: { accountKey: string; loginUrl?: string },
    _context: unknown,
    httpRequest: Request,
  ) {
    const { userId } = requirePerson(httpRequest);
    return ok(
      viewOfConnection(
        await this.gateway.openSession(userId, accountKey, loginUrl),
      ),
    );
  }

  @Tool({
    name: 'browser_session_close',
    topic: ToolTopics.Browser,
    effect: 'write',
    title: 'Close a browser session',
    template: 'Close the browser session «session»',
    destructive: true,
    description:
      'Close (release) a browser session. Profile data stays on disk. ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      sessionId: z.string(),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async close(
    args: { sessionId: string; confirm?: boolean },
    _context: unknown,
    httpRequest: Request,
  ) {
    const { userId } = requirePerson(httpRequest);
    const { sessionId } = args;
    const refusal = confirmed(args, `close the browser session ${sessionId}`);
    if (refusal) return refusal;
    await this.gateway.closeSession(userId, sessionId);
    return ok({ ok: true, sessionId });
  }

  @Tool({
    name: 'browser_session_delete',
    topic: ToolTopics.Browser,
    effect: 'write',
    title: 'Delete a browser session',
    template: 'Delete the browser session «session»',
    destructive: true,
    description:
      'Disconnect the account: the session is removed from the list, as ' +
      'the console’s Disconnect does, and a session opened later for the ' +
      'same account starts with an empty profile: the saved login is not ' +
      'found again. The old profile’s files are not erased from the ' +
      'browser pool’s storage by this, they are only never opened again; ' +
      'to end a login on the site’s side the person signs out there. ' +
      'browser_session_close only releases a session and keeps it, with ' +
      'its login, in the list. ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      sessionId: z.string(),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async remove(
    args: { sessionId: string; confirm?: boolean },
    _context: unknown,
    httpRequest: Request,
  ) {
    const { userId } = requirePerson(httpRequest);
    const { sessionId } = args;
    const refusal = confirmed(args, `delete the browser session ${sessionId}`);
    if (refusal) return refusal;
    await this.gateway.deleteSession(userId, sessionId);
    return ok({
      ok: true,
      sessionId,
      deleted: true,
      profile:
        'Not opened again: a new session for this account starts empty. Its files are not erased from the browser pool’s storage.',
    });
  }

  @Tool({
    name: 'browser_session_reset',
    topic: ToolTopics.Browser,
    effect: 'write',
    title: 'Reset a stuck browser session',
    template: 'Reset the browser session «session»',
    destructive: true,
    description:
      'Hard-reset a stuck session (e.g. after browser_play timed out): the browser is started again on the same profile. Returns the session metadata and a VNC URL. ' +
      CONFIRM_SENTENCE +
      ONE_SESSION_AT_A_TIME,
    parameters: z.object({
      sessionId: z.string(),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async reset(
    args: { sessionId: string; confirm?: boolean },
    _context: unknown,
    httpRequest: Request,
  ) {
    const { userId } = requirePerson(httpRequest);
    const { sessionId } = args;
    const refusal = confirmed(args, `reset the browser session ${sessionId}`);
    if (refusal) return refusal;
    return ok(
      viewOfConnection(await this.gateway.resetSession(userId, sessionId)),
    );
  }

  @Tool({
    name: 'browser_session_login_url',
    topic: ToolTopics.Browser,
    effect: 'write',
    title: 'Get a login link for a session',
    template: 'Give me a link to log in to the browser session «session»',
    description:
      'Mint a short-lived VNC URL the user can open in a browser to log in manually (e.g. for 2FA / CAPTCHA). Call this when openSession or browser_play indicates the profile is not authenticated, then forward the URL to the user via Telegram or chat. The link opens for 15 minutes, and the view closes when it runs out.' +
      ONE_SESSION_AT_A_TIME,
    parameters: z.object({
      sessionId: z.string(),
    }),
  })
  async loginUrl(
    { sessionId }: { sessionId: string },
    _context: unknown,
    httpRequest: Request,
  ) {
    const { userId } = requirePerson(httpRequest);
    const vncUrl = await this.gateway.mintVncUrl(userId, sessionId);
    return ok({ vncUrl });
  }

  @Tool({
    name: 'browser_session_set_status',
    topic: ToolTopics.Browser,
    effect: 'write',
    title: "Set a session's status",
    template: 'Mark the browser session «session» as «status»',
    description:
      'Flip a session status flag — call after browser_play completes (idle / needs_login / stuck) so the admin UI reflects reality.',
    parameters: z.object({
      sessionId: z.string(),
      status: statusEnum,
    }),
  })
  async setStatus(
    {
      sessionId,
      status,
    }: { sessionId: string; status: BrowserSessionStatusTypes },
    _context: unknown,
    httpRequest: Request,
  ) {
    const { userId } = requirePerson(httpRequest);
    return ok(await this.gateway.setStatus(userId, sessionId, status));
  }

  @Tool({
    name: 'browser_session_list',
    topic: ToolTopics.Browser,
    effect: 'read',
    title: 'List browser sessions',
    template: 'List my browser sessions',
    description:
      'List the browser sessions of the person this call is made for.',
    parameters: z.object({
      status: statusEnum.optional(),
    }),
  })
  async list(
    { status }: { status?: BrowserSessionStatusTypes },
    _context: unknown,
    httpRequest: Request,
  ) {
    const { userId } = requirePerson(httpRequest);
    return ok(await this.gateway.findAll({ userId, status }));
  }
}
