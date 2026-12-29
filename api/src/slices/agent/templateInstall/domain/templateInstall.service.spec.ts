import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
// jszip exports the constructor as module.exports (no default marker), so
// the CJS-interop require form is the one that works under jest.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import JSZip = require('jszip');
import * as YAML from 'yaml';
import type { ITemplateGateway } from '#/agent/template/domain';
import type { ITemplateFileGateway } from '#/agent/templateFile/domain';
import type { IMcpServerGateway } from '#/mcpServer/domain/mcpServer.gateway';
import type { ISkillGateway } from '#/skill/domain/skill.gateway';
import type { PaddockScenarioService } from '#/paddock/scenario/domain/scenario.service';
import { OutsideAddressRefused } from '#/setup/outsideAddress/outsideAddress';
import { outsideAddressRefusal } from '#/setup/outsideAddress/outsideAddress.service';
import { ArchiveGateway } from '../data/archive.gateway';
import { ManifestGateway } from '../data/manifest.gateway';
import type { IGitGateway } from './git.gateway';
import { TemplateInstallService } from './templateInstall.service';

/**
 * A template install reads only the archive it was given (RANCH-79). The
 * manifest is somebody else's file, and it names two directories: the
 * agent's files, which are uploaded into the template, and the paddock,
 * whose scenarios and config are stored. A path that is absolute, climbs
 * out with `..`, or is a link to somewhere else would have the API read its
 * own disk into a template the installer then reads back.
 *
 * The archive and the manifest gateways are the real ones; a zip is built
 * in memory and unpacked on disk. Everything that writes is a stand-in.
 */
const OUTSIDE_CODE = 'TEMPLATE_PATH_OUTSIDE_ARCHIVE';
const HOST_FILE = 'what the host kept beside the archive';

interface IUpload {
  path: string;
  buffer: Buffer;
}

function build() {
  const uploads: IUpload[] = [];
  const templates = {
    findById: jest.fn().mockResolvedValue(null),
    createWithId: jest.fn().mockResolvedValue({}),
    update: jest.fn().mockResolvedValue({}),
    setSkills: jest.fn().mockResolvedValue({}),
    setMcps: jest.fn().mockResolvedValue({}),
  };
  const templateFiles = {
    uploadMany: jest.fn((_id: string, files: IUpload[]) => {
      uploads.push(...files);
      return Promise.resolve();
    }),
    wipe: jest.fn().mockResolvedValue(undefined),
  };
  const scenarios = {
    seedFromDir: jest
      .fn()
      .mockResolvedValue({ seeded: 0, skipped: 0, total: 0 }),
  };
  // A clone is a directory the test staged itself: the only way to hand the
  // service a tree that holds a link, which a zip cannot carry.
  const git = {
    clone: jest.fn((url: string) =>
      Promise.resolve({ rootDir: url, cleanup: () => Promise.resolve() }),
    ),
  };
  const service = new TemplateInstallService(
    new ArchiveGateway(),
    git as unknown as IGitGateway,
    new ManifestGateway(),
    templates as unknown as ITemplateGateway,
    templateFiles as unknown as ITemplateFileGateway,
    {
      findById: jest.fn().mockResolvedValue(null),
    } as unknown as IMcpServerGateway,
    { findById: jest.fn().mockResolvedValue(null) } as unknown as ISkillGateway,
    scenarios as unknown as PaddockScenarioService,
    // The tool servers' write path: nothing in this file registers one.
    { create: jest.fn().mockResolvedValue({ id: 'mcp-tools' }) } as never,
  );
  return { service, templates, templateFiles, scenarios, uploads };
}

const manifestYaml = (
  files: Record<string, unknown>,
  texts: Record<string, unknown> = {},
): string =>
  YAML.stringify({
    apiVersion: 'ranch/v1',
    kind: 'AgentTemplate',
    metadata: {
      id: 'docs-helper',
      name: 'Docs Helper',
      version: '1.0.0',
      description: 'Answers from the documentation.',
      ...texts,
    },
    files,
  });

async function zipOf(entries: Record<string, string>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) {
    zip.file(name, content);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

const refusalOf = async (run: () => Promise<unknown>) => {
  const err: unknown = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BadRequestException);
  const body = (err as BadRequestException).getResponse();
  return typeof body === 'string'
    ? { message: body, code: undefined }
    : (body as { message: string; code?: string });
};

