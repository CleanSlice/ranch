import {
  IAgentIncidentData,
  IClosedNotificationPayload,
  IOpenedNotificationPayload,
} from './agentEvent.types';
import {
  escapeSlack,
  formatSpan,
  renderClosed,
  renderOpened,
  renderReply,
  renderRoot,
  renderTest,
  rootStateOf,
} from './notificationText';

const CONSOLE = 'https://admin.ranch.example';

const opened = (
  over: Partial<IOpenedNotificationPayload> = {},
): IOpenedNotificationPayload => ({
  kind: 'opened',
  agentId: 'agent-1',
  agentName: 'Support Bot',
  status: 'failed',
  reason: 'CrashLoopBackOff',
  occurredAt: '2026-10-06T21:14:03.000Z',
  witness: 'external',
  senderName: 'cluster-watcher',
  tool: 'kubernetes-event-exporter',
  ranchStatus: 'failed',
  ...over,
});

const bodyOf = (m: { blocks: unknown[] }): string =>
  (m.blocks[0] as { text: { text: string } }).text.text;

describe('renderOpened', () => {
  it('names the agent, the cause, the moment, the witness and what Ranch sees', () => {
    const message = renderOpened(opened(), CONSOLE);
    const body = bodyOf(message);

    expect(message.text).toBe('Agent failed: Support Bot');
    // A failure mentions the whole channel, once, ahead of the headline.
    expect(body.split('\n')[0]).toBe(
      '🔴 <!channel> *Agent failed: Support Bot*',
    );
    expect(body).toContain('*Cause:* CrashLoopBackOff');
    // Each reader sees their own time zone; the ISO string is the fallback.
    expect(body).toContain(
      '<!date^1791321243^{date_short_pretty} at {time}|2026-10-06T21:14:03.000Z>',
    );
    expect(body).toContain(
      '*Reported by:* cluster-watcher (via kubernetes-event-exporter)',
    );
    expect(body).toContain('*Ranch sees:* failed');
    expect(body).not.toContain('disagree');
    expect(body).toContain(
      `<${CONSOLE}/agents/agent-1?tab=events|Open in Ranch>`,
    );
  });

  it('says so when the outside sender and Ranch disagree', () => {
    const body = bodyOf(
      renderOpened(opened({ ranchStatus: 'running' }), CONSOLE),
    );

    expect(body).toContain('*Ranch sees:* running — the two disagree');
  });

  it("reads differently for Ranch's own watch: no tool, no second opinion", () => {
    const body = bodyOf(
      renderOpened(
        opened({ witness: 'ranch', senderName: 'Ranch', tool: null }),
        CONSOLE,
      ),
    );

    expect(body).toContain('*Reported by:* Ranch (its own watch)');
    expect(body).not.toContain('Ranch sees');
  });

  it('says unreachable when that is what happened', () => {
    const message = renderOpened(
      opened({ status: 'unreachable', witness: 'ranch' }),
      CONSOLE,
    );

    expect(message.text).toBe('Agent unreachable: Support Bot');
  });

  it('leaves out the cause when there is none, and the link when the console address is unknown', () => {
    const body = bodyOf(renderOpened(opened({ reason: null }), null));

    expect(body).not.toContain('Cause');
    expect(body).not.toContain('Open in Ranch');
  });

  it("shows a sender's text as sent and lets it do nothing else", () => {
    const body = bodyOf(
      renderOpened(
        opened({
          agentName: 'A <b> & C',
          reason: '<!channel> see <http://evil.example|the fix> & more',
          senderName: '<!here>',
          tool: '<@U123>',
        }),
        CONSOLE,
      ),
    );

    // Nothing a sender wrote survives as a Slack command or link: the one
    // channel mention in the message is the one Ranch put there itself…
    expect(body.split('<!channel>')).toHaveLength(2);
    expect(body.startsWith('🔴 <!channel> *Agent failed:')).toBe(true);
    expect(body).not.toContain('<!here>');
    expect(body).not.toContain('<@U123>');
    expect(body).not.toContain('<http://evil.example|');
    // …and every character of it is still there to read.
    expect(body).toContain(
      '&lt;!channel&gt; see &lt;http://evil.example|the fix&gt; &amp; more',
    );
    expect(body).toContain('A &lt;b&gt; &amp; C');
  });

  it('cuts a very long cause so the message still fits a Slack block', () => {
    const body = bodyOf(
      renderOpened(opened({ reason: 'x'.repeat(2000) }), CONSOLE),
    );

    expect(body.length).toBeLessThan(3000);
    expect(body).toContain('…');
  });
});

