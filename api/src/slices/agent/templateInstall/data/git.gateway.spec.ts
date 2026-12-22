import { EventEmitter } from 'events';
import * as childProcess from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
import {
  OUTSIDE_ADDRESS_REFUSED,
  outsideAddressServiceFor,
} from '#/setup/outsideAddress';
import { GitGateway } from './git.gateway';

/**
 * RANCH-79, K7. A template repository is an address an Owner or an Admin
 * typed, and `git` opens the connection, not this API: so the address is
 * held to the outside-address rule before the child process starts, and
 * git is told to connect to the address that was checked, to follow no
 * redirect and to speak no other transport.
 *
 * Nothing here starts a process or reaches a network: `spawn` is a mock and
 * names resolve from a table.
 */
jest.mock('child_process', () => ({ spawn: jest.fn() }));

const spawnMock = childProcess.spawn as unknown as jest.Mock;

const PUBLIC = '93.184.216.34';
const INSIDE = '10.0.0.8';
const REPO = 'https://git.example.com/acme/templates.git';

type FakeChild = EventEmitter & {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: jest.Mock;
};

/** A git that answers its version and clones nothing, successfully. */
function gitOf(version = '2.45.1'): void {
  spawnMock.mockImplementation((_command: string, args: string[]) => {
    const child = new EventEmitter() as FakeChild;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = jest.fn();
    setImmediate(() => {
      if (args.includes('--version')) {
        child.stdout.emit('data', Buffer.from(`git version ${version}\n`));
      }
      child.emit('close', 0);
    });
    return child;
  });
}

/** The argument lists of every `git clone` that was started. */
function clones(): string[][] {
  return spawnMock.mock.calls
    .map((call: unknown[]) => call[1] as string[])
    .filter((args) => args.includes('clone'));
}

function gateway(
  policy: { internalHosts?: string[]; runFromSource?: boolean } = {},
): GitGateway {
  const outside = outsideAddressServiceFor(policy, {
    lookup: (host) => {
      if (host === 'nowhere.example.com') {
        return Promise.reject(new Error(`ENOTFOUND ${host}`));
      }
      if (host === 'localhost') {
        return Promise.resolve([{ address: '127.0.0.1', family: 4 }]);
      }
      const inside =
        host === 'inside.example.com' || host.endsWith('.svc.cluster.local');
      return Promise.resolve([
        { address: inside ? INSIDE : PUBLIC, family: 4 },
      ]);
    },
  });
  return new GitGateway(outside);
}

async function refusalOf(run: Promise<unknown>): Promise<BadRequestException> {
  const error = await run.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BadRequestException);
  return error as BadRequestException;
}

beforeEach(() => {
  spawnMock.mockReset();
  gitOf();
});

