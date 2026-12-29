import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { isReleasedBuild } from '#/setup/releasedBuild';
import { REMOTE_ANSWER_CHARS, quotedRemoteText } from '#/setup/remoteText';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { scrubSecrets } from '#/setup/writeOnly';
import { isChannelTokenShape } from './channelTokenShape';

/** Why a save was refused. A tool answers the same code in its result. */
export const CHANNEL_REFUSAL_CODES = [
  'CHANNEL_TOKEN_SHAPE',
  'CHANNEL_TOKEN_REFUSED',
  'CHANNEL_BOT_IN_USE',
  'CHANNEL_CHECK_UNREACHABLE',
  'RATE_LIMITED',
] as const;

export type ChannelRefusalCodeTypes = (typeof CHANNEL_REFUSAL_CODES)[number];

/**
 * A save that was refused before anything was stored. Each is an answer the
 * feature expects, not a failure of the API. The message never holds the
 * token, and nothing of a caught error travels with it.
 */
export class ChannelRefusal extends Error {
  constructor(
    readonly code: ChannelRefusalCodeTypes,
    message: string,
    /** Whole seconds until a full cap opens again: with `RATE_LIMITED` only. */
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'ChannelRefusal';
  }
}

// ── The address ──────────────────────────────────────────────

/** Fixed in code: no setting, request or stored value names the host. */
const TELEGRAM_API = 'https://api.telegram.org';

/** The variable that puts a stand-in in Telegram's place, for local checks. */
export const CHANNEL_CHECK_TELEGRAM_API_ENV = 'CHANNEL_CHECK_TELEGRAM_API';

/**
 * Long for an answer that normally takes well under a second, short enough
 * that a person waiting on Connect is told something. One cut-off for the
 * whole check, both calls of a save included.
 */
const TIMEOUT_MS = 10_000;

type Env = Record<string, string | undefined>;

export interface ITelegramApi {
  /** Where the check goes: Telegram, unless the stand-in is in force. */
  origin: string;
  standIn: 'unset' | 'in_force' | 'not_honoured';
}

/**
 * Where a bot token is checked, as a function of the environment and
 * nothing else, so the start report says the same as the check does.
 *
 * The stand-in is honoured only in a run from source and only on a loopback
 * host (`localhost`, 127.0.0.0/8, `::1`): a run from source may be a real
 * installation, and loopback-only means the variable cannot send a pasted
 * token off the machine.
 */
export function telegramApiFor(env: Env = process.env): ITelegramApi {
  const asked = (env[CHANNEL_CHECK_TELEGRAM_API_ENV] ?? '').trim();
  if (!asked) return { origin: TELEGRAM_API, standIn: 'unset' };
  const origin = isReleasedBuild(env) ? null : loopbackOrigin(asked);
  return origin
    ? { origin, standIn: 'in_force' }
    : { origin: TELEGRAM_API, standIn: 'not_honoured' };
}

function loopbackOrigin(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // A parsed host is in one form: `127.1` and a decimal address read as
  // dotted quads here, and an IPv6 host keeps its brackets.
  const host = url.hostname;
  const loopback =
    host === 'localhost' ||
    host === '[::1]' ||
    /^127(\.\d{1,3}){3}$/.test(host);
  return loopback ? url.origin : null;
}

// ── The caps ─────────────────────────────────────────────────

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

interface ICap {
  per: 'account' | 'agent' | 'installation';
  max: number;
  windowMs: number;
}

/**
 * How often Ranch asks Telegram about a token (FR-013). Each call goes out
 * from the installation's address, which every agent's bot shares. Counted
 * here, in the service, so the assistant's tool is capped with the route.
 */
export const CHANNEL_CHECK_CAPS: Readonly<
  Record<'save' | 'state', readonly ICap[]>
> = {
  save: [
    // A mistyped paste is two or three tries.
    { per: 'account', max: 5, windowMs: MINUTE_MS },
    // The hour stops Ranch being used to test other people's tokens.
    { per: 'account', max: 20, windowMs: HOUR_MS },
    // Two operators and the assistant on one agent at once.
    { per: 'agent', max: 5, windowMs: MINUTE_MS },
    // Twelve people connecting in the same minute; one address does not hammer Telegram.
    { per: 'installation', max: 60, windowMs: MINUTE_MS },
  ],
  state: [
    // An operator walking through agents.
    { per: 'account', max: 30, windowMs: MINUTE_MS },
    // A screen reopened every ten seconds.
    { per: 'agent', max: 6, windowMs: MINUTE_MS },
    // Twenty such screens at once, and still one address towards Telegram.
    { per: 'installation', max: 120, windowMs: MINUTE_MS },
  ],
};

