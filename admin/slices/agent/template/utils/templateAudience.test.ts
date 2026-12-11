import { describe, expect, test as it } from 'bun:test';
import {
  templateMark,
  lowersFromUsers,
  notYoursText,
  TEMPLATE_AUDIENCE_ORDER,
  templateCreatorText,
} from './templateAudience';

describe('template audience words (RANCH-61)', () => {
  it('offers Private first', () => {
    expect(TEMPLATE_AUDIENCE_ORDER[0]).toBe('private');
  });

  it('knows which moves take a template away from users', () => {
    expect(lowersFromUsers('users', 'admins')).toBe(true);
    expect(lowersFromUsers('users', 'private')).toBe(true);
    expect(lowersFromUsers('admins', 'users')).toBe(false);
    expect(lowersFromUsers('private', 'admins')).toBe(false);
  });

  it('names the creator the way agents do', () => {
    expect(templateCreatorText({ createdByMe: true })).toBe('Your template');
    expect(templateCreatorText({ createdBy: { name: 'Anna Kovacs', email: null } })).toBe(
      'by Anna Kovacs',
    );
    expect(templateCreatorText({ createdBy: null })).toBe('creator not recorded');
    expect(templateCreatorText({ createdBy: { name: null, email: null } })).toBe(
      'created by a removed account',
    );
  });

  it('says who may change it', () => {
    expect(notYoursText({ createdBy: { name: 'Anna', email: null } })).toBe(
      'Only Anna or the Owner can change this template.',
    );
    expect(notYoursText({ createdBy: null })).toBe('Only the Owner can change this template.');
  });

  it('marks no template the Owner created, for anybody', () => {
    const anna = { name: 'Anna Kovacs', email: null };
    expect(templateMark({ createdByOwner: true, createdBy: anna }, 'Admin')).toBe(null);
    expect(templateMark({ createdByOwner: true, createdByMe: true }, 'Owner')).toBe(null);
    expect(templateMark({ createdBy: anna }, 'Admin')?.kind).toBe('other');
    expect(templateMark({ createdByMe: true }, 'Admin')?.kind).toBe('mine');
  });
});