describe('an agent without some of its tools (CLEAN-245)', () => {
  const limited = (over: Partial<IOpenedNotificationPayload> = {}) =>
    opened({
      status: 'limited',
      reason: 'Documents not connected for 5 min',
      witness: 'ranch',
      senderName: 'Ranch',
      tool: null,
      ranchStatus: 'running',
      ...over,
    });

  it('says it in one sentence and pages nobody', () => {
    const message = renderOpened(limited(), CONSOLE);
    const body = bodyOf(message);

    expect(message.text).toBe(
      '«Support Bot» is running without some of its tools: Documents not connected for 5 min.',
    );
    expect(body.split('\n')[0]).toBe(
      '🟠 *«Support Bot» is running without some of its tools*: Documents not connected for 5 min.',
    );
    expect(body).not.toContain('<!channel>');
    expect(body).not.toContain('Agent limited');
    expect(body).toContain(
      `<${CONSOLE}/agents/agent-1?tab=events|Open in Ranch>`,
    );
  });

  it('carries the environment label like every other message', () => {
    const message = renderOpened(limited(), CONSOLE, 'staging');
    expect(message.text.startsWith('[staging] «Support Bot»')).toBe(true);
  });

  it('the thread says the same thing, not "Failed"', () => {
    const first = bodyOf(renderReply(limited()));
    expect(first).toContain('🟠 *Running without some of its tools*');
    expect(first).not.toContain('Failed');
  });
});

describe('a scheduled job that did not run (RANCH-105)', () => {
  const missed = opened({
    status: 'job_failed',
    reason:
      'Scheduled job "Daily topics" did not run: its channel telegram is not connected',
    witness: 'ranch',
    senderName: 'Ranch',
    tool: null,
    ranchStatus: null,
  });

  it('is said in one sentence and pages nobody', () => {
    const message = renderOpened(missed, CONSOLE);
    expect(message.text).toContain(
      'A scheduled job of «Support Bot» did not run: Scheduled job "Daily topics"',
    );
    expect(bodyOf(message)).not.toContain('<!channel>');
  });

  it('the thread says the same thing, not "Failed"', () => {
    const body = bodyOf(renderReply(missed));
    expect(body).toContain('🟠 *A scheduled job did not run*');
    expect(body).not.toContain('Failed');
  });
});

describe('renderClosed', () => {
  const closed = (
    over: Partial<IClosedNotificationPayload> = {},
  ): IClosedNotificationPayload => ({
    kind: 'closed',
    agentId: 'agent-1',
    agentName: 'Support Bot',
    resolution: 'recovered',
    openedAt: '2026-10-06T21:14:00.000Z',
    upAt: '2026-10-06T21:30:00.000Z',
    closedAt: '2026-10-06T21:40:00.000Z',
    firstSenderName: 'cluster-watcher',
    eventCount: 1,
    ...over,
  });

  it('says the agent is back, how long it was down and that it held', () => {
    const message = renderClosed(closed());
    const body = bodyOf(message);

    expect(message.text).toBe('Agent back: Support Bot');
    // Good news mentions nobody.
    expect(body).not.toContain('<!channel>');
    expect(body).toContain('Down for 16 min');
    expect(body).toContain('up and stable for 10 min');
  });

  it('does not claim a recovery Ranch never saw the need for', () => {
    const message = renderClosed(closed({ resolution: 'unconfirmed' }));
    const body = bodyOf(message);

    expect(message.text).toBe('No further reports: Support Bot');
    expect(body).toContain('cluster-watcher reported a failure at');
    expect(body).toContain('Ranch saw the agent running throughout');
    expect(body).not.toContain('Down for');
  });
});