/** Above this many counters the expired ones are dropped before a new one. */
const SWEEP_ABOVE = 10_000;

/** Whose check it is: what the caps count by. */
export interface IChannelCheckSubject {
  /** The person the call is made for, or the calling agent acting for itself. */
  accountKey: string;
  agentId: string;
}

/** What Telegram says about a stored token now. */
export type IChannelLook =
  | { answer: 'accepted'; username: string }
  | { answer: 'refused' }
  /** Telegram could not be asked, or a cap was reached. */
  | { answer: 'unchecked' };

type ITelegramAnswer =
  | { kind: 'answered'; result: Record<string, unknown> }
  | { kind: 'refused'; description: string }
  | { kind: 'unreachable' };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Asks Telegram whether a bot token is one it accepts (RANCH-126).
 *
 * A token used to be saved as typed, and a wrong one showed as connected:
 * the runtime's start does not fail on it. So every path that saves a token
 * comes here first, in this order: the token's shape, the cap, `getMe`, and
 * `getWebhookInfo`, whose non-empty address means the bot is tied to
 * another service.
 *
 * Telegram carries the token in the address path, so the caught error of a
 * failed call is never rethrown, logged or passed on as a cause: a fetch
 * error can hold the address it called. One word of reason is logged.
 *
 * The check does not go through `setup/outsideAddress`: that is for an
 * address a person typed, and this host is fixed in code (`ADR.md`).
 */
