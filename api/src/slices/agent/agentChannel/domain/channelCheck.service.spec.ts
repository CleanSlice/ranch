import { Logger } from '@nestjs/common';
import type { StartReportService } from '#/setup/startChecks/startReport.service';
import {
  CHANNEL_CHECK_CAPS,
  CHANNEL_CHECK_TELEGRAM_API_ENV,
  ChannelCheckService,
  ChannelRefusal,
  telegramApiFor,
} from './channelCheck.service';

/**
 * What matters most here is what does NOT happen (RANCH-126): nobody is
 * called for text that is not a token or over a cap, nothing is answered as
 * accepted that Telegram did not accept, and the token, which travels in the
 * address, is in no message, no log line and no error that leaves.
 */
const TOKEN = `123456789:${'A'.repeat(35)}`;
const OTHER_TOKEN = `987654321:${'B'.repeat(35)}`;
const API = 'https://api.telegram.org';

const answer = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const me = (username = 'docs_helper_bot') =>
  answer(200, { ok: true, result: { id: 123456789, is_bot: true, username } });
const noWebhook = () =>
  answer(200, { ok: true, result: { url: '', pending_update_count: 0 } });
const unauthorized = (description = 'Unauthorized') =>
  answer(401, { ok: false, error_code: 401, description });

const subject = (account = 'user-1', agentId = 'agent-a') => ({
  accountKey: account,
  agentId,
});

function harness() {
  const report = { add: jest.fn() };
  const service = new ChannelCheckService(
    report as unknown as StartReportService,
  );
  return { service, report };
}

/** The refusal a call ends in, or a failure of the test. */
async function refusalOf(run: Promise<unknown>): Promise<ChannelRefusal> {
  try {
    await run;
  } catch (e) {
    expect(e).toBeInstanceOf(ChannelRefusal);
    return e as ChannelRefusal;
  }
  throw new Error('the call was not refused');
}

let fetchSpy: jest.SpyInstance;
let warn: jest.SpyInstance;
let now: number;

/** Every answer of Telegram in turn: getMe, then getWebhookInfo. */
const telegramSays = (...answers: (() => Response)[]) => {
  for (const next of answers) {
    fetchSpy.mockImplementationOnce(() => Promise.resolve(next()));
  }
};

beforeEach(() => {
  delete process.env[CHANNEL_CHECK_TELEGRAM_API_ENV];
  delete process.env.RANCH_VERSION;
  now = Date.parse('2026-12-29T10:00:00.000Z');
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  fetchSpy = jest
    .spyOn(global, 'fetch')
    // The service calls fetch with the address as text.
    .mockImplementation((input) =>
      Promise.resolve(
        (input as string).endsWith('/getWebhookInfo') ? noWebhook() : me(),
      ),
    );
});

afterEach(() => {
  delete process.env[CHANNEL_CHECK_TELEGRAM_API_ENV];
  jest.restoreAllMocks();
});

