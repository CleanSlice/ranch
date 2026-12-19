import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ISettingGateway } from '#/setting/domain';
import { SECRET_STORE_REFUSAL } from '#/agent/file/domain/secretStorePaths';
import { S3TemplateFileGateway } from './templateFile.gateway';

/**
 * A template's files live under `templates/<id>/`, and that prefix is copied
 * into every agent made from the template. Two rules are kept here because
 * every route, tool and install writes through this gateway (RANCH-79): no
 * key is built from an id that is not one path segment, and nothing is
 * written on a path that is a secret store in an agent's workspace.
 */
interface ISendCmd {
  constructor: { name: string };
  input: Record<string, unknown>;
}

function buildGateway(stored: string[] = []) {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  const send = jest.fn((cmd: ISendCmd) => {
    const name = cmd.constructor.name;
    sent.push({ name, input: cmd.input });
    if (name === 'ListObjectsV2Command') {
      const prefix = cmd.input.Prefix as string;
      return Promise.resolve({
        Contents: stored
          .filter((key) => key.startsWith(prefix))
          .map((Key) => ({ Key, Size: 1, LastModified: new Date(0) })),
      });
    }
    if (name === 'HeadObjectCommand') {
      return Promise.resolve({ ContentLength: 2, LastModified: new Date(0) });
    }
    if (name === 'GetObjectCommand') {
      return Promise.resolve({
        Body: { transformToString: () => Promise.resolve('{}') },
      });
    }
    return Promise.resolve({});
  });

  const gateway = new S3TemplateFileGateway({} as unknown as ISettingGateway);
  jest
    .spyOn(gateway as unknown as { connect: () => Promise<unknown> }, 'connect')
    .mockResolvedValue({ client: { send }, bucket: 'b' });
  const written = () =>
    sent
      .filter((cmd) => cmd.name === 'PutObjectCommand')
      .map((cmd) => cmd.input.Key as string);
  return { gateway, sent, written };
}

const codeOf = (err: unknown): unknown => {
  const body = (err as BadRequestException).getResponse();
  return typeof body === 'string'
    ? undefined
    : (body as { code?: unknown }).code;
};

const NESTED_IDS = [
  'support/skills',
  'support\\skills',
  '../support',
  '..',
  '.support',
  '',
  'a'.repeat(65),
];

describe('S3TemplateFileGateway: no storage key from an id that is not one segment', () => {
  const buffer = Buffer.from('x');

  it.each(NESTED_IDS)(
    'refuses every call for %p and sends nothing',
    async (id) => {
      const { gateway, sent } = buildGateway([
        'templates/support/SOUL.md',
        'templates/support/skills/x/SKILL.md',
      ]);
      const calls: (() => Promise<unknown>)[] = [
        () => gateway.list(id),
        () => gateway.read(id, 'SOUL.md'),
        () => gateway.save(id, 'SOUL.md', 'text'),
        () => gateway.uploadMany(id, [{ path: 'SOUL.md', buffer }]),
        () => gateway.wipe(id),
      ];
      for (const call of calls) {
        const err: unknown = await call().then(
          () => null,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(BadRequestException);
        expect(codeOf(err)).toBe('TEMPLATE_ID_SHAPE');
      }
      expect(sent).toEqual([]);
    },
  );

  it('keeps one template out of another: wiping "support" names its own prefix only', async () => {
    const { gateway, sent } = buildGateway();
    await gateway.wipe('support');
    expect(sent.map((cmd) => cmd.input.Prefix)).toEqual(['templates/support/']);
  });

  it('writes a plain id where it always did', async () => {
    const { gateway, written } = buildGateway();
    await gateway.save('template-1', 'SOUL.md', 'text');
    await gateway.uploadMany('docs_helper.v2', [{ path: 'a/b.md', buffer }]);
    expect(written()).toEqual([
      'templates/template-1/SOUL.md',
      'templates/docs_helper.v2/a/b.md',
    ]);
  });
});

// What a template holds under these paths lands, at the same paths, in the
// workspace of every agent made from it: its secrets, its bot token, its
// people's browser sessions (`agent/file/domain/secretStorePaths.ts`).
const SECRET_STORE_SPELLINGS = [
  'data/secrets/agent.json',
  'data/secrets/users/u1.json',
  'data/channels/telegram.json',
  'data/channels.json',
  'browser-state/u1/state.json',
  'Data/Secrets/agent.json',
  'data//secrets/agent.json',
  'data/%73ecrets/agent.json',
  'BROWSER-STATE/u1/state.json',
];

describe('S3TemplateFileGateway: nothing is written on a secret-store path', () => {
  const buffer = Buffer.from('{}');

  it.each(SECRET_STORE_SPELLINGS)('save refuses %s', async (path) => {
    const { gateway, sent } = buildGateway();
    await expect(gateway.save('t1', path, '{}')).rejects.toMatchObject({
      status: 403,
      message: SECRET_STORE_REFUSAL,
    });
    expect(sent).toEqual([]);
  });

  it.each(SECRET_STORE_SPELLINGS)('uploadMany refuses %s', async (path) => {
    const { gateway, sent } = buildGateway();
    await expect(
      gateway.uploadMany('t1', [{ path, buffer }]),
    ).rejects.toMatchObject({ status: 403, message: SECRET_STORE_REFUSAL });
    expect(sent).toEqual([]);
  });

  it('uploadMany writes none of a set that holds one', async () => {
    const { gateway, written } = buildGateway();
    await expect(
      gateway.uploadMany('t1', [
        { path: 'SOUL.md', buffer },
        { path: 'data/secrets/agent.json', buffer },
        { path: 'skills/faq/SKILL.md', buffer },
      ]),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(written()).toEqual([]);
  });

  it('checkUploads says the same before anything is sent, so a caller can ask before it wipes', () => {
    const { gateway, sent } = buildGateway();
    expect(() =>
      gateway.checkUploads([
        { path: 'SOUL.md', buffer },
        { path: 'browser-state/u1/state.json', buffer },
      ]),
    ).toThrow(SECRET_STORE_REFUSAL);
    expect(() =>
      gateway.checkUploads([{ path: '../SOUL.md', buffer }]),
    ).toThrow(BadRequestException);
    expect(() =>
      gateway.checkUploads([{ path: 'SOUL.md', buffer }]),
    ).not.toThrow();
    expect(sent).toEqual([]);
  });

  it('still writes what only looks alike', async () => {
    const { gateway, written } = buildGateway();
    await gateway.save('t1', 'data/secrets.md', 'notes');
    await gateway.save('t1', 'skills/data/secrets/README.md', 'notes');
    await gateway.uploadMany('t1', [
      { path: 'data/seed.json', buffer },
      { path: 'browser-state.md', buffer },
    ]);
    expect(written()).toEqual([
      'templates/t1/data/secrets.md',
      'templates/t1/skills/data/secrets/README.md',
      'templates/t1/data/seed.json',
      'templates/t1/browser-state.md',
    ]);
  });
});