@Injectable()
export class ChannelCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChannelCheckService.name);

  // shortcut: the counters live in this process, which is right while the
  // API is one process; move them to a shared store when it runs as more.
  private readonly counters = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(private readonly report: StartReportService) {}

  onApplicationBootstrap(): void {
    this.reportStandIn(process.env);
  }

  /** Names the stand-in variable in the start report, never its value. */
  reportStandIn(env: Env): void {
    const { standIn } = telegramApiFor(env);
    if (standIn === 'in_force') {
      this.report.add(
        'channel_check_stand_in_in_force',
        CHANNEL_CHECK_TELEGRAM_API_ENV,
      );
    } else if (standIn === 'not_honoured') {
      this.report.add(
        'channel_check_stand_in_not_honoured',
        CHANNEL_CHECK_TELEGRAM_API_ENV,
      );
    }
  }

  /**
   * A token about to be saved, for a new connection or in place of the
   * stored one. Answers the bot's username as Telegram gives it, or throws
   * a `ChannelRefusal`.
   */
  async checkToSave(
    token: string,
    subject: IChannelCheckSubject,
  ): Promise<{ username: string }> {
    if (!isChannelTokenShape(token)) {
      throw new ChannelRefusal(
        'CHANNEL_TOKEN_SHAPE',
        'This is not shaped like a Telegram bot token: digits, a colon, then at least 30 letters, digits, hyphens or underscores. Copy it whole from BotFather. Nothing was saved.',
      );
    }
    const retryAfterSec = this.overCap('save', subject);
    if (retryAfterSec !== null) {
      throw new ChannelRefusal(
        'RATE_LIMITED',
        'Too many bot tokens were checked just now. Nothing was saved; try again later.',
        retryAfterSec,
      );
    }

    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const me = await this.ask(token, 'getMe', signal);
    if (me.kind === 'refused') throw refused(me.description, token);
    const username = me.kind === 'answered' ? me.result.username : undefined;
    if (typeof username !== 'string' || !username) throw unreachable();

    const hook = await this.ask(token, 'getWebhookInfo', signal);
    if (hook.kind === 'refused') throw refused(hook.description, token);
    const url = hook.kind === 'answered' ? hook.result.url : undefined;
    if (typeof url !== 'string') throw unreachable();
    if (url !== '') {
      // The address is the other service's, and may carry its secret: it is
      // not repeated.
      throw new ChannelRefusal(
        'CHANNEL_BOT_IN_USE',
        'This bot is connected to another service: Telegram has a webhook set for it, and a bot answers in one place. Disconnect it there, or make a new bot with BotFather. Nothing was saved.',
      );
    }
    return { username };
  }

  /**
   * The stored token, for the state read: asked once, never thrown. A full
   * cap reads as unchecked, like a Telegram that could not be asked.
   */
  async look(
    token: string,
    subject: IChannelCheckSubject,
  ): Promise<IChannelLook> {
    // A stored token that is not shaped like one is refused without a call:
    // Telegram would refuse it, and it must not be put into an address.
    if (!isChannelTokenShape(token)) return { answer: 'refused' };
    if (this.overCap('state', subject) !== null) return { answer: 'unchecked' };

    const me = await this.ask(token, 'getMe', AbortSignal.timeout(TIMEOUT_MS));
    if (me.kind === 'refused') return { answer: 'refused' };
    const username = me.kind === 'answered' ? me.result.username : undefined;
    return typeof username === 'string' && username
      ? { answer: 'accepted', username }
      : { answer: 'unchecked' };
  }

  private async ask(
    token: string,
    method: 'getMe' | 'getWebhookInfo',
    signal: AbortSignal,
  ): Promise<ITelegramAnswer> {
    let status: number;
    let body: unknown;
    try {
      const res = await fetch(
        `${telegramApiFor().origin}/bot${token}/${method}`,
        { redirect: 'error', signal },
      );
      status = res.status;
      body = await res.json();
    } catch (e) {
      // The error is dropped here, whole: its text or its fields can hold
      // the address, and the address holds the token. Only its kind is read.
      const name = isRecord(e) ? e.name : undefined;
      return this.notAsked(
        method,
        name === 'SyntaxError'
          ? 'answer'
          : name === 'TimeoutError'
            ? 'timeout'
            : 'network',
      );
    }
    if (!isRecord(body) || typeof body.ok !== 'boolean') {
      return this.notAsked(method, 'answer');
    }
    if (body.ok) {
      return isRecord(body.result)
        ? { kind: 'answered', result: body.result }
        : this.notAsked(method, 'answer');
    }
    // 401 and 404 are how Telegram refuses a token. Anything else (too many
    // requests, a failure of its own) is Telegram not answering the question.
    const code = typeof body.error_code === 'number' ? body.error_code : status;
    if (code === 401 || code === 404) {
      return {
        kind: 'refused',
        description:
          typeof body.description === 'string' ? body.description : '',
      };
    }
    return this.notAsked(method, 'status');
  }

  private notAsked(
    method: string,
    reason: 'timeout' | 'network' | 'answer' | 'status',
  ): ITelegramAnswer {
    this.logger.warn(`Telegram could not be asked (${method}): ${reason}`);
    return { kind: 'unreachable' };
  }

  /**
   * Seconds to wait when a window is full, else null after counting this
   * call in every window. A call that is refused here does not go out, and
   * is not counted: waiting out the window is enough.
   */
  private overCap(
    purpose: 'save' | 'state',
    subject: IChannelCheckSubject,
  ): number | null {
    const now = Date.now();
    if (this.counters.size > SWEEP_ABOVE) {
      for (const [key, counter] of this.counters) {
        if (counter.resetAt <= now) this.counters.delete(key);
      }
    }
    const caps = CHANNEL_CHECK_CAPS[purpose];
    const keys = caps.map((cap) => {
      const whose =
        cap.per === 'account'
          ? subject.accountKey
          : cap.per === 'agent'
            ? subject.agentId
            : '';
      return `${purpose}:${cap.per}:${cap.windowMs}:${whose}`;
    });

    let waitMs = 0;
    caps.forEach((cap, i) => {
      const counter = this.counters.get(keys[i]);
      if (counter && counter.resetAt > now && counter.count >= cap.max) {
        // The longest wait: a retry after the shorter one would be refused.
        waitMs = Math.max(waitMs, counter.resetAt - now);
      }
    });
    if (waitMs > 0) return Math.max(1, Math.ceil(waitMs / 1000));

    caps.forEach((cap, i) => {
      const counter = this.counters.get(keys[i]);
      if (counter && counter.resetAt > now) counter.count += 1;
      else
        this.counters.set(keys[i], { count: 1, resetAt: now + cap.windowMs });
    });
    return null;
  }
}

function refused(description: string, token: string): ChannelRefusal {
  // Telegram's own words, last, quoted and short, with the token taken out
  // if it was echoed.
  const said = quotedRemoteText(
    scrubSecrets(description, [token]),
    REMOTE_ANSWER_CHARS,
  );
  return new ChannelRefusal(
    'CHANNEL_TOKEN_REFUSED',
    'Telegram does not accept this bot token. Copy it again from BotFather, or issue a new one there. Nothing was saved.' +
      (said ? ` Telegram said: ${said}` : ''),
  );
}

function unreachable(): ChannelRefusal {
  return new ChannelRefusal(
    'CHANNEL_CHECK_UNREACHABLE',
    'Telegram could not be asked about this bot token just now, so nothing was saved. Try again in a minute.',
  );
}
