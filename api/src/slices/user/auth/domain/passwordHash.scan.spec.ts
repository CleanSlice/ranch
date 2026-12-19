import { readFileSync, readdirSync } from 'fs';
import { join, relative, sep } from 'path';
import * as ts from 'typescript';

/**
 * A password reaches the database through `hashPassword` and no other way
 * (RANCH-79).
 *
 * `passwordHash.ts` is the one file that knows how a password is stored: it
 * makes the argon2id hash and it still checks the bcrypt ones made before.
 * This file is the statement that there is no second door. It reads the
 * source and fails on a hashing library imported anywhere else, on bcrypt
 * used to make a hash again, and on a write of the account's password column
 * from a function that does not call `hashPassword`.
 *
 * Adding a place that sets a password is a deliberate act: hash through
 * `hashPassword` and file the place below with what it is.
 */
const HELPER = 'slices/user/auth/domain/passwordHash.ts';

/** Every function that writes `User.password`, and whose password it is. */
const WRITERS: Record<string, string> = {
  'slices/user/auth/domain/auth.service.ts#register':
    'a person registering themselves',
  'slices/user/auth/domain/auth.service.ts#upgradeStoredPassword':
    'an older hash rewritten by the sign-in that has just checked it',
  'slices/user/user/data/user.gateway.ts#create': 'an account an admin creates',
  'slices/user/user/data/user.gateway.ts#update': 'an account an admin edits',
  'slices/setup/init/domain/init.service.ts#createOwner':
    'the first Owner of an installation',
};

const SRC = join(__dirname, '..', '..', '..', '..');

/**
 * Libraries that hash a password, by the name they are imported under, and
 * the one Bun builds in. Not the key derivation of `node:crypto` (scrypt,
 * pbkdf2, hkdf): those also make keys from secrets that are not passwords.
 */
const HASHING_LIBRARY =
  /(?:\bfrom\s+|\brequire\(\s*|\bimport\(\s*)['"](?:bcrypt|bcryptjs|argon2|@node-rs\/(?:argon2|bcrypt)|hash-wasm|argon2-browser|@noble\/hashes\/argon2)['"]|\bBun\s*\.\s*password\b/;

/** bcrypt making a hash: it is kept to check the old ones, nothing more. */
const BCRYPT_MAKES_A_HASH =
  /\bbcrypt\s*\.\s*(?:hash|hashSync|genSalt|genSaltSync)\s*\(/;

const USER_WRITES = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
]);

interface ISource {
  file: string;
  text: string;
}

function shippedSources(dir: string = SRC): ISource[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === '__fixtures__') {
      return [];
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return shippedSources(full);
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
      return [];
    }
    return [
      {
        file: relative(SRC, full).split(sep).join('/'),
        text: readFileSync(full, 'utf8'),
      },
    ];
  });
}

/** Block comments and whole-line comments out, so prose is not read as code. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
}

/** The method or function a node sits in. */
function functionOf(node: ts.Node): ts.FunctionLikeDeclaration | null {
  for (let at = node.parent; at; at = at.parent) {
    if (
      (ts.isMethodDeclaration(at) || ts.isFunctionDeclaration(at)) &&
      at.name
    ) {
      return at;
    }
  }
  return null;
}

interface IPasswordWrite {
  key: string;
  /** The function that writes the column also calls `hashPassword`. */
  hashes: boolean;
}

/**
 * Writes of the account table that carry a password: a call on `<client>.user`
 * whose argument names `password`. The client is `this.prisma` or the `tx` of
 * a transaction, so only the last two names are read.
 */
function passwordWrites(source: ISource): IPasswordWrite[] {
  if (!/\buser\s*\.\s*\w+\(/.test(source.text)) return [];
  const tree = ts.createSourceFile(
    source.file,
    source.text,
    ts.ScriptTarget.Latest,
    true,
  );
  const found = new Map<string, IPasswordWrite>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      USER_WRITES.has(node.expression.name.text) &&
      ts.isPropertyAccessExpression(node.expression.expression) &&
      node.expression.expression.name.text === 'user' &&
      node.arguments.some((arg) => /\bpassword\b/.test(arg.getText(tree)))
    ) {
      const fn = functionOf(node);
      const name = fn?.name?.getText(tree) ?? '(top level)';
      const key = `${source.file}#${name}`;
      found.set(key, {
        key,
        hashes: /\bhashPassword\(/.test(fn?.getText(tree) ?? ''),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return [...found.values()];
}

const SHIPPED = shippedSources();
const WRITES = SHIPPED.flatMap(passwordWrites);

describe('how a password is stored — one door (RANCH-79)', () => {
  it('reads the whole source', () => {
    expect(SHIPPED.length).toBeGreaterThan(500);
    expect(SHIPPED.some((source) => source.file === HELPER)).toBe(true);
  });

  it('imports a password hashing library in the helper and nowhere else', () => {
    const importing = SHIPPED.filter((source) =>
      HASHING_LIBRARY.test(withoutComments(source.text)),
    ).map((source) => source.file);

    expect(importing).toEqual([HELPER]);
  });

  it('keeps bcrypt for checking the hashes made before, never for making one', () => {
    const making = SHIPPED.filter((source) =>
      BCRYPT_MAKES_A_HASH.test(withoutComments(source.text)),
    ).map((source) => source.file);

    expect(making).toEqual([]);
  });

  it('files every function that writes the password column', () => {
    expect(WRITES.map((write) => write.key).sort()).toEqual(
      Object.keys(WRITERS).sort(),
    );
  });

  it('hashes through the helper in each of them', () => {
    expect(
      WRITES.filter((write) => !write.hashes).map((write) => write.key),
    ).toEqual([]);
  });
});

describe('how a password is stored — the scan reads what it should', () => {
  const sample = (text: string): IPasswordWrite[] =>
    passwordWrites({ file: 'sample.ts', text });

  it('finds a write with a password, through the client or a transaction', () => {
    expect(
      sample(`class A {
        async add(tx) {
          await tx.user.create({ data: { email, password: hashed } });
        }
        async edit() {
          const password = await hashPassword(plain);
          await this.prisma.user.update({ where: { id }, data: { password } });
        }
      }`),
    ).toEqual([
      { key: 'sample.ts#add', hashes: false },
      { key: 'sample.ts#edit', hashes: true },
    ]);
  });

  it('leaves a write that sets no password, and a read, alone', () => {
    expect(
      sample(`class A {
        async activate() {
          await this.prisma.user.update({ where: { id }, data: { status } });
          await this.prisma.user.findUnique({ where: { email, password } });
        }
      }`),
    ).toEqual([]);
  });

  it('knows a hashing library by its import and prose by its comment', () => {
    expect(HASHING_LIBRARY.test(`import * as bcrypt from 'bcrypt';`)).toBe(
      true,
    );
    expect(HASHING_LIBRARY.test(`const a = require("@node-rs/argon2");`)).toBe(
      true,
    );
    expect(HASHING_LIBRARY.test(`await Bun.password.hash(plain);`)).toBe(true);
    expect(
      HASHING_LIBRARY.test(
        withoutComments(`// once: import * as bcrypt from 'bcrypt';`),
      ),
    ).toBe(false);
    expect(HASHING_LIBRARY.test(`import { createHash } from 'crypto';`)).toBe(
      false,
    );
  });
});
