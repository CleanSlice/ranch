import { BadRequestException } from '@nestjs/common';
import { ISettingGateway } from '#/setting/domain';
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