describe('TemplateInstallService: an install stays inside its archive', () => {
  const made: string[] = [];
  let outside: string;

  const tempDir = async (prefix: string): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    made.push(dir);
    return dir;
  };

  /** A directory link, or false where this process may not make one. */
  const link = async (
    target: string,
    at: string,
    kind: 'dir' | 'file',
  ): Promise<boolean> => {
    try {
      await fs.symlink(
        target,
        at,
        kind === 'dir' && process.platform === 'win32' ? 'junction' : kind,
      );
      return true;
    } catch {
      return false;
    }
  };

  beforeEach(async () => {
    // What the host has next to the staging area, and no archive ships.
    outside = await tempDir('ranch-install-outside-');
    await fs.writeFile(path.join(outside, 'SOUL.md'), HOST_FILE);
    await fs.writeFile(
      path.join(outside, 'config.json'),
      JSON.stringify({ kept: HOST_FILE }),
    );
    await fs.mkdir(path.join(outside, 'scenarios'));
    await fs.writeFile(
      path.join(outside, 'scenarios', 'host.yml'),
      `name: ${HOST_FILE}\n`,
    );
  });

  afterEach(async () => {
    for (const dir of made.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  const expectNothingWritten = (h: ReturnType<typeof build>) => {
    expect(h.templates.createWithId).not.toHaveBeenCalled();
    expect(h.templates.update).not.toHaveBeenCalled();
    expect(h.templateFiles.uploadMany).not.toHaveBeenCalled();
    expect(h.templateFiles.wipe).not.toHaveBeenCalled();
    expect(h.scenarios.seedFromDir).not.toHaveBeenCalled();
  };

  describe('files.agent', () => {
    // Each is a way to the host's directory from where the archive unpacks.
    const cases: [string, (dir: string) => string][] = [
      ['an absolute directory', (dir) => dir],
      ['a parent path', (dir) => `../${path.basename(dir)}`],
      ['a parent path with backslashes', (dir) => `..\\${path.basename(dir)}`],
      [
        'a parent segment further in',
        (dir) => `.agent/../../${path.basename(dir)}`,
      ],
    ];

    it.each(cases)(
      'refuses %s on preview and on install, and reads nothing',
      async (_what, pathTo) => {
        const agent = pathTo(outside);
        const zip = await zipOf({
          'agent.yaml': manifestYaml({ agent }),
          '.agent/SOUL.md': 'shipped',
        });
        const h = build();

        const preview = await refusalOf(() => h.service.preview(zip, {}));
        expect(preview.code).toBe(OUTSIDE_CODE);
        expect(preview.message).toContain('files.agent');

        const install = await refusalOf(() => h.service.install(zip, {}));
        expect(install.code).toBe(OUTSIDE_CODE);
        expectNothingWritten(h);
        expect(JSON.stringify(h.uploads)).not.toContain(HOST_FILE);
      },
    );

    it('refuses an agent directory that is a link to somewhere else', async () => {
      const root = await tempDir('ranch-install-staged-');
      await fs.writeFile(
        path.join(root, 'agent.yaml'),
        manifestYaml({ agent: '.agent' }),
      );
      if (!(await link(outside, path.join(root, '.agent'), 'dir'))) return;
      const h = build();

      const preview = await refusalOf(() =>
        h.service.previewFromGit(root, undefined, {}),
      );
      expect(preview.code).toBe(OUTSIDE_CODE);
      const install = await refusalOf(() =>
        h.service.installFromGit(root, undefined, {}),
      );
      expect(install.code).toBe(OUTSIDE_CODE);
      expectNothingWritten(h);
    });

    it('does not follow a link inside the agent directory', async () => {
      const root = await tempDir('ranch-install-staged-');
      await fs.writeFile(
        path.join(root, 'agent.yaml'),
        manifestYaml({ agent: '.agent' }),
      );
      await fs.mkdir(path.join(root, '.agent'));
      await fs.writeFile(path.join(root, '.agent', 'SOUL.md'), 'shipped');
      if (!(await link(outside, path.join(root, '.agent', 'more'), 'dir'))) {
        return;
      }
      const h = build();

      await h.service.installFromGit(root, undefined, {});
      expect(h.uploads.map((u) => u.path)).toEqual(['SOUL.md']);
    });
  });

  describe('files.paddock', () => {
    const cases: [string, (dir: string) => string][] = [
      ['an absolute directory', (dir) => dir],
      ['a parent path', (dir) => `../${path.basename(dir)}`],
    ];

    it.each(cases)(
      'refuses %s on preview and on install, and reads nothing',
      async (_what, pathTo) => {
        const paddock = pathTo(outside);
        const zip = await zipOf({
          'agent.yaml': manifestYaml({ agent: '.agent', paddock }),
          '.agent/SOUL.md': 'shipped',
        });
        const h = build();

        const preview = await refusalOf(() => h.service.preview(zip, {}));
        expect(preview.code).toBe(OUTSIDE_CODE);
        expect(preview.message).toContain('files.paddock');

        const install = await refusalOf(() => h.service.install(zip, {}));
        expect(install.code).toBe(OUTSIDE_CODE);
        expectNothingWritten(h);
      },
    );

    it('refuses a paddock directory, or its scenarios, that is a link to somewhere else', async () => {
      for (const where of ['.paddock', '.paddock/scenarios']) {
        const root = await tempDir('ranch-install-staged-');
        await fs.writeFile(
          path.join(root, 'agent.yaml'),
          manifestYaml({ agent: '.agent', paddock: '.paddock' }),
        );
        await fs.mkdir(path.join(root, '.agent'));
        await fs.writeFile(path.join(root, '.agent', 'SOUL.md'), 'shipped');
        if (where !== '.paddock') await fs.mkdir(path.join(root, '.paddock'));
        const target =
          where === '.paddock' ? outside : path.join(outside, 'scenarios');
        if (!(await link(target, path.join(root, where), 'dir'))) return;
        const h = build();

        const install = await refusalOf(() =>
          h.service.installFromGit(root, undefined, {}),
        );
        expect(install.code).toBe(OUTSIDE_CODE);
        expect(install.message).toContain('files.paddock');
        expectNothingWritten(h);
      }
    });

    it('installs with no scenarios when the manifest names a paddock the archive does not carry', async () => {
      const zip = await zipOf({
        'agent.yaml': manifestYaml({ agent: '.agent', paddock: '.paddock' }),
        '.agent/SOUL.md': 'shipped',
      });
      const h = build();

      const result = await h.service.install(zip, {});
      expect(result).toMatchObject({ filesUploaded: 1, scenariosSeeded: 0 });
      expect(h.scenarios.seedFromDir).not.toHaveBeenCalled();
      expect(h.templates.createWithId).toHaveBeenCalledWith(
        expect.not.objectContaining({ paddockConfig: expect.anything() }),
      );
    });

    it('does not read a paddock config that is a link', async () => {
      const root = await tempDir('ranch-install-staged-');
      await fs.writeFile(
        path.join(root, 'agent.yaml'),
        manifestYaml({ agent: '.agent', paddock: '.paddock' }),
      );
      await fs.mkdir(path.join(root, '.agent'));
      await fs.writeFile(path.join(root, '.agent', 'SOUL.md'), 'shipped');
      await fs.mkdir(path.join(root, '.paddock', 'scenarios'), {
        recursive: true,
      });
      const linked = await link(
        path.join(outside, 'config.json'),
        path.join(root, '.paddock', 'config.json'),
        'file',
      );
      if (!linked) return;
      const h = build();

      await h.service.installFromGit(root, undefined, {});
      expect(JSON.stringify(h.templates.createWithId.mock.calls)).not.toContain(
        HOST_FILE,
      );
    });
  });

  describe('the manifest itself', () => {
    it('is not found when it is a link to a file somewhere else', async () => {
      const elsewhere = path.join(outside, 'agent.yaml');
      await fs.writeFile(elsewhere, manifestYaml({ agent: '.agent' }));
      const root = await tempDir('ranch-install-staged-');
      await fs.mkdir(path.join(root, '.agent'));
      if (!(await link(elsewhere, path.join(root, 'agent.yaml'), 'file'))) {
        return;
      }
      const h = build();

      const refusal = await refusalOf(() =>
        h.service.installFromGit(root, undefined, {}),
      );
      expect(refusal.message).toContain('manifest');
      expectNothingWritten(h);
    });
  });

  describe('what a template ships still installs', () => {
    it('from the archive root, with the paths the manifest names', async () => {
      const zip = await zipOf({
        'agent.yaml': manifestYaml({ agent: '.agent', paddock: '.paddock' }),
        '.agent/SOUL.md': 'shipped',
        '.agent/skills/faq/SKILL.md': 'a skill',
        '.paddock/config.json': JSON.stringify({ passThreshold: 0.8 }),
        '.paddock/scenarios/conversation/hello.yml': 'name: hello\n',
      });
      const h = build();

      const preview = await h.service.preview(zip, {});
      expect(preview.files).toEqual({ agentFiles: 2, scenarioFiles: 1 });

      const result = await h.service.install(zip, {});
      expect(result.filesUploaded).toBe(2);
      expect(h.uploads.map((u) => u.path).sort()).toEqual([
        'SOUL.md',
        'skills/faq/SKILL.md',
      ]);
      expect(h.templates.createWithId).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'docs-helper',
          paddockConfig: { passThreshold: 0.8 },
        }),
      );
      expect(h.scenarios.seedFromDir).toHaveBeenCalledTimes(1);
    });

    it('from a single top-level folder, as a zipped directory arrives', async () => {
      const zip = await zipOf({
        'docs-helper/agent.yaml': manifestYaml({ agent: './.agent' }),
        'docs-helper/.agent/SOUL.md': 'shipped',
      });
      const h = build();

      const result = await h.service.install(zip, {});
      expect(result.filesUploaded).toBe(1);
      expect(h.uploads.map((u) => u.path)).toEqual(['SOUL.md']);
    });
  });
});

