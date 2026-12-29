import { describe, expect, mock, test } from 'bun:test';
import { AgentsService } from '#api/data';

// The gateway's log read goes through the session's bearer, whose module
// opens the auth store: a Nuxt auto-import this runner does not have. Nothing
// here reads a log, so the module is stood in for, as in agentFile.gateway.test.ts.
mock.module('#auth/utils/authedFetch', () => ({
  authedFetch: async () => new Response('{}', { status: 200 }),
  authedXhrHeaders: () => ({}),
  ensureFreshToken: async () => null,
}));
const { AgentGateway } = await import('./agent.gateway');

const SINCE = '2026-12-29T10:00:00.000Z';
const report = {
  phase: 'limited',
  since: SINCE,
  servers: [
    { id: 'mcp-docs', name: 'Docs', state: 'retrying', since: SINCE, attempts: 3, lastError: 'connect failed' },
  ],
};

/** What the store is handed when the read is answered with `res`; "thrown" when it is handed nothing. */
async function toolStateWhen(res: unknown) {
  const real = AgentsService.getAgentToolState;
  AgentsService.getAgentToolState = (async () => res) as unknown as typeof real;
  try {
    return await new AgentGateway().toolState('docs-helper');
  } catch {
    return 'thrown';
  } finally {
    AgentsService.getAgentToolState = real;
  }
}

describe('AgentGateway: the tool state of an agent (RANCH-126)', () => {
  test('a report is handed on', async () => {
    expect(await toolStateWhen({ data: { data: report } })).toEqual(report);
  });

  test('no report is null: the store drops the detail on it', async () => {
    expect(await toolStateWhen({ data: { data: null } })).toBe(null);
  });

  test('a refused read is thrown: it is not "no report"', async () => {
    const refused = { error: { message: 'Forbidden' }, response: { status: 403 } };
    expect(await toolStateWhen(refused)).toBe('thrown');
  });

  test('a read that got no answer is thrown too', async () => {
    expect(await toolStateWhen({ error: {} })).toBe('thrown');
  });
});
