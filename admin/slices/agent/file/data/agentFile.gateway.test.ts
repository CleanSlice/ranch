import { describe, expect, mock, test } from 'bun:test';
import { FilesService } from '#api/data';
import type { AgentFileGateway as Gateway } from './agentFile.gateway';

// The gateway's uploads go through the session's bearer, whose module opens
// the auth store: a Nuxt auto-import this runner does not have. Nothing here
// uploads, so the module is stood in for, as the bridle store's tests do.
mock.module('#auth/utils/authedFetch', () => ({
  authedFetch: async () => new Response('{}', { status: 200 }),
  authedXhrHeaders: () => ({}),
  ensureFreshToken: async () => null,
}));
const { AgentFileGateway } = await import('./agentFile.gateway');

type Files = typeof FilesService;
type Write = 'fileControllerSave' | 'fileControllerDelete' | 'deleteAgentFileSelection';

const SENTENCE =
  'Stop the agent first: while it runs, it writes its own copy over this file.';
const AGENT_RUNNING = {
  error: { code: 'AGENT_RUNNING', message: SENTENCE },
  response: { status: 409 },
};
const PATH = 'data/access.json';

/** What the gateway makes of `res` answered to one write: its result, or what it threw. */
async function answered<K extends Write>(
  method: K,
  res: unknown,
  call: (gateway: Gateway) => Promise<unknown>,
) {
  const real = FilesService[method];
  FilesService[method] = (async () => res) as unknown as Files[K];
  try {
    return { result: await call(new AgentFileGateway()) };
  } catch (err) {
    return { thrown: (err as Error).name, message: (err as Error).message };
  } finally {
    FilesService[method] = real;
  }
}

describe('AgentFileGateway: the store of who is let in, while the agent runs (RANCH-126)', () => {
  const refused = { thrown: 'Error', message: SENTENCE };

  test('a save is refused in the words the API sent, not as "already exists"', async () => {
    expect(
      await answered('fileControllerSave', AGENT_RUNNING, (g) => g.save('docs-helper', PATH, '{}')),
    ).toEqual(refused);
  });

  test('a delete is refused, not counted as done', async () => {
    expect(
      await answered('fileControllerDelete', AGENT_RUNNING, (g) => g.remove('docs-helper', PATH, false)),
    ).toEqual(refused);
  });

  test('a delete of a selection is refused, not asked about emptying the workspace', async () => {
    expect(
      await answered('deleteAgentFileSelection', AGENT_RUNNING, (g) => g.removeMany('docs-helper', [PATH])),
    ).toEqual(refused);
  });
});

describe('AgentFileGateway: every other 409 reads as before', () => {
  test('a save of a file that exists', async () => {
    const res = { error: { message: 'notes.md already exists' }, response: { status: 409 } };
    expect(
      await answered('fileControllerSave', res, (g) => g.save('docs-helper', 'notes.md', '', { createOnly: true })),
    ).toEqual({ thrown: 'SaveRefusedError', message: 'notes.md already exists' });
  });

  test('a selection that would empty the workspace', async () => {
    const res = { error: { wouldRemove: 3, total: 3 }, response: { status: 409 } };
    expect(
      await answered('deleteAgentFileSelection', res, (g) => g.removeMany('docs-helper', ['notes.md'])),
    ).toEqual({ result: { status: 'conflict', conflict: { wouldRemove: 3, total: 3 } } });
  });
});