describe('formatSpan', () => {
  it.each([
    [0, '0 s'],
    [45_000, '45 s'],
    [16 * 60_000, '16 min'],
    [2 * 3_600_000, '2 h'],
    [2 * 3_600_000 + 5 * 60_000, '2 h 5 min'],
    [3 * 86_400_000 + 4 * 3_600_000, '3 d 4 h'],
    [-5_000, '0 s'],
  ])('%d ms → %s', (ms, text) => {
    expect(formatSpan(ms)).toBe(text);
  });
});

describe('escapeSlack', () => {
  it('escapes the ampersand first, so an escape is not escaped twice', () => {
    expect(escapeSlack('<&>')).toBe('&lt;&amp;&gt;');
  });
});

// ── The bot transport (CLEAN-165) ────────────────────────────────────────

const T0 = new Date('2026-10-14T13:04:00.000Z');
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

const incident = (
  over: Partial<IAgentIncidentData> = {},
): IAgentIncidentData => ({
  id: 'inc-1',
  number: 12,
  agentId: 'agent-1',
  agentName: 'Test Chatbot',
  open: true,
  transport: 'bot',
  slackChannel: 'C0123456789',
  slackTs: '1.1',
  slackReaction: null,
  notificationSeq: 1,
  lastJoinedNotifiedAt: null,
  rootStale: false,
  status: 'failed',
  reason: 'OOMKilled',
  ranchWitnessed: true,
  witnesses: ['cluster-watcher'],
  eventCount: 1,
  openedAt: T0,
  lastFailureAt: T0,
  upSince: null,
  closedAt: null,
  resolution: null,
  ...over,
});

describe('renderRoot', () => {
  const headline = (i: IAgentIncidentData, mention = false) =>
    bodyOf(renderRoot(i, CONSOLE, { mention })).split('\n')[0];

  it('is one line: emoji, agent, number, state, cause — and the link below', () => {
    const message = renderRoot(incident(), CONSOLE, { mention: false });
    const [line, link] = bodyOf(message).split('\n');

    expect(message.text).toBe('Test Chatbot — incident #12');
    expect(line).toMatch(
      /^🔴 \*Test Chatbot — incident #12 · down since <!date\^\d+\^\{date_short_pretty\} at \{time\}\|2026-10-14T13:04:00\.000Z> · OOMKilled\*$/,
    );
    expect(link).toBe(`<${CONSOLE}/agents/agent-1?tab=events|Open in Ranch>`);
  });

  it('mentions the channel only when asked — the first post, never a rewrite', () => {
    expect(headline(incident(), true)).toContain('🔴 <!channel> *Test Chatbot');
    expect(headline(incident(), false)).not.toContain('<!channel>');
  });

  it('counts the reports from the second one on', () => {
    expect(headline(incident({ eventCount: 1 }))).not.toContain('reports');
    expect(headline(incident({ eventCount: 2 }))).toContain('· 2 reports*');
  });

  it('shows "up, watching" with 🟢 once Ranch has seen the agent come up', () => {
    const i = incident({ upSince: minutes(5) });

    expect(headline(i)).toMatch(
      /^🟢 \*Test Chatbot — incident #12 · up, watching since <!date\^/,
    );
    expect(rootStateOf(i).reaction).toBe('large_green_circle');
  });

  it('reads as down again when a failure follows the up-turn', () => {
    const i = incident({ upSince: minutes(5), lastFailureAt: minutes(6) });

    expect(headline(i)).toContain(
      '🔴 *Test Chatbot — incident #12 · down since',
    );
    expect(rootStateOf(i).reaction).toBe('red_circle');
  });

  it.each([
    [
      'recovered',
      { upSince: minutes(5), closedAt: minutes(15) },
      '✅',
      'white_check_mark',
      /· resolved <!date\^\d+\^[^>]+\|2026-10-14T13:19:00\.000Z> · downtime 5 min/,
    ],
    [
      'unconfirmed',
      { closedAt: minutes(10) },
      '🟢',
      'large_green_circle',
      /· quiet since <!date\^\d+\^[^>]+\|2026-10-14T13:04:00\.000Z>, unconfirmed/,
    ],
    [
      'stopped',
      { closedAt: minutes(3) },
      '⏹',
      'black_square_for_stop',
      /· stopped by owner <!date\^/,
    ],
    [
      'deleted',
      { closedAt: minutes(3) },
      '⏹',
      'black_square_for_stop',
      /· deleted <!date\^/,
    ],
  ] as const)(
    'closes as %s with its own emoji, reaction and clause',
    (resolution, over, emoji, reaction, clause) => {
      const i = incident({
        open: false,
        resolution,
        eventCount: 2,
        ...over,
      });
      const line = headline(i);

      expect(line.startsWith(`${emoji} *Test Chatbot — incident #12`)).toBe(
        true,
      );
      expect(line).toMatch(clause);
      // The cause belongs to the open state; a closed root ends with the count.
      expect(line).not.toContain('OOMKilled');
      expect(line).toContain('· 2 reports*');
      expect(rootStateOf(i).reaction).toBe(reaction);
    },
  );

  it('cuts a long cause to one line and shows it as sent, with Slack syntax disarmed', () => {
    const reason = `<!channel> ${'x'.repeat(200)}`;
    const line = headline(incident({ reason }));

    expect(line).not.toContain('<!channel>');
    expect(line).toContain('&lt;!channel&gt; ');
    expect(line).toContain('…');
    expect(line.length).toBeLessThan(250);
  });

  it('carries no link when the API does not know the console address', () => {
    const body = bodyOf(renderRoot(incident(), null, { mention: false }));

    expect(body.split('\n')).toHaveLength(1);
    expect(body).not.toContain('Open in Ranch');
  });
});

