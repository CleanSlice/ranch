import { readFileSync, readdirSync } from 'fs';
import { join, relative, sep } from 'path';
import * as ts from 'typescript';

/**
 * A weak digest is a checksum here, never protection (RANCH-79).
 *
 * MD5 and SHA-1 no longer protect anything: two different inputs with the
 * same digest can be made on purpose. They still tell two byte strings apart
 * when nobody gains by fooling the comparison, and one of them is not ours to
 * choose: the object store names a single-part object by the MD5 of its bytes.
 *
 * So the rule is about the name. A weak digest is computed only inside a
 * function called a checksum or a fingerprint, so that nobody reads it as a
 * signature, a token or a stored secret, and every such function is filed
 * below with what it compares. This file reads the source, specs included,
 * and fails on a weak digest anywhere else.
 *
 * Adding one is a deliberate act: name the function for what it is and file
 * it here with the reason a stronger digest would not do.
 */
const CHECKSUMS: Record<string, string> = {
  'slices/agent/file/domain/etagChecksum.ts#etagChecksum md5':
    'the ETag the object store gives a single-part object is the MD5 of its bytes; an import compares the two to say "unchanged"',
};

const SRC = join(__dirname, '..', '..', '..', '..');

/** This file names the digests to recognise them. */
const SELF = 'slices/agent/file/domain/weakDigest.scan.spec.ts';

const WEAK_NAMES = 'md2|md4|md5|sha-?1|rsa-sha-?1|ripemd(?:-?160)?|rmd160';
const CIPHER_NAMES =
  'des(?:-ede3?)?(?:-[a-z0-9]+)?|des3|3des|rc4(?:-[a-z0-9-]+)?';

/** A digest that no longer resists a deliberate collision. */
const WEAK_DIGEST = new RegExp(`^(?:${WEAK_NAMES})$`, 'i');
/** A cipher that is broken whatever it is called: no name excuses it. */
const BROKEN_CIPHER = new RegExp(`^(?:${CIPHER_NAMES})$`, 'i');
/** Cheap first look, so that only files that could match are parsed. */
const MAY_NAME_ONE = new RegExp(
  `['"\`](?:${WEAK_NAMES}|${CIPHER_NAMES})['"\`]`,
  'i',
);
const TAKES_AN_ALGORITHM = /\bcreate(?:Hash|Hmac)\(/;

const SAYS_CHECKSUM = /checksum|fingerprint/i;

interface ISource {
  file: string;
  text: string;
}

function sources(dir: string = SRC): ISource[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules') return [];
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    if (!entry.name.endsWith('.ts')) return [];
    return [
      {
        file: relative(SRC, full).split(sep).join('/'),
        text: readFileSync(full, 'utf8'),
      },
    ];
  });
}

/** The name a function is known by: its own, or the one it is assigned to. */
function nameOf(fn: ts.Node): string | null {
  if (
    (ts.isFunctionDeclaration(fn) ||
      ts.isFunctionExpression(fn) ||
      ts.isMethodDeclaration(fn) ||
      ts.isGetAccessorDeclaration(fn)) &&
    fn.name
  ) {
    return fn.name.getText();
  }
  if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
    const holder = fn.parent;
    if (
      (ts.isVariableDeclaration(holder) ||
        ts.isPropertyAssignment(holder) ||
        ts.isPropertyDeclaration(holder)) &&
      holder.initializer === fn
    ) {
      return holder.name.getText();
    }
  }
  return null;
}

/** The nearest function with a name around a node; a callback has none. */
function namedFunctionAround(node: ts.Node): string | null {
  for (let at = node.parent; at; at = at.parent) {
    const name = nameOf(at);
    if (name) return name;
  }
  return null;
}

interface IUse {
  file: string;
  line: number;
  /** The algorithm as written, lower case. */
  name: string;
  /** The named function it sits in, or null at the top level of a file. */
  within: string | null;
}

interface IFound {
  digests: IUse[];
  ciphers: IUse[];
  /** `createHash(x)`: an algorithm this file cannot read. */
  unreadable: IUse[];
}

