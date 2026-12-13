import { describe, expect, test } from 'bun:test';
import {
  agentPromptParams,
  devTerminal,
  installCommand,
  localAddresses,
  LOCAL_PORTS,
  quickStartCommand,
} from './installSetup';

describe('installSetup', () => {
  test('installs the CLI globally with either package manager', () => {
    expect(installCommand('bun')).toBe('bun add -g @cleanslice/ranch');
    expect(installCommand('npm')).toBe('npm install -g @cleanslice/ranch');
  });

  test('lists the three local addresses from one set of ports', () => {
    expect(localAddresses().map((a) => a.url)).toEqual([
      'http://localhost:3001',
      'http://localhost:3000',
      'http://localhost:3333/api',
    ]);
    const moved = localAddresses({ console: 4000, admin: 4001, api: 4333 });
    expect(moved[2]!.url).toBe('http://localhost:4333/api');
  });

  test('marks exactly one terminal line per address, each with that address', () => {
    const lines = devTerminal();
    for (const address of localAddresses()) {
      const marked = lines.filter((l) => l.mark === address.key);
      expect(marked.length).toBe(1);
      expect(marked[0]!.text.includes(`localhost:${LOCAL_PORTS[address.key]}`)).toBe(true);
    }
  });

  test('starts with the command the reader typed', () => {
    expect(devTerminal()[0]).toEqual({ text: '$ ranch dev', tone: 'prompt' });
  });
});

describe('the one line on the landing', () => {
  test('installs the CLI globally and starts Ranch, with either package manager', () => {
    expect(quickStartCommand('bun')).toBe('bun add -g @cleanslice/ranch && ranch dev');
    expect(quickStartCommand('npm')).toBe('npm install -g @cleanslice/ranch && ranch dev');
  });

  test('the agent prompt clones first, then starts inside the clone', () => {
    const p = agentPromptParams();
    expect(p.clone).toBe('git clone https://github.com/CleanSlice/ranch.git && cd ranch');
    expect(p.start).toBe('bun add -g @cleanslice/ranch && ranch dev');
    expect(p.guide).toBe('https://github.com/CleanSlice/ranch/blob/main/AGENTS.md#run-ranch-locally');
  });

  test('the agent prompt waits for the same three addresses as the page', () => {
    const p = agentPromptParams({ console: 4000, admin: 4001, api: 4333 });
    expect([p.admin, p.console, p.api]).toEqual([
      'http://localhost:4001',
      'http://localhost:4000',
      'http://localhost:4333/api',
    ]);
  });
});