describe('renderReply', () => {
  const closedPayload = (
    over: Partial<IClosedNotificationPayload> = {},
  ): IClosedNotificationPayload => ({
    kind: 'closed',
    agentId: 'agent-1',
    agentName: 'Test Chatbot',
    resolution: 'recovered',
    openedAt: T0.toISOString(),
    upAt: minutes(5).toISOString(),
    closedAt: minutes(15).toISOString(),
    firstSenderName: 'cluster-watcher',
    eventCount: 2,
    ...over,
  });

  it('tells the opening failure with its cause, reporter and what Ranch saw', () => {
    const message = renderReply(
      opened({ agentName: 'Test Chatbot', ranchStatus: 'running' }),
    );
    const lines = bodyOf(message).split('\n');

    expect(message.text).toBe('Failed: Test Chatbot');
    expect(lines[0]).toMatch(/^🔴 \*Failed\* — <!date\^/);
    expect(lines[1]).toBe('*Cause:* CrashLoopBackOff');
    expect(lines[2]).toBe(
      '*Reported by:* cluster-watcher (via kubernetes-event-exporter)',
    );
    expect(lines[3]).toBe('*Ranch sees:* running — the two disagree');
  });

  it('tells a later report as "Failed again" with the running count', () => {
    const message = renderReply({
      ...opened({
        agentName: 'Test Chatbot',
        witness: 'ranch',
        senderName: 'Ranch',
        tool: null,
      }),
      kind: 'joined',
      eventCount: 3,
    });
    const lines = bodyOf(message).split('\n');

    expect(message.text).toBe('Failed again: Test Chatbot');
    expect(lines[0]).toMatch(/^🔴 \*Failed again\* — <!date\^/);
    expect(lines[2]).toBe(
      '*Reported by:* Ranch (its own watch) · 3 reports so far',
    );
  });

  it('tells the up-turn and what closes the incident', () => {
    const message = renderReply({
      kind: 'running',
      agentId: 'agent-1',
      agentName: 'Test Chatbot',
      at: minutes(5).toISOString(),
    });

    expect(message.text).toBe('Running again: Test Chatbot');
    expect(bodyOf(message)).toContain('🟢 *Running again* — <!date^');
    expect(bodyOf(message)).toContain('closes after 10 min');
  });

  it.each([
    ['recovered', 'Resolved: Test Chatbot', '✅ *Resolved*', 'Down for 5 min'],
    [
      'unconfirmed',
      'No further reports: Test Chatbot',
      '🟢 *No further reports*',
      'cluster-watcher reported a failure at',
    ],
    [
      'stopped',
      'Stopped: Test Chatbot',
      '⏹ *Stopped by owner*',
      'nobody was paged',
    ],
    ['deleted', 'Deleted: Test Chatbot', '⏹ *Deleted*', 'nobody was paged'],
  ] as const)('tells a %s close', (resolution, text, head, detail) => {
    const message = renderReply(closedPayload({ resolution }));

    expect(message.text).toBe(text);
    expect(bodyOf(message)).toContain(head);
    expect(bodyOf(message)).toContain(detail);
  });

  it('never mentions the channel, whatever the sender wrote', () => {
    const message = renderReply(
      opened({ reason: '<!channel> <!here> everyone look' }),
    );

    expect(bodyOf(message)).not.toMatch(/<!(channel|here)>/);
    expect(bodyOf(message)).toContain(
      '&lt;!channel&gt; &lt;!here&gt; everyone look',
    );
  });
  it('keeps an agent name that looks like a mention out of the fallback text too', () => {
    const name = '<!channel> Bot & Co';
    const reply = renderReply(opened({ agentName: name }));
    const root = renderRoot(incident({ agentName: name }), CONSOLE, {
      mention: false,
    });

    for (const text of [reply.text, root.text]) {
      expect(text).not.toContain('<!channel>');
      expect(text).toContain('&lt;!channel&gt; Bot &amp; Co');
    }
  });
});