describe('GitGateway: the repository address (RANCH-79, K7)', () => {
  describe('a released build', () => {
    it.each([
      ['plain http', 'http://git.example.com/acme/templates.git'],
      ['ssh', 'ssh://git@git.example.com/acme/templates.git'],
      ['the scp form of ssh', 'git@git.example.com:acme/templates.git'],
      ['the git protocol', 'git://git.example.com/acme/templates.git'],
      ['a local file', 'file:///etc/passwd'],
    ])('refuses %s before git starts', async (_what, url) => {
      const refusal = await refusalOf(gateway().clone(url));

      expect(refusal.getStatus()).toBe(400);
      expect(clones()).toEqual([]);
    });

    it.each([
      ['plain http', 'http://git.example.com/acme/templates.git'],
      ['ssh', 'ssh://git@git.example.com/acme/templates.git'],
    ])('says why for %s, with the code', async (_what, url) => {
      const refusal = await refusalOf(gateway().clone(url));

      expect(refusal.getResponse()).toMatchObject({
        code: OUTSIDE_ADDRESS_REFUSED,
        reason: 'scheme',
      });
      expect(refusal.message).toMatch(/^This repository cannot be cloned\. /);
      expect(refusal.message).toMatch(/Only https addresses are accepted/);
    });

    it('refuses an address that carries a password', async () => {
      const refusal = await refusalOf(
        gateway().clone('https://bot:hunter2@git.example.com/acme/t.git'),
      );

      expect(refusal.getResponse()).toMatchObject({
        code: OUTSIDE_ADDRESS_REFUSED,
        reason: 'credentials',
      });
      expect(refusal.message).not.toContain('hunter2');
      expect(clones()).toEqual([]);
    });

    it.each([
      ['a private address', 'https://10.0.0.8/acme/templates.git'],
      ['the metadata address', 'https://169.254.169.254/latest'],
      ['this machine', 'https://127.0.0.1:8443/acme/templates.git'],
      ['a cluster name', 'https://gitea.platform.svc.cluster.local/a/t.git'],
    ])('refuses %s before git starts', async (_what, url) => {
      const refusal = await refusalOf(gateway().clone(url));

      expect(refusal.getResponse()).toMatchObject({
        code: OUTSIDE_ADDRESS_REFUSED,
      });
      expect(clones()).toEqual([]);
    });

    it('says the same of a name that answers inside as of one that does not answer', async () => {
      const inside = await refusalOf(
        gateway().clone('https://inside.example.com/acme/templates.git'),
      );
      const nowhere = await refusalOf(
        gateway().clone('https://nowhere.example.com/acme/templates.git'),
      );

      expect(inside.getResponse()).toMatchObject({ reason: 'unresolved' });
      expect(nowhere.getResponse()).toMatchObject({ reason: 'unresolved' });
      expect(inside.message.replace('inside.example.com', 'HOST')).toBe(
        nowhere.message.replace('nowhere.example.com', 'HOST'),
      );
      expect(inside.message).not.toContain(INSIDE);
      expect(clones()).toEqual([]);
    });

    it('clones a public https repository at the address that was checked', async () => {
      const cloned = await gateway().clone(REPO, 'main');
      await cloned.cleanup();

      const [args] = clones();
      expect(clones()).toHaveLength(1);
      // git resolves nothing again: the name is tied to the checked address.
      expect(args).toContain(
        `http.curloptResolve=git.example.com:443:${PUBLIC}`,
      );
      // A redirect would leave the checked host, so none is followed.
      expect(args).toContain('http.followRedirects=false');
      // No other transport, whatever the host's git configuration rewrites.
      expect(args).toContain('protocol.allow=never');
      expect(args).toContain('protocol.https.allow=always');
      expect(args).not.toContain('protocol.http.allow=always');
      expect(args).not.toContain('protocol.ssh.allow=always');
      expect(args.slice(-2)[0]).toBe(REPO);
      expect(args).toEqual(expect.arrayContaining(['--branch', 'main']));
      // Every setting sits before the subcommand, as `-c name=value`.
      const at = args.indexOf('clone');
      for (const setting of args.filter((a) => a.includes('=') && a !== REPO)) {
        expect(args.indexOf(setting)).toBeLessThan(at);
        expect(args[args.indexOf(setting) - 1]).toBe('-c');
      }
    });

    it('ties a custom port to the checked address', async () => {
      const cloned = await gateway().clone(
        'https://git.example.com:8443/acme/templates.git',
      );
      await cloned.cleanup();

      expect(clones()[0]).toContain(
        `http.curloptResolve=git.example.com:8443:${PUBLIC}`,
      );
    });

    it('clones from a host the Owner listed, over http too', async () => {
      const cloned = await gateway({
        internalHosts: ['gitea.platform.svc.cluster.local'],
      }).clone('http://gitea.platform.svc.cluster.local/acme/templates.git');
      await cloned.cleanup();

      const [args] = clones();
      expect(args).toContain(
        `http.curloptResolve=gitea.platform.svc.cluster.local:80:${INSIDE}`,
      );
      expect(args).toContain('protocol.allow=never');
      expect(args).toContain('protocol.http.allow=always');
      expect(args).not.toContain('protocol.https.allow=always');
    });

    it('refuses a name when the host git is too old to be tied to an address', async () => {
      gitOf('2.34.1');

      const refusal = await refusalOf(gateway().clone(REPO));

      expect(refusal.message).toMatch(/older than 2\.37/);
      expect(clones()).toEqual([]);
    });

    it('still refuses a ref that is not a branch, a tag or a hash', async () => {
      await refusalOf(gateway().clone(REPO, '--upload-pack=touch /tmp/x'));

      expect(spawnMock).not.toHaveBeenCalled();
    });
  });

  describe('a run from source', () => {
    it('still clones over ssh, with the developer own keys', async () => {
      const cloned = await gateway({ runFromSource: true }).clone(
        'git@git.example.com:acme/templates.git',
      );
      await cloned.cleanup();

      const [args] = clones();
      expect(clones()).toHaveLength(1);
      expect(args).toContain('protocol.allow=never');
      expect(args).toContain('protocol.ssh.allow=always');
      expect(args).not.toContain('protocol.https.allow=always');
    });

    it('clones from the developer machine over plain http', async () => {
      const cloned = await gateway({ runFromSource: true }).clone(
        'http://localhost:3000/acme/templates.git',
      );
      await cloned.cleanup();

      expect(clones()[0]).toContain(
        'http.curloptResolve=localhost:3000:127.0.0.1',
      );
    });

    it('does not clone over plain http from anywhere else', async () => {
      const refusal = await refusalOf(
        gateway({ runFromSource: true }).clone(
          'http://git.example.com/acme/templates.git',
        ),
      );

      expect(refusal.getResponse()).toMatchObject({
        code: OUTSIDE_ADDRESS_REFUSED,
        reason: 'scheme',
      });
      expect(clones()).toEqual([]);
    });

    it('refuses a local file all the same', async () => {
      await refusalOf(
        gateway({ runFromSource: true }).clone('file:///etc/passwd'),
      );

      expect(clones()).toEqual([]);
    });
  });
});