/**
 * RANCH-79: what a template holds is copied to the same paths in the
 * workspace of every agent made from it, and some of those paths are an
 * agent's secret stores. An archive that ships a file there is installed
 * without it, and the result says which file was left out: one stray file
 * does not fail an install, and it does not travel either.
 */
describe('TemplateInstallService: an archive does not bring files into the secret stores', () => {
  const archive = () =>
    zipOf({
      'agent.yaml': manifestYaml({ agent: '.agent' }),
      '.agent/SOUL.md': 'shipped',
      '.agent/data/seed.json': '{}',
      '.agent/data/secrets/agent.json': '{"OPENAI_API_KEY":"planted"}',
      '.agent/data/channels/telegram.json': '{"botToken":"planted"}',
      '.agent/data/channels.json': '{"botToken":"planted"}',
      '.agent/browser-state/u1/state.json': '{"cookies":"planted"}',
    });

  const LEFT_OUT = [
    'browser-state/u1/state.json',
    'data/channels.json',
    'data/channels/telegram.json',
    'data/secrets/agent.json',
  ];

  it('installs the rest and names each file it left out', async () => {
    const h = build();

    const result = await h.service.install(await archive(), {});

    expect(h.uploads.map((u) => u.path).sort()).toEqual([
      'SOUL.md',
      'data/seed.json',
    ]);
    expect(result.filesUploaded).toBe(2);
    expect(
      JSON.stringify(h.uploads.map((u) => u.buffer.toString())),
    ).not.toContain('planted');
    const warning = result.warnings.find((w) => w.includes('secret'));
    expect(warning).toBeDefined();
    for (const path of LEFT_OUT) expect(warning).toContain(path);
    expect(warning).not.toContain('planted');
  });

  it('says so in the preview, and counts only what would be installed', async () => {
    const h = build();

    const preview = await h.service.preview(await archive(), {});

    expect(preview.files.agentFiles).toBe(2);
    const warning = preview.warnings.find((w) => w.includes('secret'));
    expect(warning).toBeDefined();
    for (const path of LEFT_OUT) expect(warning).toContain(path);
  });

  it('says nothing of it for an archive that ships none', async () => {
    const h = build();
    const zip = await zipOf({
      'agent.yaml': manifestYaml({ agent: '.agent' }),
      '.agent/SOUL.md': 'shipped',
    });

    const result = await h.service.install(zip, {});
    expect(result.warnings.filter((w) => w.includes('secret'))).toEqual([]);
  });
});

