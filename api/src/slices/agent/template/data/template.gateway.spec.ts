import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '#/setup/prisma/prisma.service';
import type { ISettingGateway } from '#/setting/domain';
import { TemplateGateway } from './template.gateway';
import { TemplateMapper } from './template.mapper';

/**
 * The template table and the storage prefix that goes with a row
 * (RANCH-79): a row is not created under an id that is not one path
 * segment, and deleting a row that already has such an id removes the row
 * and touches no stored file, because `templates/<id>/` would be a folder
 * inside another template.
 */
interface ISendCmd {
  constructor: { name: string };
  input: Record<string, unknown>;
}

function build() {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  const send = jest.fn((cmd: ISendCmd) => {
    sent.push({ name: cmd.constructor.name, input: cmd.input });
    return Promise.resolve({ Contents: [] });
  });
  const template = {
    create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({
        ...data,
        skills: [],
        mcpServers: [],
        createdAt: new Date(0),
        updatedAt: new Date(0),
      }),
    ),
    delete: jest.fn().mockResolvedValue({}),
  };
  const gateway = new TemplateGateway(
    { template } as unknown as PrismaService,
    new TemplateMapper(),
    {} as unknown as ISettingGateway,
  );
  jest
    .spyOn(
      gateway as unknown as { tryConnectS3: () => Promise<unknown> },
      'tryConnectS3',
    )
    .mockResolvedValue({ client: { send }, bucket: 'b' });
  return { gateway, template, sent };
}

const NESTED_IDS = ['support/skills', '../support', '..', '.support', ''];

const row = (id: string) => ({
  id,
  name: 'Docs Helper',
  description: 'Answers from the documentation.',
  image: 'registry.example.com/runtime:1',
});

describe('TemplateGateway: a row and its files under an id of one path segment', () => {
  it.each(NESTED_IDS)('creates no row under %p', async (id) => {
    const { gateway, template } = build();
    const err: unknown = await gateway.createWithId(row(id)).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BadRequestException);
    expect(
      ((err as BadRequestException).getResponse() as { code?: string }).code,
    ).toBe('TEMPLATE_ID_SHAPE');
    expect(template.create).not.toHaveBeenCalled();
  });

  it('creates a row under a plain id', async () => {
    const { gateway, template } = build();
    await expect(gateway.createWithId(row('docs-helper'))).resolves.toEqual(
      expect.objectContaining({ id: 'docs-helper' }),
    );
    expect(template.create).toHaveBeenCalledTimes(1);
  });

  it.each(NESTED_IDS)(
    'deletes the row %p and no stored file: the prefix would be inside another template',
    async (id) => {
      const { gateway, template, sent } = build();
      await expect(gateway.delete(id)).resolves.toBeUndefined();
      expect(template.delete).toHaveBeenCalledWith({ where: { id } });
      expect(sent).toEqual([]);
    },
  );

  it('deletes a plain id with the files under its own prefix', async () => {
    const { gateway, template, sent } = build();
    await gateway.delete('support');
    expect(template.delete).toHaveBeenCalledWith({ where: { id: 'support' } });
    expect(sent.map((cmd) => cmd.input.Prefix)).toEqual(['templates/support/']);
  });
});
