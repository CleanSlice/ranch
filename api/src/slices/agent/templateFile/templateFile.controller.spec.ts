import { ForbiddenException } from '@nestjs/common';
import type { ITemplateGateway } from '#/agent/template/domain';
import type { ISettingGateway } from '#/setting/domain';
import { SECRET_STORE_REFUSAL } from '#/agent/file/domain/secretStorePaths';
import { S3TemplateFileGateway } from './data/templateFile.gateway';
import { TemplateFileController } from './templateFile.controller';

/**
 * `POST /templates/:id/files/upload` replaces a template's files: it wipes
 * the prefix and writes the uploaded folder. A folder that is refused must
 * leave the template as it was (RANCH-79): the paths are checked before the
 * wipe, not by the write that follows it.
 *
 * The gateway is the real one over a stand-in for the storage client.
 */
interface ISendCmd {
  constructor: { name: string };
  input: Record<string, unknown>;
}

function build(stored: string[]) {
  const keys = new Set(stored);
  const send = jest.fn((cmd: ISendCmd) => {
    const name = cmd.constructor.name;
    const input = cmd.input;
    if (name === 'ListObjectsV2Command') {
      const prefix = input.Prefix as string;
      return Promise.resolve({
        Contents: [...keys]
          .filter((key) => key.startsWith(prefix))
          .map((Key) => ({ Key, Size: 1, LastModified: new Date(0) })),
      });
    }
    if (name === 'DeleteObjectsCommand') {
      const objects = (input.Delete as { Objects: { Key: string }[] }).Objects;
      for (const { Key } of objects) keys.delete(Key);
    }
    if (name === 'PutObjectCommand') keys.add(input.Key as string);
    return Promise.resolve({});
  });
  const gateway = new S3TemplateFileGateway({} as unknown as ISettingGateway);
  jest
    .spyOn(gateway as unknown as { connect: () => Promise<unknown> }, 'connect')
    .mockResolvedValue({ client: { send }, bucket: 'b' });
  const templates = {
    findById: jest.fn().mockResolvedValue({ id: 't1', name: 'Docs Helper' }),
    touch: jest.fn().mockResolvedValue({}),
  };
  const controller = new TemplateFileController(
    templates as unknown as ITemplateGateway,
    gateway,
  );
  return { controller, templates, keys: () => [...keys].sort() };
}

const file = (originalname: string) => ({
  fieldname: 'files',
  originalname,
  mimetype: 'text/markdown',
  size: 2,
  buffer: Buffer.from('hi'),
});

describe('POST /templates/:id/files/upload', () => {
  const STORED = ['templates/t1/SOUL.md', 'templates/t1/skills/faq/SKILL.md'];

  it.each([
    ['a secret store', 'data/secrets/agent.json'],
    ['saved browser sessions', 'browser-state/u1/state.json'],
    ['the channel settings', 'data/channels.json'],
  ])(
    'refuses a folder that holds %s, and the template keeps its files',
    async (_what, path) => {
      const { controller, templates, keys } = build(STORED);

      const err: unknown = await controller
        .upload('t1', [file('SOUL.md'), file('x')], ['SOUL.md', path])
        .then(
          () => null,
          (e: unknown) => e,
        );

      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).message).toBe(SECRET_STORE_REFUSAL);
      expect(keys()).toEqual(STORED);
      expect(templates.touch).not.toHaveBeenCalled();
    },
  );

  it('refuses a folder with a path that climbs out, and the template keeps its files', async () => {
    const { controller, keys } = build(STORED);
    await expect(
      controller.upload('t1', [file('x')], ['../t2/SOUL.md']),
    ).rejects.toMatchObject({ status: 400 });
    expect(keys()).toEqual(STORED);
  });

  it('replaces the files with a folder that holds none', async () => {
    const { controller, templates, keys } = build(STORED);
    await controller.upload(
      't1',
      [file('a'), file('b')],
      ['SOUL.md', 'data/seed.json'],
    );
    expect(keys()).toEqual([
      'templates/t1/SOUL.md',
      'templates/t1/data/seed.json',
    ]);
    expect(templates.touch).toHaveBeenCalledWith('t1');
  });
});

describe('PUT /templates/:id/files/content', () => {
  it('refuses a secret-store path and writes nothing', async () => {
    const { controller, templates, keys } = build([]);
    await expect(
      controller.save('t1', 'data/secrets/agent.json', { content: '{}' }),
    ).rejects.toMatchObject({ status: 403, message: SECRET_STORE_REFUSAL });
    expect(keys()).toEqual([]);
    expect(templates.touch).not.toHaveBeenCalled();
  });
});
