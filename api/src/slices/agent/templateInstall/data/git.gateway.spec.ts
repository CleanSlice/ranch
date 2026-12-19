import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { GitGateway } from './git.gateway';

/**
 * A repository can carry links, which a zip cannot (RANCH-79). The clone
 * asks git to check them out as plain files holding the link's text, so
 * nothing in the tree an install reads points outside it.
 */
describe('GitGateway.clone', () => {
  it('checks links out as plain files', async () => {
    const gateway = new GitGateway();
    const runGit = jest
      .spyOn(
        gateway as unknown as { runGit: (args: string[]) => Promise<string> },
        'runGit',
      )
      .mockResolvedValue('');

    const archive = await gateway.clone(
      'https://git.example.com/templates/docs-helper.git',
      'v1.2.0',
    );
    try {
      const args = runGit.mock.calls[0][0];
      const clone = args.indexOf('clone');
      expect(clone).toBeGreaterThan(0);
      // A `-c` before the command holds for the whole run, the checkout too.
      expect(args.slice(0, clone)).toEqual(['-c', 'core.symlinks=false']);
      expect(args).toEqual(
        expect.arrayContaining([
          '--branch',
          'v1.2.0',
          'https://git.example.com/templates/docs-helper.git',
          archive.rootDir,
        ]),
      );
    } finally {
      await archive.cleanup();
    }
    await expect(fs.stat(archive.rootDir)).rejects.toBeDefined();
  });

  it('removes what the repository keeps as links, and nothing else', async () => {
    const gateway = new GitGateway();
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
      .spyOn(
        gateway as unknown as { runGit: (args: string[]) => Promise<string> },
        'runGit',
      )
      .mockImplementation(async (args: string[]) => {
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

    const archive = await gateway.clone(
      'https://git.example.com/templates/docs-helper.git',
    );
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
});
