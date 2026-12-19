import { readdirSync, readFileSync, statSync } from 'fs';
import * as path from 'path';
import {
  DEVELOPMENT_SIGNING_SECRET,
  PRINTED_SIGNING_SECRETS,
} from '#/setup/startChecks/signingSecret';

/**
 * Every token the API signs or checks goes through a `JwtService` that a
 * module registered, and every registration takes its options from
 * `ranchJwtOptions` (RANCH-79). That one function is what resolves the
 * signing secret (refusing a missing or printed one in a released build) and
 * names the algorithm, so this file is the statement that there is no other
 * door: it reads the source and fails on a registration with options of its
 * own, on the development secret written anywhere else, and on a call that
 * passes an algorithm or a key of its own.
 *
 * Adding a token module is a deliberate act: register it through
 * `ranchJwtOptions(config, { expiresIn })` and add the file here.
 */
const EXPECTED_REGISTRATIONS: Record<string, number> = {
  // Console sessions, agent service tokens, acting and hand-over tokens.
  'slices/user/auth/auth.module.ts': 1,
  // Open links to one agent file.
  'slices/agent/file/file.module.ts': 1,
  // Widget and embed tokens checked by the hub.
  'slices/bridle/bridle.module.ts': 1,
  // The browser extension's token and the browser view link.
  'slices/browser/browser.module.ts': 1,
  // The integration extension's token.
  'slices/integration/integration.module.ts': 1,
};

/** The one file that spells the development secret out. */
const SECRET_HOME = 'slices/setup/startChecks/signingSecret.ts';

/**
 * Files that hold the same characters for another setting. Not a signing
 * secret: each entry says what it is, and the test checks that the file
 * registers and builds no token service.
 */
const SAME_CHARACTERS_OTHER_SETTING: Record<string, string> = {
  'slices/setting/data/infraConfig.gateway.ts':
    'the default of LIGHTRAG_API_KEY, the key of the retrieval service of a local run',
};

const HELPER = 'slices/user/auth/ranchJwtOptions.ts';

const SRC_ROOT = path.resolve(__dirname, '../../..');

interface ISourceFile {
  file: string;
  text: string;
  /** A spec, or a fixture only specs load. */
  isTest: boolean;
}

function sourceFiles(dir: string = SRC_ROOT, found: ISourceFile[] = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      sourceFiles(full, found);
    } else if (entry.endsWith('.ts')) {
      const file = path.relative(SRC_ROOT, full).split(path.sep).join('/');
      found.push({
        file,
        text: readFileSync(full, 'utf8'),
        isTest: entry.endsWith('.spec.ts') || file.includes('/__fixtures__/'),
      });
    }
  }
  return found;
}

const ALL = sourceFiles();
const SHIPPED = ALL.filter((source) => !source.isTest);

/** Block comments and whole-line comments out, so prose is not read as code. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
}

/** The text between the parenthesis at `open` and the one that closes it. */
function insideParens(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error('unbalanced parentheses');
}

/** The arguments of each call of `pattern`, type arguments skipped. */
function callArguments(text: string, pattern: RegExp): string[] {
  const code = withoutComments(text);
  const calls: string[] = [];
  for (const match of code.matchAll(pattern)) {
    let at = (match.index ?? 0) + match[0].length;
    while (/\s/.test(code[at])) at += 1;
    if (code[at] === '<') {
      let depth = 0;
      for (; at < code.length; at += 1) {
        if (code[at] === '<') depth += 1;
        if (code[at] === '>') depth -= 1;
        if (depth === 0) break;
      }
      at += 1;
      while (/\s/.test(code[at])) at += 1;
    }
    if (code[at] !== '(') continue;
    calls.push(insideParens(code, at));
  }
  return calls;
}

/** How many arguments a call text holds: commas outside any bracket. */
function argumentCount(args: string): number {
  const trimmed = args.trim().replace(/,\s*$/, '');
  if (!trimmed) return 0;
  let depth = 0;
  let count = 1;
  for (const char of trimmed) {
    if ('([{'.includes(char)) depth += 1;
    if (')]}'.includes(char)) depth -= 1;
    if (char === ',' && depth === 0) count += 1;
  }
  return count;
}

