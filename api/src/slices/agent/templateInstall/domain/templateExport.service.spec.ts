// jszip exports the constructor as module.exports (no default marker), so
// the CJS-interop require form is the one that works under jest.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import JSZip = require('jszip');
import * as YAML from 'yaml';
import type { ITemplateData, ITemplateGateway } from '#/agent/template/domain';
import type { ITemplateFileGateway } from '#/agent/templateFile/domain';
import type { IMcpServerGateway } from '#/mcpServer/domain/mcpServer.gateway';
import type { IPaddockScenarioGateway } from '#/paddock/scenario/domain';
import type { ISkillGateway } from '#/skill/domain/skill.gateway';
import { ArchiveGateway } from '../data/archive.gateway';
import { ManifestGateway } from '../data/manifest.gateway';
import { TemplateExportService } from './templateExport.service';
import { TemplateInstallService } from './templateInstall.service';

const TEXTS = {
  name: 'Docs Helper',
  description: 'Answers questions from your documents.',
  useCase: 'documents' as const,
  // Line breaks, an indent and a last empty line: YAML must give them back.
  longDescription: 'Reads your documents.\r\n\n  - every page: #1\n\n',
  needs: ['A knowledge base with your documents.', '"Quoted": yes'],
  exampleQuestions: ['How do I install it?'],
};

const EMPTY = {
  description: '',
  useCase: null,
  longDescription: '',
  needs: [],
  exampleQuestions: [],
};

/** What the template was installed from, before anybody changed it. */
const STORED_MANIFEST = {
  apiVersion: 'ranch/v1',
  kind: 'AgentTemplate',
  metadata: {
    id: 'docs-helper',
    name: 'Old name',
    version: '1.2.0',
    description: 'Old description.',
    useCase: 'sales',
    needs: ['Old need.'],
    author: 'CleanSlice',
    license: 'Apache-2.0',
    tags: ['docs'],
    i18n: { de: { name: 'Dokumente' } },
  },
  files: { agent: './.agent' },
};

const template = (over: Partial<ITemplateData> = {}): ITemplateData => ({
  id: 'docs-helper',
  ...TEXTS,
  image: 'registry.example.com/agent:1',
  defaultConfig: {},
  defaultResources: { cpu: '500m', memory: '1Gi' },
  paddockConfig: {},
  defaultKnowledgeIds: [],
  sourceUrl: null,
  sourceType: null,
  manifestJson: STORED_MANIFEST,
  version: '1.2.0',
  skillIds: [],
  mcpServerIds: [],
  toolAllowlist: null,
  createdById: null,
  audience: 'users',
  llmCredentialId: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...over,
});

const nothing = { findById: jest.fn().mockResolvedValue(null) };

const exportOf = async (row: ITemplateData): Promise<Buffer> => {
  const service = new TemplateExportService(
    { findById: () => Promise.resolve(row) } as unknown as ITemplateGateway,
    {
      list: () => Promise.resolve([{ path: 'SOUL.md' }]),
      read: () => Promise.resolve({ content: 'shipped' }),
    } as unknown as ITemplateFileGateway,
    {
      findAll: () => Promise.resolve([]),
    } as unknown as IPaddockScenarioGateway,
    nothing as unknown as ISkillGateway,
    nothing as unknown as IMcpServerGateway,
  );
  return (await service.exportZip(row.id)).buffer;
};

const metadataIn = async (zip: Buffer): Promise<Record<string, unknown>> => {
  const file = (await JSZip.loadAsync(zip)).file('agent.yaml');
  const manifest = YAML.parse(await file!.async('string')) as {
    metadata: Record<string, unknown>;
  };
  return manifest.metadata;
};

/** RANCH-117: a file carries the texts the template has now. */
describe('TemplateExportService: the texts of a template', () => {
  it('writes the present ones over an older stored manifest, and keeps its other keys', async () => {
    const metadata = await metadataIn(await exportOf(template()));

    expect(metadata).toEqual({ ...STORED_MANIFEST.metadata, ...TEXTS });
    expect(Object.keys(metadata)).toEqual([
      'id',
      'name',
      'version',
      'description',
      'useCase',
      'longDescription',
      'needs',
      'exampleQuestions',
      'author',
      'license',
      'tags',
      'i18n',
    ]);
  });

  it('writes them for a template without a stored manifest', async () => {
    const zip = await exportOf(template({ manifestJson: null }));
    expect(await metadataIn(zip)).toEqual({
      id: 'docs-helper',
      version: '1.2.0',
      ...TEXTS,
    });
  });

  it('writes the empty ones too, so a cleared text travels', async () => {
    for (const manifestJson of [STORED_MANIFEST, null]) {
      const zip = await exportOf(template({ ...EMPTY, manifestJson }));
      expect(await metadataIn(zip)).toMatchObject(EMPTY);
    }
  });

  it('does not change the stored manifest', async () => {
    const row = template({ manifestJson: structuredClone(STORED_MANIFEST) });
    await exportOf(row);
    expect(row.manifestJson).toEqual(STORED_MANIFEST);
  });

  it('packs no picture', async () => {
    const { files } = await JSZip.loadAsync(await exportOf(template()));
    expect(Object.keys(files).sort()).toEqual(['.agent/SOUL.md', 'agent.yaml']);
  });

  it.each([
    ['filled in', TEXTS],
    ['empty', { name: TEXTS.name, ...EMPTY }],
    // YAML folds a long line by default, and the reader does not get back
    // these two: an indented list, a last line of spaces.
    [
      'an indented list of long lines',
      {
        ...TEXTS,
        longDescription:
          '  - Answers questions about the installation from the documents you have connected to it\n  - Names the page',
      },
    ],
    [
      'spaces at the end',
      {
        ...TEXTS,
        longDescription:
          'Answers questions from the documents you have connected to it.\n \n ',
      },
    ],
  ])('installs again with equal texts, %s', async (_what, texts) => {
    const templates = {
      ...nothing,
      createWithId: jest.fn().mockResolvedValue({}),
      setSkills: jest.fn().mockResolvedValue({}),
      setMcps: jest.fn().mockResolvedValue({}),
    };
    const installer = new TemplateInstallService(
      new ArchiveGateway(),
      {} as never,
      new ManifestGateway(),
      templates as unknown as ITemplateGateway,
      { uploadMany: jest.fn() } as unknown as ITemplateFileGateway,
      nothing as unknown as IMcpServerGateway,
      nothing as unknown as ISkillGateway,
      {} as never,
      {} as never,
    );

    const result = await installer.install(await exportOf(template(texts)), {});

    expect(result.warnings).toEqual([]);
    expect(templates.createWithId).toHaveBeenCalledWith(
      expect.objectContaining(texts),
    );
  });
});