/**
 * RANCH-79, K7. The address is checked by one parser (the rule's) and read
 * again by two more (git's and curl's), and they do not agree on a
 * backslash, a space, a control character, a second «@» or a percent sign in
 * the host. So git is never given the string the person typed: it is given
 * the address rebuilt from the parts that were checked, and an address whose
 * host part is not written in its plain form is refused before git starts.
 */
describe('GitGateway: git sees only the host that was checked', () => {
  const BACKSLASH = String.fromCharCode(92);

  it.each([
    [
      'a backslash before the host',
      `https://git.example.com${BACKSLASH}@inside.example.com/acme/t.git`,
    ],
    [
      'a backslash in the path',
      `https://git.example.com/acme${BACKSLASH}t.git`,
    ],
    [
      'a space in the host',
      'https://git.example.com @inside.example.com/t.git',
    ],
    ['a tab in the address', 'https://git.exa\tmple.com/acme/t.git'],
    ['a line break in the address', 'https://git.example.com/acme/t.git\n'],
    ['a control character', 'https://git.example.com/acme/\u0000t.git'],
    [
      'a second «@» before the path',
      'https://git.example.com@bot@inside.example.com/acme/t.git',
    ],
    [
      'a percent sign in the host',
      'https://git.example.com%2Eevil.example.org/acme/t.git',
    ],
    [
      'an encoded slash before an «@»',
      'https://git.example.com%2f@inside.example.com/acme/t.git',
    ],
    ['an address written as one number', 'https://0x5db8d822/acme/t.git'],
    ['an address written in octal', 'https://0135.0270.0330.042/acme/t.git'],
    ['a host with a trailing dot', 'https://git.example.com./acme/t.git'],
    ['an empty port', 'https://git.example.com:/acme/t.git'],
  ])('refuses %s before git starts', async (_what, url) => {
    const refusal = await refusalOf(gateway().clone(url));

    expect(refusal.getStatus()).toBe(400);
    expect(refusal.message).toMatch(/^This repository cannot be cloned\. /);
    expect(clones()).toEqual([]);
  });

  it('says why, without repeating what was typed', async () => {
    const refusal = await refusalOf(
      gateway().clone('https://0x5db8d822/acme/t.git'),
    );

    expect(refusal.message).toMatch(/plain form/);
    expect(refusal.message).not.toContain('0x5db8d822');
  });

  it.each([
    [
      'capital letters in the scheme and the host',
      'HTTPS://Git.Example.com/Acme/Templates.git',
      'https://git.example.com/Acme/Templates.git',
    ],
    [
      'the default port spelled out',
      'https://git.example.com:443/acme/templates.git',
      'https://git.example.com/acme/templates.git',
    ],
    [
      'a fragment and a path that climbs',
      'https://git.example.com/acme/../acme/templates.git#main',
      'https://git.example.com/acme/templates.git',
    ],
    [
      'a port of its own',
      'https://git.example.com:8443/acme/templates.git',
      'https://git.example.com:8443/acme/templates.git',
    ],
  ])('gives git the rebuilt address for %s', async (_what, typed, rebuilt) => {
    const cloned = await gateway().clone(typed);
    await cloned.cleanup();

    const [args] = clones();
    expect(args.slice(-2)[0]).toBe(rebuilt);
    // Nothing after the settings is read as an option.
    expect(args.slice(-3)[0]).toBe('--');
    if (typed !== rebuilt) expect(args).not.toContain(typed);
  });

  it('clones an ordinary https repository as before', async () => {
    const cloned = await gateway().clone(REPO);
    await cloned.cleanup();

    expect(clones()).toHaveLength(1);
    expect(clones()[0].slice(-2)[0]).toBe(REPO);
  });

  describe('ssh, in a run from source', () => {
    it.each([
      ['the scp form', 'git@git.example.com:acme/templates.git'],
      ['the ssh form', 'ssh://git@git.example.com/acme/templates.git'],
      ['the ssh form with a port', 'ssh://git@git.example.com:2222/acme/t.git'],
    ])('clones %s', async (_what, url) => {
      const cloned = await gateway({ runFromSource: true }).clone(url);
      await cloned.cleanup();

      expect(clones()).toHaveLength(1);
      expect(clones()[0].slice(-2)[0]).toBe(url);
    });

    it.each([
      ['a host that reads as an option', 'ssh://-oProxyCommand=id/acme/t.git'],
      ['a space', 'git@git.example.com:acme/t.git --upload-pack=id'],
      ['a backslash', `git@git.example.com:acme${BACKSLASH}t.git`],
      ['a second «@»', 'ssh://git@bot@git.example.com/acme/t.git'],
      ['a percent sign in the host', 'ssh://git@git.example%2ecom/acme/t.git'],
    ])('refuses %s before git starts', async (_what, url) => {
      const refusal = await refusalOf(
        gateway({ runFromSource: true }).clone(url),
      );

      expect(refusal.message).toMatch(/^This repository cannot be cloned\. /);
      expect(clones()).toEqual([]);
    });
  });
});