describe('a token about to be saved', () => {
  it('is asked of Telegram at the address fixed in code, and the bot’s username comes back', async () => {
    const { service } = harness();

    await expect(service.checkToSave(TOKEN, subject())).resolves.toEqual({
      username: 'docs_helper_bot',
    });

    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
      `${API}/bot${TOKEN}/getMe`,
      `${API}/bot${TOKEN}/getWebhookInfo`,
    ]);
    for (const [, init] of fetchSpy.mock.calls as [unknown, RequestInit][]) {
      expect(init.redirect).toBe('error');
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it.each([
    ['half a token', `123456789:${'A'.repeat(20)}`],
    ['words', 'not a token at all'],
    ['a path in place of a token', `123456789:${'A'.repeat(30)}/../../x`],
    ['nothing', ''],
  ])(
    'text that is not shaped like a token is refused and nobody is called: %s',
    async (_what, text) => {
      const { service } = harness();
      const refusal = await refusalOf(service.checkToSave(text, subject()));

      expect(refusal.code).toBe('CHANNEL_TOKEN_SHAPE');
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it('a token Telegram does not accept is refused, in Telegram’s words, and the webhook is not asked about', async () => {
    const { service } = harness();
    telegramSays(() => unauthorized());

    const refusal = await refusalOf(service.checkToSave(TOKEN, subject()));

    expect(refusal.code).toBe('CHANNEL_TOKEN_REFUSED');
    expect(refusal.message).toContain('"Unauthorized"');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('a token Telegram answers “not found” for is refused too', async () => {
    const { service } = harness();
    telegramSays(() =>
      answer(404, { ok: false, error_code: 404, description: 'Not Found' }),
    );

    expect((await refusalOf(service.checkToSave(TOKEN, subject()))).code).toBe(
      'CHANNEL_TOKEN_REFUSED',
    );
  });

  it('a refusal that names no error_code is read by its HTTP status', async () => {
    const { service } = harness();
    telegramSays(() => answer(401, { ok: false }));

    expect((await refusalOf(service.checkToSave(TOKEN, subject()))).code).toBe(
      'CHANNEL_TOKEN_REFUSED',
    );
  });

  it('a token refused at the webhook question, after getMe passed, is refused too', async () => {
    const { service } = harness();
    telegramSays(me, () => unauthorized());

    expect((await refusalOf(service.checkToSave(TOKEN, subject()))).code).toBe(
      'CHANNEL_TOKEN_REFUSED',
    );
  });

  it('a refusal that echoes the token is answered without it', async () => {
    const { service } = harness();
    telegramSays(() => unauthorized(`Unauthorized: bot${TOKEN} is revoked`));

    const refusal = await refusalOf(service.checkToSave(TOKEN, subject()));

    expect(refusal.message).toContain('is revoked');
    expect(refusal.message).not.toContain(TOKEN);
    expect(refusal.message).not.toContain('A'.repeat(30));
  });

  it('a bot with a webhook set is in use elsewhere, and the other service’s address is not repeated', async () => {
    const { service } = harness();
    telegramSays(me, () =>
      answer(200, {
        ok: true,
        result: { url: 'https://hooks.example.com/t/other-secret' },
      }),
    );

    const refusal = await refusalOf(service.checkToSave(TOKEN, subject()));

    expect(refusal.code).toBe('CHANNEL_BOT_IN_USE');
    expect(refusal.message).not.toContain('hooks.example.com');
    expect(refusal.message).not.toContain('other-secret');
  });

  describe('Telegram cannot be asked', () => {
    /** An error as fetch throws it: the called address in its text and fields. */
    const fetchError = (name = 'TypeError') => {
      const address = `${API}/bot${TOKEN}/getMe`;
      const error = new TypeError(`fetch failed: ${address}`) as TypeError & {
        cause?: unknown;
        url?: string;
      };
      error.name = name;
      error.cause = new Error(`connect ECONNREFUSED ${address}`);
      error.url = address;
      return error;
    };

    const everythingSaid = (refusal: ChannelRefusal) =>
      [
        refusal.message,
        String(refusal.stack),
        JSON.stringify(refusal),
        JSON.stringify(
          Object.getOwnPropertyNames(refusal).map(
            (name) => (refusal as unknown as Record<string, unknown>)[name],
          ),
        ),
        ...warn.mock.calls.map((call) => call.map(String).join(' ')),
      ].join('\n');

    it.each([
      ['the network failed', () => Promise.reject(fetchError()), 'network'],
      [
        'it did not answer in time',
        () => Promise.reject(fetchError('TimeoutError')),
        'timeout',
      ],
      [
        'the answer is a page, not Telegram’s',
        () => Promise.resolve(answer(200, '<html>Sign in</html>')),
        'answer',
      ],
      [
        'the answer is JSON, and not Telegram’s',
        () => Promise.resolve(answer(200, { status: 'up' })),
        'answer',
      ],
      [
        'Telegram accepted and named no bot',
        () => Promise.resolve(answer(200, { ok: true, result: true })),
        'answer',
      ],
      [
        'Telegram failed on its own',
        () =>
          Promise.resolve(
            answer(502, { ok: false, error_code: 502, description: 'Bad' }),
          ),
        'status',
      ],
      [
        'Telegram said too many requests',
        () =>
          Promise.resolve(
            answer(429, { ok: false, error_code: 429, description: 'Slow' }),
          ),
        'status',
      ],
    ])(
      '%s: the save is refused as unreachable, with one word of reason in the log',
      async (_what, respond, word) => {
        const { service } = harness();
        fetchSpy.mockImplementationOnce(respond);

        const refusal = await refusalOf(service.checkToSave(TOKEN, subject()));

        expect(refusal.code).toBe('CHANNEL_CHECK_UNREACHABLE');
        expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
          `Telegram could not be asked (getMe): ${word}`,
        ]);
        // The caught error went nowhere: not as a cause, not as text.
        expect((refusal as { cause?: unknown }).cause).toBeUndefined();
        expect(everythingSaid(refusal)).not.toContain(TOKEN);
        expect(everythingSaid(refusal)).not.toContain('ECONNREFUSED');
      },
    );

    it('a webhook that cannot be asked about is unreachable too: nothing is taken as free', async () => {
      const { service } = harness();
      telegramSays(me);
      fetchSpy.mockImplementationOnce(() => Promise.reject(fetchError()));

      const refusal = await refusalOf(service.checkToSave(TOKEN, subject()));

      expect(refusal.code).toBe('CHANNEL_CHECK_UNREACHABLE');
      expect(everythingSaid(refusal)).not.toContain(TOKEN);
    });
  });
});

describe('the caps on checking a token to save it', () => {
  const save = (service: ChannelCheckService, account: string, agent: string) =>
    service.checkToSave(TOKEN, subject(account, agent));

  it('the sixth check of one account in a minute is refused with the wait, and nobody is called for it', async () => {
    const { service } = harness();
    for (let i = 0; i < 5; i += 1) await save(service, 'user-1', `agent-${i}`);
    fetchSpy.mockClear();
    now += 20_000;

    const refusal = await refusalOf(save(service, 'user-1', 'agent-9'));

    expect(refusal.code).toBe('RATE_LIMITED');
    expect(refusal.retryAfterSec).toBe(40);
    expect(refusal.message).not.toContain(TOKEN);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Somebody else, on another agent, is not held by it.
    await expect(save(service, 'user-2', 'agent-10')).resolves.toBeTruthy();
    // And the minute over, the account checks again.
    now += 40_000;
    await expect(save(service, 'user-1', 'agent-9')).resolves.toBeTruthy();
  });

  it('five a minute per agent, whoever asks', async () => {
    const { service } = harness();
    for (let i = 0; i < 5; i += 1) await save(service, `user-${i}`, 'agent-a');

    const refusal = await refusalOf(save(service, 'user-9', 'agent-a'));

    expect(refusal.code).toBe('RATE_LIMITED');
    await expect(save(service, 'user-9', 'agent-b')).resolves.toBeTruthy();
  });

  it('twenty an hour per account, and the wait is the hour’s, not the minute’s', async () => {
    const { service } = harness();
    for (let i = 0; i < 20; i += 1) {
      await save(service, 'user-1', `agent-${i}`);
      // Four a minute stays under the minute's line.
      if (i % 4 === 3) now += 61_000;
    }

    const refusal = await refusalOf(save(service, 'user-1', 'agent-x'));

    expect(refusal.code).toBe('RATE_LIMITED');
    expect(refusal.retryAfterSec).toBeGreaterThan(60);
    expect(refusal.retryAfterSec).toBeLessThanOrEqual(3600);
  });

  it('sixty a minute for the installation', async () => {
    const { service } = harness();
    for (let i = 0; i < 60; i += 1) {
      await save(service, `user-${i}`, `agent-${i}`);
    }

    expect((await refusalOf(save(service, 'user-x', 'agent-x'))).code).toBe(
      'RATE_LIMITED',
    );
  });

  it('a call that went out counts, whatever came back; a refusal for shape does not', async () => {
    const { service } = harness();
    for (let i = 0; i < 10; i += 1) {
      await refusalOf(service.checkToSave('not a token', subject()));
    }
    for (let i = 0; i < 5; i += 1) {
      telegramSays(() => unauthorized());
      const refusal = await refusalOf(service.checkToSave(TOKEN, subject()));
      expect(refusal.code).toBe('CHANNEL_TOKEN_REFUSED');
    }

    expect((await refusalOf(service.checkToSave(TOKEN, subject()))).code).toBe(
      'RATE_LIMITED',
    );
  });

  it('keeps the numbers the plan gives', () => {
    const lines = (purpose: 'save' | 'state') =>
      CHANNEL_CHECK_CAPS[purpose].map(
        (cap) => `${cap.max} per ${cap.per} in ${cap.windowMs / 60_000} min`,
      );
    expect(lines('save')).toEqual([
      '5 per account in 1 min',
      '20 per account in 60 min',
      '5 per agent in 1 min',
      '60 per installation in 1 min',
    ]);
    expect(lines('state')).toEqual([
      '30 per account in 1 min',
      '6 per agent in 1 min',
      '120 per installation in 1 min',
    ]);
  });
});

describe('a stored token, for the state read', () => {
  it('asks getMe once and answers the username Telegram gives now', async () => {
    const { service } = harness();
    telegramSays(() => me('bakery_bot'));

    await expect(service.look(TOKEN, subject())).resolves.toEqual({
      answer: 'accepted',
      username: 'bakery_bot',
    });
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
      `${API}/bot${TOKEN}/getMe`,
    ]);
  });

  it('says refused when Telegram refuses it', async () => {
    const { service } = harness();
    telegramSays(() => unauthorized());

    await expect(service.look(TOKEN, subject())).resolves.toEqual({
      answer: 'refused',
    });
  });

  it('says unchecked when Telegram cannot be asked, and does not throw', async () => {
    const { service } = harness();
    fetchSpy.mockImplementationOnce(() =>
      Promise.reject(new TypeError(`fetch failed: ${API}/bot${TOKEN}/getMe`)),
    );

    await expect(service.look(TOKEN, subject())).resolves.toEqual({
      answer: 'unchecked',
    });
    expect(warn.mock.calls.flat().join(' ')).not.toContain(TOKEN);
  });

  it('a stored token that is not shaped like one is refused without a call', async () => {
    const { service } = harness();

    await expect(service.look('old/../token', subject())).resolves.toEqual({
      answer: 'refused',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('over the cap it reads unchecked, and nobody is called', async () => {
    const { service } = harness();
    for (let i = 0; i < 6; i += 1) {
      await service.look(TOKEN, subject(`user-${i}`, 'agent-a'));
    }
    fetchSpy.mockClear();

    await expect(
      service.look(TOKEN, subject('user-9', 'agent-a')),
    ).resolves.toEqual({ answer: 'unchecked' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('is counted apart from saving: a screen that reads the state does not use up the tries of a save', async () => {
    const { service } = harness();
    for (let i = 0; i < 6; i += 1) await service.look(TOKEN, subject());

    await expect(
      service.checkToSave(OTHER_TOKEN, subject()),
    ).resolves.toBeTruthy();
  });
});

describe('the stand-in for Telegram', () => {
  const RELEASED = { RANCH_VERSION: '0.3.217' };
  const asked = (value: string, more: Record<string, string> = {}) => ({
    [CHANNEL_CHECK_TELEGRAM_API_ENV]: value,
    ...more,
  });

  it('with nothing set, the check goes to Telegram', () => {
    expect(telegramApiFor({})).toEqual({ origin: API, standIn: 'unset' });
    expect(telegramApiFor(asked('   '))).toEqual({
      origin: API,
      standIn: 'unset',
    });
  });

  it.each([
    ['http://localhost:8099', 'http://localhost:8099'],
    ['http://127.0.0.1:8099', 'http://127.0.0.1:8099'],
    ['http://127.8.9.10:8099/', 'http://127.8.9.10:8099'],
    ['http://[::1]:8099', 'http://[::1]:8099'],
    // Only the origin is taken: a path could not move the call elsewhere.
    ['http://localhost:8099/some/path?x=1', 'http://localhost:8099'],
  ])('a run from source honours a loopback host: %s', (value, origin) => {
    expect(telegramApiFor(asked(value))).toEqual({
      origin,
      standIn: 'in_force',
    });
  });

  it.each([
    ['https://example.com'],
    ['http://10.0.0.5:8099'],
    ['http://192.168.1.2'],
    ['http://localhost.example.com'],
    ['http://127.0.0.1.example.com'],
    ['http://[::2]:8099'],
    ['ftp://localhost'],
    ['localhost:8099'],
    ['not an address'],
  ])('a run from source does not honour anything else: %s', (value) => {
    expect(telegramApiFor(asked(value))).toEqual({
      origin: API,
      standIn: 'not_honoured',
    });
  });

  it.each([['http://localhost:8099'], ['http://127.0.0.1:8099']])(
    'a released build honours nothing: %s',
    (value) => {
      expect(telegramApiFor(asked(value, RELEASED))).toEqual({
        origin: API,
        standIn: 'not_honoured',
      });
      // Any baked version counts, `dev` included.
      expect(
        telegramApiFor(asked(value, { RANCH_VERSION: 'dev' })).standIn,
      ).toBe('not_honoured');
    },
  );

  it('in force, the token is checked there and nowhere else', async () => {
    process.env[CHANNEL_CHECK_TELEGRAM_API_ENV] = 'http://127.0.0.1:8099';
    const { service } = harness();

    await service.checkToSave(TOKEN, subject());

    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
      `http://127.0.0.1:8099/bot${TOKEN}/getMe`,
      `http://127.0.0.1:8099/bot${TOKEN}/getWebhookInfo`,
    ]);
  });

  it('set to a host that is not this machine, the token still goes to Telegram', async () => {
    process.env[CHANNEL_CHECK_TELEGRAM_API_ENV] = 'https://example.com';
    const { service } = harness();

    await service.checkToSave(TOKEN, subject());

    for (const [address] of fetchSpy.mock.calls) {
      expect(String(address).startsWith(`${API}/bot`)).toBe(true);
    }
  });

  describe('in the start report, by name and never by value', () => {
    it('says when it is in force', () => {
      const { service, report } = harness();
      service.reportStandIn(asked('http://localhost:8099'));

      expect(report.add.mock.calls).toEqual([
        ['channel_check_stand_in_in_force', 'CHANNEL_CHECK_TELEGRAM_API'],
      ]);
    });

    it.each([
      ['a released build', asked('http://localhost:8099', RELEASED)],
      ['a host that is not this machine', asked('https://example.com')],
    ])('says when it is set and not honoured: %s', (_what, env) => {
      const { service, report } = harness();
      service.reportStandIn(env);

      expect(report.add.mock.calls).toEqual([
        ['channel_check_stand_in_not_honoured', 'CHANNEL_CHECK_TELEGRAM_API'],
      ]);
      expect(JSON.stringify(report.add.mock.calls)).not.toContain('example');
      expect(JSON.stringify(report.add.mock.calls)).not.toContain('8099');
    });

    it('says nothing when the variable is not set', () => {
      const { service, report } = harness();
      service.reportStandIn({});

      expect(report.add).not.toHaveBeenCalled();
    });
  });
});
