import { BadRequestException, NotFoundException } from '@nestjs/common';
import { IdentityController } from './identity.controller';
import {
  adminBlocksOf,
  isIdentityFile,
  personView,
  withPersonEdit,
} from './domain/identityFiles';

/**
 * RANCH-71: the person who manages an agent edits its SOUL.md, USER.md and
 * HEARTBEAT.md from the user console; what an administrator wrote for
 * administrators only is neither shown to them nor lost.
 */
const BLOCK =
  '<!-- admin-only -->\nEscalate to the team.\n<!-- /admin-only -->';

describe('identity files', () => {
  it('are the three, and nothing else', () => {
    expect(['SOUL.md', 'USER.md', 'HEARTBEAT.md'].every(isIdentityFile)).toBe(
      true,
    );
    for (const other of [
      'MEMORY.md',
      'agent.config.json',
      'skills/x/SKILL.md',
      '../SOUL.md',
    ]) {
      expect(isIdentityFile(other)).toBe(false);
    }
  });

  it('show the person the text without its administrators’ blocks', () => {
    const stored = `# Bakery helper\n\n${BLOCK}\n\n\nBe warm.\n`;
    expect(personView(stored)).toBe('# Bakery helper\n\nBe warm.');
    expect(adminBlocksOf(stored)).toEqual([BLOCK]);
  });

  it('keep those blocks, first, when the person saves', () => {
    const stored = `Old text.\n\n${BLOCK}\n`;
    expect(withPersonEdit(stored, 'New text.\r\n')).toBe(
      `${BLOCK}\n\nNew text.\n`,
    );
    expect(withPersonEdit('Old.', '  Only mine.  ')).toBe('Only mine.\n');
    expect(withPersonEdit('', '   ')).toBe('');
  });

  it('refuse a text that carries an admin-only marker of its own', () => {
    expect(withPersonEdit('', 'Hi <!-- admin-only --> hidden')).toBeNull();
    expect(
      withPersonEdit(BLOCK, 'close it early <!-- /admin-only -->'),
    ).toBeNull();
  });
});

describe('IdentityController', () => {
  function bed(files: Record<string, string>) {
    const saved: Record<string, string> = {};
    const store = {
      curatedLimits: jest
        .fn()
        .mockResolvedValue({ 'SOUL.md': 1000, 'USER.md': 500 }),
      read: jest.fn((_: string, name: string) => {
        const content = saved[name] ?? files[name];
        return content === undefined
          ? Promise.reject(new NotFoundException('File not found'))
          : Promise.resolve({
              content,
              updatedAt: new Date('2026-12-11T10:00:00Z'),
            });
      }),
      save: jest.fn((_: string, name: string, content: string) => {
        saved[name] = content;
        return Promise.resolve();
      }),
    };
    return { controller: new IdentityController(store as never), store, saved };
  }
  const req = { user: { sub: 'u-1' } } as never;

  it('lists the three files, as the person may see them', async () => {
    const { controller } = bed({ 'SOUL.md': `${BLOCK}\n\nBe warm.` });
    const files = await controller.list('a1');
    expect(
      files.map((f) => [f.name, f.content, f.limit, f.updatedAt !== null]),
    ).toEqual([
      ['SOUL.md', 'Be warm.', 1000, true],
      ['USER.md', '', 500, false],
      ['HEARTBEAT.md', '', null, false],
    ]);
    expect(files[0].reserved).toBe(BLOCK.length);
  });

  it('saves the person’s text under the administrators’ blocks', async () => {
    const { controller, store, saved } = bed({ 'SOUL.md': `Old.\n\n${BLOCK}` });
    const view = await controller.save(
      'a1',
      'SOUL.md',
      { content: 'Be brief.' },
      req,
    );
    expect(saved['SOUL.md']).toBe(`${BLOCK}\n\nBe brief.\n`);
    expect(view.content).toBe('Be brief.');
    expect(store.save).toHaveBeenCalledWith(
      'a1',
      'SOUL.md',
      `${BLOCK}\n\nBe brief.\n`,
      {
        ifUnmodifiedSince: undefined,
      },
    );
  });

  it('answers 404 for any other file, and 400 for an admin-only marker', async () => {
    const { controller, store } = bed({});
    await expect(
      controller.save('a1', 'agent.config.json', { content: '{}' }, req),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.save(
        'a1',
        'USER.md',
        { content: '<!-- admin-only -->x' },
        req,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(store.save).not.toHaveBeenCalled();
  });

  it('refuses an agent’s own token', async () => {
    const { controller } = bed({});
    await expect(
      controller.save('a1', 'SOUL.md', { content: 'x' }, {
        user: { sub: 'agent:a1' },
      } as never),
    ).rejects.toThrow();
  });
});
