import { EventEmitter } from 'events';
import * as childProcess from 'child_process';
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
