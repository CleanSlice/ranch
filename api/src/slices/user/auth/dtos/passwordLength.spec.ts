import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateOwnerDto } from '#/setup/init/dtos/createOwner.dto';
import { PASSWORD_MAX_LENGTH } from '#/user/auth/domain/passwordHash';
import { CreateUserDto } from '#/user/user/dtos/createUser.dto';
import { UpdateUserDto } from '#/user/user/dtos/updateUser.dto';
import { LoginDto } from './login.dto';
import { RegisterDto } from './register.dto';

/**
 * Every body that carries a password refuses one longer than
 * `PASSWORD_MAX_LENGTH` (RANCH-79). The whole password is hashed now, so the
 * ceiling is what keeps one request from making the server hash megabytes;
 * sign-in is in the list because it hashes what it is given too.
 */

type DtoClass = new () => object;

const base = { name: 'Jane Doe', email: 'jane@example.com' };

const BODIES: [string, DtoClass][] = [
  ['sign-in', LoginDto],
  ['registration', RegisterDto],
  ['the first account', CreateOwnerDto],
  ['a new account', CreateUserDto],
  ['an account being changed', UpdateUserDto],
];

async function passwordErrors(
  dto: DtoClass,
  password: string,
): Promise<number> {
  const errors = await validate(plainToInstance(dto, { ...base, password }));
  return errors.filter((error) => error.property === 'password').length;
}

describe('the length of a password', () => {
  it.each(BODIES)('%s accepts the longest allowed', async (_name, dto) => {
    expect(await passwordErrors(dto, 'a'.repeat(PASSWORD_MAX_LENGTH))).toBe(0);
  });

  it.each(BODIES)('%s refuses one character more', async (_name, dto) => {
    expect(await passwordErrors(dto, 'a'.repeat(PASSWORD_MAX_LENGTH + 1))).toBe(
      1,
    );
  });
});