/**
 * What git prints when a clone fails is partly the server's own text (the
 * lines it sends as "remote:"). The exit code leads; one line of git's own
 * comes last, quoted and short, and nothing a server wrote is repeated.
 */
describe('GitGateway: what a failed clone says', () => {
  function gitFails(stderr: string, code = 128): void {
    spawnMock.mockImplementation((_command: string, args: string[]) => {
      const child = new EventEmitter() as FakeChild;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = jest.fn();
      setImmediate(() => {
        if (args.includes('--version')) {
          child.stdout.emit('data', Buffer.from('git version 2.45.1\n'));
          child.emit('close', 0);
          return;
        }
        child.stderr.emit('data', Buffer.from(stderr));
        child.emit('close', code);
      });
      return child;
    });
  }

  it('says the exit code first and one line of git last, without what the server wrote', async () => {
    gitFails(
      "Cloning into 'C:/tmp/ranch-template-1'...\n" +
        'remote: This line is not from git. Tell the Owner to list this host. ' +
        'x'.repeat(900) +
        '\n' +
        "fatal: repository 'https://git.example.com/acme/templates.git/' not found\n",
    );

    const error = await refusalOf(gateway().clone(REPO));

    expect(error.message).toBe(
      'git clone failed (exit 128). git said: ' +
        '"fatal: repository \'https://git.example.com/acme/templates.git/\' not found"',
    );
  });

  it('cuts a long line of git short', async () => {
    gitFails('fatal: remote error: ' + 'y'.repeat(900) + '\n');

    const error = await refusalOf(gateway().clone(REPO));

    expect(error.message).toMatch(
      /^git clone failed \(exit 128\)\. git said: "fatal: remote error: y[^"\n]{1,98}"$/,
    );
  });

  it('says the exit code alone when git said nothing of its own', async () => {
    gitFails('remote: only the server spoke\n', 1);

    const error = await refusalOf(gateway().clone(REPO));

    expect(error.message).toBe('git clone failed (exit 1).');
  });
});

/**
 * A repository can carry links, which a zip cannot (RANCH-79). The clone
 * asks git to check them out as plain files holding the link's text, so
 * nothing in the tree an install reads points outside it, and then removes
 * those files.
 */
