import { describe, expect, test } from 'bun:test';
import {
  AGENT_NAME_MAX,
  createMissingKey,
  nameTakenAmong,
  newAgentEntry,
  templateLabel,
} from './agentCreate';

const offer = (
  canCreate: boolean,
  reason: 'quota_zero' | 'quota_reached' | 'no_templates' | null,
  quota: { quota: number; owned: number } | null = { quota: 2, owned: 1 },
) => ({ canCreate, reason, quota });

describe('newAgentEntry', () => {
  test('an operator keeps the button, whatever the offer says', () => {
    expect(newAgentEntry(null, true).state).toBe('enabled');
    expect(newAgentEntry(offer(false, 'no_templates', null), true).state).toBe('enabled');
  });

  test('a User with room gets it', () => {
    expect(newAgentEntry(offer(true, null), false).state).toBe('enabled');
  });

  test('at the limit it is shown, unavailable, with the numbers', () => {
    const entry = newAgentEntry(offer(false, 'quota_reached', { quota: 2, owned: 2 }), false);
    expect(entry).toEqual({ state: 'disabled', owned: 2, quota: 2 });
  });

  test('a quota of 0 offers nothing', () => {
    expect(newAgentEntry(offer(false, 'quota_zero', { quota: 0, owned: 0 }), false).state).toBe(
      'hidden',
    );
  });

  test('room but no template: the page says why', () => {
    expect(newAgentEntry(offer(false, 'no_templates'), false).state).toBe('enabled');
  });

  test('an offer not known yet shows nothing', () => {
    expect(newAgentEntry(null, false).state).toBe('hidden');
  });
});

describe('createMissingKey', () => {
  test('says what is missing', () => {
    expect(createMissingKey(null, '')).toBe('create.missing_both');
    expect(createMissingKey(null, 'Desk')).toBe('create.missing_template');
    expect(createMissingKey('t1', '   ')).toBe('create.missing_name');
    expect(createMissingKey('t1', 'x'.repeat(AGENT_NAME_MAX + 1))).toBe('create.name_too_long');
  });

  test('a picked template and a name are enough; the name counts trimmed', () => {
    expect(createMissingKey('t1', 'Desk')).toBe(null);
    expect(createMissingKey('t1', `  ${'x'.repeat(AGENT_NAME_MAX)}  `)).toBe(null);
  });
});

// RANCH-73: said while typing, so the hand-over never starts for it.
describe('nameTakenAmong', () => {
  test('one of the person’s names, trimmed and in any case', () => {
    expect(nameTakenAmong('Weekly report', ['Weekly report'])).toBe(true);
    expect(nameTakenAmong('  weekly REPORT ', ['Weekly report '])).toBe(true);
  });

  test('a new name, or none yet', () => {
    expect(nameTakenAmong('Weekly reports', ['Weekly report'])).toBe(false);
    expect(nameTakenAmong('   ', [''])).toBe(false);
    expect(nameTakenAmong('Anything', [])).toBe(false);
  });
});

// RANCH-117: never the raw id.
describe('templateLabel', () => {
  const known = { templates: [{ id: 'docs-helper', name: 'Docs Helper' }] };

  test('the name, when the offer has the template', () => {
    const agent = { templateId: 'docs-helper', isAdmin: false };
    expect(templateLabel(agent, known, false)).toEqual({ text: 'Docs Helper' });
  });

  test('the Ranch assistant, whose template is offered to nobody', () => {
    const agent = { templateId: 'rancher', isAdmin: true };
    expect(templateLabel(agent, known, false)).toEqual({ key: 'sheet.template_assistant' });
    expect(templateLabel(agent, null, false)).toEqual({ key: 'sheet.template_assistant' });
  });

  test('a dash while the offer is on its way', () => {
    const agent = { templateId: 'docs-helper', isAdmin: false };
    expect(templateLabel(agent, null, false)).toEqual({ text: '—' });
  });

  test('not offered, or the offer could not be read', () => {
    const agent = { templateId: 'website-support', isAdmin: false };
    expect(templateLabel(agent, known, false)).toEqual({ key: 'sheet.template_unnamed' });
    expect(templateLabel(agent, null, true)).toEqual({ key: 'sheet.template_unnamed' });
  });
});