function scan(source: ISource): IFound {
  const found: IFound = { digests: [], ciphers: [], unreadable: [] };
  const mayName = MAY_NAME_ONE.test(source.text);
  if (!mayName && !TAKES_AN_ALGORITHM.test(source.text)) return found;
  const tree = ts.createSourceFile(
    source.file,
    source.text,
    ts.ScriptTarget.Latest,
    true,
  );
  const use = (node: ts.Node, name: string): IUse => ({
    file: source.file,
    line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1,
    name: name.toLowerCase(),
    within: namedFunctionAround(node),
  });
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (WEAK_DIGEST.test(node.text)) {
        found.digests.push(use(node, node.text));
      } else if (BROKEN_CIPHER.test(node.text)) {
        found.ciphers.push(use(node, node.text));
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : node.expression.getText(tree);
      const algorithm = node.arguments[0];
      if (
        (callee === 'createHash' || callee === 'createHmac') &&
        algorithm &&
        !ts.isStringLiteral(algorithm) &&
        !ts.isNoSubstitutionTemplateLiteral(algorithm)
      ) {
        found.unreadable.push(use(node, algorithm.getText(tree)));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

const where = (use: IUse): string =>
  `${use.file}:${use.line} ${use.name} in ${use.within ?? 'no function'}`;

const ALL = sources();
const FOUND = ALL.filter((source) => source.file !== SELF).map(scan);
const DIGESTS = FOUND.flatMap((found) => found.digests);

describe('weak digests — a checksum by name (RANCH-79)', () => {
  it('reads the whole source', () => {
    expect(ALL.length).toBeGreaterThan(1000);
    expect(ALL.some((source) => source.file === SELF)).toBe(true);
  });

  it('computes a weak digest only in a function called a checksum or a fingerprint', () => {
    const unnamed = DIGESTS.filter(
      (use) => !use.within || !SAYS_CHECKSUM.test(use.within),
    );

    expect(unnamed.map(where)).toEqual([]);
  });

  it('files every such function with what it compares', () => {
    const used = DIGESTS.map(
      (use) => `${use.file}#${use.within ?? 'no function'} ${use.name}`,
    );

    expect([...new Set(used)].sort()).toEqual(Object.keys(CHECKSUMS).sort());
  });

  it('names the algorithm where the digest is made, so that it can be read here', () => {
    expect(FOUND.flatMap((found) => found.unreadable).map(where)).toEqual([]);
  });

  it('names no broken cipher at all', () => {
    expect(FOUND.flatMap((found) => found.ciphers).map(where)).toEqual([]);
  });
});

describe('weak digests — the scan reads what it should', () => {
  const sample = (text: string): IFound => scan({ file: 'sample.ts', text });
  const said = (uses: IUse[]): Array<[string, string | null]> =>
    uses.map((use) => [use.name, use.within]);

  it('finds a weak digest and the function around it', () => {
    const found = sample(`
      import * as crypto from 'crypto';
      const ALGORITHM = 'sha1';
      export function etagChecksum(bytes: Buffer) {
        return crypto.createHash('md5').update(bytes).digest('hex');
      }
      const orderFingerprint = (lines: string) =>
        createHash("SHA1").update(lines).digest('hex');
      class Archive {
        read(files: Buffer[]) {
          return files.map((f) => crypto.createHash('md5').update(f).digest('hex'));
        }
        sign = (body: string) => createHmac('sha1', key).update(body).digest();
      }
      await crypto.subtle.digest('SHA-1', data);
    `);

    expect(said(found.digests)).toEqual([
      ['sha1', null],
      ['md5', 'etagChecksum'],
      ['sha1', 'orderFingerprint'],
      ['md5', 'read'],
      ['sha1', 'sign'],
      ['sha-1', null],
    ]);
  });

  it('leaves a strong digest, a field name and prose alone', () => {
    const found = sample(`
      // md5 was here once: createHash('md5')
      interface IEntry { md5: string; description: 'desc' }
      const title = 'builds entries with md5 at the chosen paths';
      const digest = createHash('sha256').update(title).digest('hex');
      const longer = createHash('sha512').update(title).digest('hex');
    `);

    expect(found).toEqual({ digests: [], ciphers: [], unreadable: [] });
  });

  it('finds a broken cipher whatever the function is called', () => {
    const found = sample(`
      function legacyChecksum(key: Buffer, iv: Buffer) {
        return createCipheriv('des-ede3-cbc', key, iv);
      }
      const stream = createCipheriv('rc4', key, null);
    `);

    expect(said(found.ciphers)).toEqual([
      ['des-ede3-cbc', 'legacyChecksum'],
      ['rc4', null],
    ]);
  });

  it('finds a digest whose algorithm is not written at the call', () => {
    const found = sample(`
      function digestOf(algorithm: string, body: string) {
        return crypto.createHash(algorithm).update(body).digest('hex');
      }
    `);

    expect(said(found.unreadable)).toEqual([['algorithm', 'digestOf']]);
  });
});