describe('the environment label (CLEAN-167)', () => {
  it('opens every channel-level message when an environment is set, escaped', () => {
    const env = 'dev <client-1> & co';
    const shown = '[dev &lt;client-1&gt; &amp; co] ';

    expect(bodyOf(renderOpened(opened(), CONSOLE, env)).split('\n')[0]).toBe(
      `🔴 <!channel> *${shown}Agent failed: Support Bot*`,
    );
    expect(renderOpened(opened(), CONSOLE, env).text).toBe(
      `${shown}Agent failed: Support Bot`,
    );
    expect(bodyOf(renderClosed(closedFor(), env)).split('\n')[0]).toBe(
      `🟢 *${shown}Agent back: Support Bot*`,
    );
    expect(
      bodyOf(
        renderRoot(incident(), CONSOLE, { mention: true, environment: env }),
      ).split('\n')[0],
    ).toMatch(
      new RegExp(
        `^🔴 <!channel> \\*${shown.replace(/[[\]]/g, '\\$&')}Test Chatbot — incident #12`,
      ),
    );
    expect(bodyOf(renderTest(env)).split('\n')[0]).toBe(
      `✅ *${shown}Test notification from Ranch*`,
    );
  });

  it('is absent when no environment is set, or it is blank', () => {
    for (const env of [null, undefined, '', '   ']) {
      expect(
        bodyOf(renderOpened(opened(), CONSOLE, env as never)),
      ).not.toContain('[');
      expect(
        bodyOf(
          renderRoot(incident(), CONSOLE, { mention: false, environment: env }),
        ),
      ).not.toMatch(/^\S+ \*\[/);
      expect(bodyOf(renderTest(env as never))).not.toContain('[');
    }
  });

  it('never reaches a thread reply — the root already carries it', () => {
    expect(bodyOf(renderReply(opened()))).not.toContain('[');
  });
});

const closedFor = (): IClosedNotificationPayload => ({
  kind: 'closed',
  agentId: 'agent-1',
  agentName: 'Support Bot',
  resolution: 'recovered',
  openedAt: '2026-10-06T21:14:00.000Z',
  upAt: '2026-10-06T21:30:00.000Z',
  closedAt: '2026-10-06T21:40:00.000Z',
  firstSenderName: 'cluster-watcher',
  eventCount: 1,
});
