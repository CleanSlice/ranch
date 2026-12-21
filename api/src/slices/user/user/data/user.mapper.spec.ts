import { UserMapper } from './user.mapper';

/**
 * How an account came to be (RANCH-86), as the routes and tools read it:
 * the stored origin and, when the read asked for it, the creator's name.
 */

const row = (data: Record<string, unknown> = {}) => ({
  id: 'user-1',
  name: 'Ada',
  email: 'ada@example.com',
  password: 'x',
  role: 'User',
  status: 'active',
  origin: 'self',
  createdById: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...data,
});

describe('UserMapper — origin and creator (RANCH-86)', () => {
  const mapper = new UserMapper();

  it('reads each stored origin as itself', () => {
    expect(mapper.toEntity(row({ origin: 'self' })).origin).toBe('self');
    expect(mapper.toEntity(row({ origin: 'admin' })).origin).toBe('admin');
    expect(mapper.toEntity(row({ origin: 'setup' })).origin).toBe('setup');
  });

  it('reads an unknown origin as admin, the value older accounts got', () => {
    expect(mapper.toEntity(row({ origin: 'imported' })).origin).toBe('admin');
    expect(mapper.toOrigin(null)).toBe('admin');
  });

  it('names the creator when the read carried it, and nobody otherwise', () => {
    const withCreator = mapper.toEntity(
      row({
        origin: 'admin',
        createdById: 'user-owner',
        createdBy: { id: 'user-owner', name: 'Olga' },
      }),
    );
    expect(withCreator.createdBy).toEqual({ id: 'user-owner', name: 'Olga' });
    expect(mapper.toEntity(row()).createdBy).toBeNull();
    expect(mapper.toEntity(row({ createdBy: null })).createdBy).toBeNull();
  });

  it('writes a new account as created by an admin', () => {
    expect(
      mapper.toCreate({ name: 'Ada', email: 'Ada@x.test', password: 'h' })
        .origin,
    ).toBe('admin');
  });
});
