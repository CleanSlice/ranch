import * as fs from 'fs/promises';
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
        gateway as unknown as { runGit: (args: string[]) => Promise<void> },
        'runGit',
      )
      .mockResolvedValue(undefined);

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
});
