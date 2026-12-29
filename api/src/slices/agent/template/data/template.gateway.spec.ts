import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '#/setup/prisma/prisma.service';
import type { ISettingGateway } from '#/setting/domain';
import type { IUpdateTemplateData } from '../domain';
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

interface IStoredRow {
  id: string;
  name: string;
  manifestJson: Record<string, unknown> | null;
  sourceUrl: string | null;
  updatedAt: Date;
}

/** A template table that keeps what an update writes, as the real one does. */
function buildOver(rows: IStoredRow[]) {
  const table = rows.map((r) => ({ ...r }));
  const template = {
    findMany: jest.fn(() => Promise.resolve(table.map((r) => ({ ...r })))),
    update: jest.fn(
      ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<IStoredRow>;
      }) => {
        const found = table.find((r) => r.id === where.id);
        if (found) Object.assign(found, data);
        return Promise.resolve({ id: where.id });
      },
    ),
  };
  const gateway = new TemplateGateway(
    { template } as unknown as PrismaService,
    new TemplateMapper(),
    {} as unknown as ISettingGateway,
  );
  return { gateway, template, table };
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

  // A leading dot is refused for a new id and is still one segment: such a
  // row keeps its own prefix, which `templateId.spec.ts` holds.
  it.each(NESTED_IDS.filter((id) => id !== '.support'))(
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

/**
 * What a start says about the rows stored before a read withheld anything
 * (RANCH-79): a row that holds a credential its manifest or its address
 * spelled out is named, and no row is written to.
 */
describe('TemplateGateway.findHoldingCredential', () => {
  const LITERAL = 'sk-live-do-not-leak-me';
  const STORED_AT = new Date('2026-03-04T05:06:07.000Z');

  const manifest = (mcp: unknown[], extra: Record<string, unknown> = {}) => ({
    apiVersion: 'ranch/v1',
    kind: 'AgentTemplate',
    metadata: { id: 'docs-helper', name: 'Docs Helper', version: '1.0.0' },
    files: { agent: '.agent' },
    mcp,
    ...extra,
  });

  const stored = (over: Partial<IStoredRow>): IStoredRow => ({
    id: 'docs-helper',
    name: 'Docs Helper',
    manifestJson: null,
    sourceUrl: null,
    updatedAt: STORED_AT,
    ...over,
  });

  it('names a template whose stored manifest holds a literal', async () => {
    const { gateway } = buildOver([
      stored({
        manifestJson: manifest([
          { id: 'mcp-tools', authType: 'bearer', authValue: LITERAL },
          { id: 'mcp-other', authValue: '$secret:MCP_OTHER_AUTH' },
        ]),
      }),
    ]);

    await expect(gateway.findHoldingCredential()).resolves.toEqual([
      { id: 'docs-helper', name: 'Docs Helper' },
    ]);
  });

  it('names one for any other secret-named field a manifest holds', async () => {
    const { gateway } = buildOver([
      stored({
        manifestJson: manifest(
          [{ id: 'mcp-tools', config: { token: LITERAL, region: 'eu' } }],
          { permissions: { apiKey: LITERAL, network: ['example.com'] } },
        ),
      }),
    ]);

    await expect(gateway.findHoldingCredential()).resolves.toHaveLength(1);
  });

  it('names one whose stored address holds what a repository was cloned with', async () => {
    const { gateway } = buildOver([
      stored({
        sourceUrl: `https://deploy:${LITERAL}@git.example.com/templates/docs-helper.git`,
      }),
    ]);

    await expect(gateway.findHoldingCredential()).resolves.toEqual([
      { id: 'docs-helper', name: 'Docs Helper' },
    ]);
  });

  it('answers a name and an id and nothing of what the row holds', async () => {
    const { gateway } = buildOver([
      stored({
        sourceUrl: `https://${LITERAL}@git.example.com/templates/docs-helper.git`,
        manifestJson: manifest([{ id: 'mcp-tools', authValue: LITERAL }]),
      }),
    ]);

    const named = await gateway.findHoldingCredential();
    expect(JSON.stringify(named)).not.toContain(LITERAL);
    expect(Object.keys(named[0]).sort()).toEqual(['id', 'name']);
  });

  it('does not name a row that holds no credential', async () => {
    const { gateway } = buildOver([
      stored({ id: 'plain' }),
      stored({
        id: 'bakery',
        name: 'Bakery',
        sourceUrl: 'https://git.example.com/templates/bakery.git',
        manifestJson: manifest([
          // No credential at all, a reference, an empty one: nothing a read
          // withholds.
          { id: 'mcp-open', url: 'https://open.example.com/mcp' },
          { id: 'mcp-tools', authValue: '$secret:MCP_TOOLS_AUTH' },
          { id: 'mcp-empty', authValue: '' },
        ]),
      }),
      stored({
        id: 'ssh',
        sourceUrl: 'git@git.example.com:templates/docs-helper.git',
      }),
    ]);

    await expect(gateway.findHoldingCredential()).resolves.toEqual([]);
  });

  it('writes nothing: the row is as it was stored, and is named again at the next start', async () => {
    const row = stored({
      sourceUrl: `https://${LITERAL}@git.example.com/templates/docs-helper.git`,
      manifestJson: manifest([
        { id: 'mcp-tools', authType: 'bearer', authValue: LITERAL },
        { id: 'mcp-open', url: 'https://open.example.com/mcp' },
      ]),
    });
    const before = JSON.stringify(row);
    const { gateway, template, table } = buildOver([row]);

    await expect(gateway.findHoldingCredential()).resolves.toHaveLength(1);
    await expect(gateway.findHoldingCredential()).resolves.toHaveLength(1);
    expect(template.update).not.toHaveBeenCalled();
    expect(JSON.stringify(table[0])).toBe(before);
  });
});

describe('TemplateGateway.update: the texts of a template (RANCH-117)', () => {
  const written = async (data: IUpdateTemplateData) => {
    const { gateway, template } = buildOver([]);
    await gateway.update('docs-helper', data);
    return template.update.mock.calls[0][0].data;
  };

  it('writes what it was given', async () => {
    const texts: IUpdateTemplateData = {
      description: 'Answers from the documentation.',
      useCase: 'documents',
      longDescription: 'First line.\nSecond line.',
      needs: ['A knowledge base with your documents.'],
    };
    expect(await written(texts)).toEqual(texts);
  });

  it('clears a use case with null', async () => {
    expect(await written({ useCase: null })).toEqual({ useCase: null });
  });

  it.each(['', null])('clears the descriptions with %p', async (empty) => {
    expect(
      await written({ description: empty, longDescription: empty }),
    ).toEqual({ description: '', longDescription: '' });
  });

  it.each([[[]], [null]])('clears the lists with %p', async (empty) => {
    expect(await written({ needs: empty, exampleQuestions: empty })).toEqual({
      needs: [],
      exampleQuestions: [],
    });
  });

  it('writes no key that was not sent, and no empty name or image', async () => {
    expect(await written({ name: '', image: '' })).toEqual({});
  });
});