const REGISTRATION = /\bJwtModule\s*\.\s*register\w*/g;
const VERIFY_CALL = /\bjwt\w*\s*\.\s*verify(?:Async)?\b/gi;
const SIGN_CALL = /\bjwt\w*\s*\.\s*sign(?:Async)?\b/gi;
/** An option that would choose the key or the algorithm at the call. */
const OWN_KEY_OR_ALGORITHM =
  /\b(?:secret|secretOrPrivateKey|secretOrKeyProvider|privateKey|publicKey|algorithms?)\s*:/;

describe('token modules', () => {
  const registrations = SHIPPED.map((source) => ({
    file: source.file,
    calls: callArguments(source.text, REGISTRATION),
  })).filter((row) => row.calls.length > 0);

  it('are the reviewed list, exactly', () => {
    expect(
      Object.fromEntries(
        registrations.map((row) => [row.file, row.calls.length]),
      ),
    ).toEqual(EXPECTED_REGISTRATIONS);
  });

  it('each take their options from ranchJwtOptions and state no key or algorithm of their own', () => {
    const ownOptions = registrations
      .flatMap((row) => row.calls.map((call) => ({ file: row.file, call })))
      .filter(
        ({ call }) =>
          !/\branchJwtOptions\s*\(/.test(call) ||
          OWN_KEY_OR_ALGORITHM.test(call),
      )
      .map(({ file }) => file);
    expect(ownOptions).toEqual([]);
  });

  it('are the only place a token service is built: none by hand outside specs', () => {
    expect(
      SHIPPED.filter((source) =>
        /\bnew\s+JwtService\s*\(/.test(withoutComments(source.text)),
      ).map((source) => source.file),
    ).toEqual([]);
  });
});

describe('the development signing secret', () => {
  it('is written in one file under api/src', () => {
    const holders = ALL.filter((source) =>
      source.text.includes(DEVELOPMENT_SIGNING_SECRET),
    ).map((source) => source.file);
    expect(holders.sort()).toEqual(
      [SECRET_HOME, ...Object.keys(SAME_CHARACTERS_OTHER_SETTING)].sort(),
    );
  });

  it('the files that hold the same characters for another setting sign nothing', () => {
    for (const file of Object.keys(SAME_CHARACTERS_OTHER_SETTING)) {
      const source = ALL.find((candidate) => candidate.file === file);
      expect([file, source === undefined]).toEqual([file, false]);
      expect([file, /JwtModule|JwtService/.test(source?.text ?? '')]).toEqual([
        file,
        false,
      ]);
    }
  });

  it('every secret a spec builds a token service with is on the list of printed values', () => {
    const printed = new Set(
      PRINTED_SIGNING_SECRETS.map((entry) => entry.value),
    );
    const unlisted = ALL.flatMap((source) =>
      [
        ...source.text.matchAll(
          /new\s+JwtService\(\s*\{\s*secret:\s*['"]([^'"]+)['"]/g,
        ),
      ]
        .filter((match) => !printed.has(match[1]))
        .map((match) => `${source.file}: ${match[1]}`),
    );
    expect(unlisted).toEqual([]);
  });
});

describe('token checks and signatures', () => {
  const verifyCalls = SHIPPED.flatMap((source) =>
    callArguments(source.text, VERIFY_CALL).map((call) => ({
      file: source.file,
      call,
    })),
  );
  const signCalls = SHIPPED.flatMap((source) =>
    callArguments(source.text, SIGN_CALL).map((call) => ({
      file: source.file,
      call,
    })),
  );

  it('every check passes the token and nothing else: the module’s options decide', () => {
    expect(
      verifyCalls
        .filter(({ call }) => argumentCount(call) !== 1)
        .map(({ file, call }) => `${file}: verify(${call.trim()})`),
    ).toEqual([]);
  });

  it('no signature states a key or an algorithm of its own', () => {
    expect(
      signCalls
        .filter(({ call }) => OWN_KEY_OR_ALGORITHM.test(call))
        .map(({ file }) => file),
    ).toEqual([]);
  });

  it('the algorithm is named in the helper and nowhere else', () => {
    expect(
      SHIPPED.filter((source) =>
        /\balgorithms?\s*:/.test(withoutComments(source.text)),
      ).map((source) => source.file),
    ).toEqual([HELPER]);
  });

  it('finds the sites it is about, so a bad path or pattern cannot pass vacuously', () => {
    expect(ALL.length).toBeGreaterThan(500);
    expect(verifyCalls.length).toBeGreaterThanOrEqual(11);
    expect(signCalls.length).toBeGreaterThanOrEqual(9);
  });
});
