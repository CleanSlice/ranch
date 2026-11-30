import { describe, expect, test } from 'bun:test';
import {
  ACTIVITY_KINDS,
  GENERIC_KIND,
  kindMeta,
  kindOfPhase,
  mostUrgent,
} from './activityKinds';

describe('the table of kinds', () => {
  test('is ordered most urgent first, with no two kinds as urgent as each other', () => {
    const urgencies = ACTIVITY_KINDS.map((meta) => meta.urgency);
    expect(urgencies).toEqual([...urgencies].sort((a, b) => a - b));
    expect(new Set(urgencies).size).toBe(urgencies.length);
  });

  test('follows the spec: connection, not finished, the person, work, the rest', () => {
    const order = ACTIVITY_KINDS.map((meta) => meta.kind);
    const at = (kind: string) => order.indexOf(kind);
    expect(at('no_connection') < at('agent_offline')).toBe(true);
    expect(at('agent_offline') < at('unfinished')).toBe(true);
    expect(at('unfinished') < at('needs_you')).toBe(true);
    expect(at('needs_you') < at('new_reply')).toBe(true);
    expect(at('new_reply') < at('asking')).toBe(true);
    expect(at('asking') < at('writing')).toBe(true);
    expect(at('writing') < at('analysing')).toBe(true);
    expect(at('analysing') < at('waiting')).toBe(true);
    expect(at('waiting') < at('sending')).toBe(true);
    expect(at('sending') < at('answering')).toBe(true);
  });

  test('every kind has a word of its own kind and nothing is left blank', () => {
    for (const meta of ACTIVITY_KINDS) {
      expect(meta.labelKey.startsWith('turn.')).toBe(true);
      expect(meta.kind.length > 0).toBe(true);
    }
  });

  test('what needs the person never moves, and is never drawn like work', () => {
    for (const meta of ACTIVITY_KINDS) {
      if (!meta.needsPerson) continue;
      expect(meta.moves).toBe(false);
      expect(['dotted', 'dashed', 'solid'].includes(meta.form)).toBe(false);
    }
  });

  test('only work in progress moves', () => {
    const moving = ACTIVITY_KINDS.filter((meta) => meta.moves).map((meta) => meta.kind);
    expect(moving.sort()).toEqual(['analysing', 'asking', 'writing']);
  });

  test('the kinds a list row can show are told apart without colour', () => {
    // What the feed can report for an agent whose chat is closed.
    const listed = ['unfinished', 'needs_you', 'waiting_decision', 'new_reply', 'writing', 'waiting'];
    const forms = listed.map((kind) => kindMeta(kind).form);
    expect(new Set(forms).size).toBe(forms.length);
    // Working and asking share the dotted ring on purpose: asking is told by
    // its word and, on the map, by the lit line.
    expect(kindMeta('analysing').form).toBe('dotted');
    expect(kindMeta('writing').form === kindMeta('analysing').form).toBe(false);
  });
});

describe('a kind nobody listed', () => {
  test('is shown as general work, never as nothing', () => {
    const meta = kindMeta('reviewing_pull_request');
    expect(meta).toEqual(GENERIC_KIND);
    expect(meta.labelKey).toBe('turn.working');
    expect(meta.moves).toBe(true);
  });
});

describe('the open conversation\'s phase as a kind', () => {
  test('each phase has its kind', () => {
    expect(kindOfPhase('sending')).toBe('sending');
    expect(kindOfPhase('sending_slow')).toBe('sending');
    expect(kindOfPhase('waiting')).toBe('waiting');
    expect(kindOfPhase('step')).toBe('analysing');
    expect(kindOfPhase('writing')).toBe('writing');
    expect(kindOfPhase('quiet')).toBe('quiet');
    expect(kindOfPhase('done')).toBe('done');
    expect(kindOfPhase('needs_you')).toBe('needs_you');
    expect(kindOfPhase('waiting_decision')).toBe('waiting_decision');
    expect(kindOfPhase('not_delivered')).toBe('not_delivered');
    expect(kindOfPhase('unfinished')).toBe('unfinished');
    expect(kindOfPhase('no_connection')).toBe('no_connection');
    expect(kindOfPhase('agent_offline')).toBe('agent_offline');
  });

  test('idle, and a phase with no kind, show nothing', () => {
    expect(kindOfPhase('idle')).toBe(null);
    expect(kindOfPhase('something_new')).toBe(null);
  });
});

describe('of several kinds, the most urgent', () => {
  test('a request for the person beats work', () => {
    expect(mostUrgent(['writing', 'needs_you', 'analysing'])).toBe('needs_you');
  });

  test('not finished beats a new reply', () => {
    expect(mostUrgent(['new_reply', 'unfinished'])).toBe('unfinished');
  });

  test('nothing gives nothing', () => {
    expect(mostUrgent([])).toBe(null);
  });
});