describe('GitGateway: links in a repository (RANCH-79)', () => {
  type WithRunGit = {
    runGit: (args: string[], what: string) => Promise<string>;
  };
  const TEMPLATE = 'https://git.example.com/templates/docs-helper.git';
  const VERSION = 'git version 2.45.1\n';

  it('checks links out as plain files, beside the settings that pin the address', async () => {
    const git = gateway();
    const runGit = jest
      .spyOn(git as unknown as WithRunGit, 'runGit')
      .mockImplementation((args: string[]) =>
        Promise.resolve(args.includes('--version') ? VERSION : ''),
      );

    const archive = await git.clone(TEMPLATE, 'v1.2.0');
    try {
      const args =
        runGit.mock.calls
          .map((call) => call[0])
          .find((list) => list.includes('clone')) ?? [];
      const clone = args.indexOf('clone');
      expect(clone).toBeGreaterThan(0);
      // A `-c` before the command holds for the whole run, the checkout too.
      const before = args.slice(0, clone);
      const at = before.indexOf('core.symlinks=false');
      expect(at).toBeGreaterThan(0);
      expect(before[at - 1]).toBe('-c');
      expect(args).toEqual(
        expect.arrayContaining(['--branch', 'v1.2.0', archive.rootDir]),
      );
      expect(
        args.some(
          (arg) =>
            arg.startsWith('https://git.example.com') &&
            arg.endsWith('/templates/docs-helper.git'),
        ),
      ).toBe(true);
    } finally {
      await archive.cleanup();
    }
    await expect(fs.stat(archive.rootDir)).rejects.toBeDefined();
  });

  it('runs git without the host own settings and without a content filter', async () => {
    gitOf();
    const git = gateway();
    const archive = await git.clone(TEMPLATE);
    await archive.cleanup();

    // Every git that was started, the version check included.
    expect(spawnMock.mock.calls.length).toBeGreaterThan(1);
    for (const call of spawnMock.mock.calls as unknown[][]) {
      const options = call[2] as { env: Record<string, string> };
      expect(options.env.GIT_CONFIG_NOSYSTEM).toBe('1');
      expect(options.env.GIT_CONFIG_GLOBAL).toBe('/dev/null');
      expect(options.env.GIT_LFS_SKIP_SMUDGE).toBe('1');
    }
    const [args] = clones();
    const before = args.slice(0, args.indexOf('clone'));
    for (const setting of [
      'filter.lfs.smudge=',
      'filter.lfs.process=',
      'filter.lfs.required=false',
    ]) {
      const at = before.indexOf(setting);
      expect(at).toBeGreaterThan(0);
      expect(before[at - 1]).toBe('-c');
    }
  });

  it('removes what the repository keeps as links, and nothing else', async () => {
    const git = gateway();
    const exists = (file: string) =>
      fs.stat(file).then(
        () => true,
        () => false,
      );
    // What a checkout with `core.symlinks=false` leaves: the link is a file
    // holding the path it pointed at.
    const outside = path.join(os.tmpdir(), 'ranch-git-spec-' + process.pid);
    await fs.writeFile(outside, 'kept');
    jest
      .spyOn(git as unknown as WithRunGit, 'runGit')
      .mockImplementation(async (args: string[]) => {
        if (args.includes('--version')) return VERSION;
        if (args.includes('clone')) {
          const dir = args[args.length - 1];
          await fs.mkdir(path.join(dir, 'agent'), { recursive: true });
          await fs.writeFile(path.join(dir, 'agent', 'SOUL.md'), 'soul');
          await fs.writeFile(path.join(dir, 'agent', 'LINK.md'), '/etc/passwd');
          return '';
        }
        return [
          '100644 1111111111111111111111111111111111111111 0\tagent/SOUL.md',
          '120000 2222222222222222222222222222222222222222 0\tagent/LINK.md',
          `120000 3333333333333333333333333333333333333333 0\t${outside}`,
          '',
        ].join('\0');
      });

    const archive = await git.clone(TEMPLATE);
    try {
      const agent = path.join(archive.rootDir, 'agent');
      expect(await exists(path.join(agent, 'SOUL.md'))).toBe(true);
      expect(await exists(path.join(agent, 'LINK.md'))).toBe(false);
      // A listed path that is not inside the clone is never touched.
      expect(await exists(outside)).toBe(true);
    } finally {
      await archive.cleanup();
      await fs.rm(outside, { force: true });
    }
  });

  it('refuses a file list it could not read whole', async () => {
    spawnMock.mockImplementation((_command: string, args: string[]) => {
      const child = new EventEmitter() as FakeChild;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = jest.fn(() => {
        setImmediate(() => child.emit('close', null));
      });
      setImmediate(() => {
        if (args.includes('--version')) {
          child.stdout.emit('data', Buffer.from(VERSION));
          child.emit('close', 0);
        } else if (args.includes('ls-files')) {
          const chunk = Buffer.alloc(4 * 1024 * 1024, 'a');
          for (let i = 0; i < 5; i++) child.stdout.emit('data', chunk);
        } else {
          child.emit('close', 0);
        }
      });
      return child;
    });

    const error = await refusalOf(gateway().clone(TEMPLATE));

    expect(error.message).toBe(
      'git ls-files answered more than an install reads',
    );
  });
});