/**
 * RANCH-79: a manifest may spell a tool server's credential out instead of
 * naming a secret. The credential goes where the server is made, and
 * nowhere else: the manifest kept on the template row is the one a read
 * answers, so it is stored in its read form, without the literal.
 */
describe('TemplateInstallService: what is kept of a manifest that spells a credential out', () => {
  const LITERAL = 'sk-live-do-not-leak-me';

  const withCredential = (): Promise<Buffer> =>
    zipOf({
      'agent.yaml': YAML.stringify({
        apiVersion: 'ranch/v1',
        kind: 'AgentTemplate',
        metadata: {
          id: 'docs-helper',
          name: 'Docs Helper',
          version: '1.0.0',
          description: 'Answers from the documentation.',
        },
        files: { agent: '.agent' },
        mcp: [
          {
            id: 'mcp-tools',
            url: 'https://tools.example.com/mcp',
            transport: 'streamableHttp',
            authType: 'bearer',
            authValue: LITERAL,
          },
          { id: 'mcp-named', authValue: '$secret:MCP_NAMED_AUTH' },
        ],
      }),
      '.agent/SOUL.md': 'shipped',
    });

  function buildWithServers() {
    const h = build();
    const servers = {
      findById: jest.fn().mockResolvedValue(null),
      create: jest.fn((data: { id: string }) =>
        Promise.resolve({ id: data.id }),
      ),
    };
    const service = h.service as unknown as {
      mcpServerGateway: unknown;
      mcpServers: unknown;
    };
    service.mcpServerGateway = servers;
    // A server is registered through the tool servers' write path, which
    // hands the row on to the registry once the address is accepted.
    service.mcpServers = {
      create: (data: { id: string }) => servers.create(data),
    };
    return { ...h, servers };
  }

  it('a new template: the row holds no literal, the server gets the credential', async () => {
    const h = buildWithServers();

    await h.service.install(await withCredential(), {});

    const stored = h.templates.createWithId.mock.calls[0][0] as {
      manifestJson: { mcp: unknown[] };
    };
    expect(JSON.stringify(stored)).not.toContain(LITERAL);
    expect(stored.manifestJson.mcp).toEqual([
      {
        id: 'mcp-tools',
        url: 'https://tools.example.com/mcp',
        transport: 'streamableHttp',
        authType: 'bearer',
        authValueSet: true,
      },
      { id: 'mcp-named', authValue: '$secret:MCP_NAMED_AUTH' },
    ]);
    // The server is made from the manifest as it was parsed.
    expect(h.servers.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'mcp-tools', authValue: LITERAL }),
    );
  });

  it('a server the address rule refuses is said once, with what to do', async () => {
    const h = buildWithServers();
    h.servers.create.mockRejectedValue(
      outsideAddressRefusal(
        new OutsideAddressRefused(
          'scheme',
          'Only https addresses are accepted.',
          'tools.example.com',
        ),
        'This address cannot be used for a tool server. ',
      ),
    );

    const result = await h.service.install(await withCredential(), {});

    const about = result.warnings.filter((w) => w.includes('mcp-tools'));
    expect(about).toHaveLength(1);
    expect(about[0]).toContain('Only https addresses are accepted.');
    expect(about[0]).toContain('add it by hand under MCP servers');
    expect(result.unresolvedMcp).toContain('mcp-tools');
  });

  it('an upgrade: the row is updated without the literal too', async () => {
    const h = buildWithServers();
    h.templates.findById.mockResolvedValue({
      id: 'docs-helper',
      name: 'Docs Helper',
      version: '0.9.0',
      skillIds: [],
      mcpServerIds: [],
    });

    await h.service.install(await withCredential(), {});

    expect(h.templates.update).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.templates.update.mock.calls)).not.toContain(
      LITERAL,
    );
  });

  it('a repository address is kept without the credential it was cloned with', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ranch-install-'));
    try {
      await fs.writeFile(
        path.join(root, 'agent.yaml'),
        manifestYaml({ agent: '.agent' }),
      );
      await fs.mkdir(path.join(root, '.agent'));
      await fs.writeFile(path.join(root, '.agent', 'SOUL.md'), 'shipped');
      const h = build();
      const clone = jest.fn(() =>
        Promise.resolve({ rootDir: root, cleanup: () => Promise.resolve() }),
      );
      (h.service as unknown as { gitGateway: unknown }).gitGateway = { clone };
      const url = `https://deploy:${LITERAL}@git.example.com/templates/docs-helper.git`;

      await h.service.installFromGit(url, undefined, {});

      // The clone needs the credential; the row does not keep it.
      expect(clone).toHaveBeenCalledWith(url, undefined);
      expect(h.templates.createWithId).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceUrl: 'https://git.example.com/templates/docs-helper.git',
        }),
      );
      expect(JSON.stringify(h.templates.createWithId.mock.calls)).not.toContain(
        LITERAL,
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

/** RANCH-117: what people choosing a template read travels in its file. */
describe('TemplateInstallService: the texts of a template', () => {
  const TEXTS = {
    useCase: 'documents',
    longDescription: 'Reads your documents.\nAnswers with the page.',
    needs: ['A knowledge base with your documents.'],
    exampleQuestions: ['How do I install it?'],
  };
  const TEXT_KEYS = Object.keys(TEXTS);
  const installed = (version: string) => ({
    id: 'docs-helper',
    name: 'Docs Helper',
    version,
    skillIds: [],
    mcpServerIds: [],
  });

  const zipWith = (texts: Record<string, unknown>): Promise<Buffer> =>
    zipOf({
      'agent.yaml': manifestYaml({ agent: '.agent' }, texts),
      '.agent/SOUL.md': 'shipped',
    });

  it('a new template gets the texts of the file', async () => {
    const h = build();

    const result = await h.service.install(await zipWith(TEXTS), {});

    expect(h.templates.createWithId).toHaveBeenCalledWith(
      expect.objectContaining(TEXTS),
    );
    expect(result.warnings).toEqual([]);
  });

  it('a file without them installs, and names none', async () => {
    const h = build();

    const result = await h.service.install(await zipWith({}), {});

    const row = h.templates.createWithId.mock.calls[0][0] as object;
    expect(Object.keys(row).filter((k) => TEXT_KEYS.includes(k))).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('an upgrade writes only the keys the file has, the empty ones too', async () => {
    const h = build();
    h.templates.findById.mockResolvedValue(installed('0.9.0'));

    await h.service.install(
      await zipWith({ description: '', useCase: null, needs: [] }),
      {},
    );

    const change = h.templates.update.mock.calls[0][1] as object;
    expect(change).toMatchObject({ description: '', useCase: null, needs: [] });
    expect(change).not.toHaveProperty('longDescription');
    expect(change).not.toHaveProperty('exampleQuestions');
  });

  it('the stored manifest holds none of them, taken or left out', async () => {
    const texts = { ...TEXTS, longDescription: 'x'.repeat(2001) };
    const created = build();
    await created.service.install(await zipWith(texts), {});
    const upgraded = build();
    upgraded.templates.findById.mockResolvedValue(installed('0.9.0'));
    await upgraded.service.install(await zipWith(texts), {});

    for (const row of [
      created.templates.createWithId.mock.calls[0][0],
      upgraded.templates.update.mock.calls[0][1],
    ] as { manifestJson: { metadata: object } }[]) {
      expect(row.manifestJson.metadata).toEqual({
        id: 'docs-helper',
        name: 'Docs Helper',
        version: '1.0.0',
        description: 'Answers from the documentation.',
      });
    }
  });

  it('the same version again writes nothing', async () => {
    const h = build();
    h.templates.findById.mockResolvedValue(installed('1.0.0'));

    await h.service.install(await zipWith(TEXTS), {});

    expect(h.templates.update).not.toHaveBeenCalled();
    expect(h.templates.createWithId).not.toHaveBeenCalled();
  });

  it.each(['zip', 'git'])(
    'a value no template can hold is a warning in the preview and the install, from a %s',
    async (source) => {
      const h = build();
      const texts = { ...TEXTS, useCase: 'marker-sales' };
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ranch-install-'));
      try {
        await fs.writeFile(
          path.join(root, 'agent.yaml'),
          manifestYaml({ agent: '.agent' }, texts),
        );
        await fs.mkdir(path.join(root, '.agent'));
        const zip = await zipWith(texts);

        const [preview, result] =
          source === 'zip'
            ? [
                await h.service.preview(zip, {}),
                await h.service.install(zip, {}),
              ]
            : [
                await h.service.previewFromGit(root, undefined, {}),
                await h.service.installFromGit(root, undefined, {}),
              ];

        for (const { warnings } of [preview, result]) {
          expect(warnings).toHaveLength(1);
          expect(warnings[0]).toContain('metadata.useCase');
          expect(warnings[0]).not.toContain('marker');
        }
        const row = h.templates.createWithId.mock.calls[0][0] as object;
        expect(row).not.toHaveProperty('useCase');
        expect(row).toMatchObject({ needs: TEXTS.needs });
      } finally {
        await fs.rm(root, { recursive: true, force: true });
      }
    },
  );
});
