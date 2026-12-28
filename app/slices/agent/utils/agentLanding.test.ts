import { describe, expect, test } from 'bun:test';
import { landingAgent, replacesEntry } from './agentLanding';

const agent = (id: string, status = 'stopped', name = 'Docs Helper') => ({
  id,
  status,
  name,
});

describe('landingAgent', () => {
  test('opens the remembered agent, running or not', () => {
    const list = [agent('a', 'running'), agent('b'), agent('c', 'running')];

    expect(landingAgent(list, 'b')?.id).toBe('b');
  });

  test('never returns a remembered agent that is not in the list', () => {
    const list = [agent('a'), agent('b', 'running')];

    expect(landingAgent(list, 'gone')?.id).toBe('b');
  });

  test('with nothing remembered takes the first running agent', () => {
    const list = [agent('a'), agent('b', 'running'), agent('c', 'running')];

    expect(landingAgent(list, null)?.id).toBe('b');
  });

  test('takes the first agent when none is running', () => {
    const list = [agent('a', 'failed'), agent('b')];

    expect(landingAgent(list, null)?.id).toBe('a');
  });

  test('has nothing to open in an empty list', () => {
    expect(landingAgent([], null)).toBe(null);
    expect(landingAgent([], 'a')).toBe(null);
  });
});

describe('replacesEntry', () => {
  test('is true when the address bar already shows the page being opened', () => {
    expect(replacesEntry('/agents', '/agents')).toBe(true);
    expect(replacesEntry('/ru/agents', '/ru/agents')).toBe(true);
  });

  test('is false on the way from another page, so Back returns there', () => {
    expect(replacesEntry('/', '/agents')).toBe(false);
    expect(replacesEntry('/ru', '/ru/agents')).toBe(false);
    expect(replacesEntry('/profile', '/agents')).toBe(false);
    expect(replacesEntry('/agents/agent-1', '/agents')).toBe(false);
  });
});
