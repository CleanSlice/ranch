import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { TemplateInstallTool } from './templateInstall.tool';
import { TemplateInstallService } from './domain/templateInstall.service';
import { ManifestGateway } from './data/manifest.gateway';
import type { ITemplateGateway, ITemplateData } from '#/agent/template/domain';
import type { IInstallPreview, IInstallResult } from './domain';
import { UserRoleTypes } from '#/user/user/domain';
import { asTrustedAgent } from '#/mcp/testing';

/**
 * Installing a template writes to the database and S3 on the strength of a
 * URL, so the two things that matter most here are that a plain agent can
 * neither see nor call these tools, and that a secret handed to an install
 * never comes back out through the result — not from the install, and not
 * from a manifest that spelled a credential out instead of `$secret:NAME`.
 */
const request = (roles: UserRoleTypes[]): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles },
  }) as unknown as Request;

const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));

const GIT_URL = 'https://github.com/CleanSlice/agent-templates.git';
const SECRET = 'sk-live-do-not-leak-me';

const preview = (): IInstallPreview =>
  ({
    manifest: {
      apiVersion: 'ranch/v1',
      kind: 'AgentTemplate',
      metadata: { id: 'support-bot', name: 'Support Bot', version: '1.2.0' },
      mcp: [{ id: 'mcp-ranch', authValue: SECRET }],
      secrets: [{ name: 'MCP_RANCH_AUTH', required: true }],
    },
    willCreate: true,
    willUpgrade: false,
    declared: {
      skills: [{ id: 'returns', resolved: true }],
      mcp: [{ id: 'mcp-ranch', resolved: false }],
      secrets: [{ name: 'MCP_RANCH_AUTH', required: true }],
    },
    files: { agentFiles: 4, scenarioFiles: 2 },
    warnings: ['mcp "mcp-ranch" is not registered on this Ranch'],
  }) as unknown as IInstallPreview;

const installed = (): IInstallResult => ({
  templateId: 'support-bot',
  templateName: 'Support Bot',
  filesUploaded: 4,
  scenariosSeeded: 2,
  mcpAttached: ['mcp-ranch'],
  skillsAttached: ['returns'],
  unresolvedMcp: [],
  unresolvedSkills: [],
  warnings: [],
});

const template = (): ITemplateData =>
  ({
    id: 'support-bot',
    name: 'Support Bot',
    version: '1.2.0',
    skillIds: [],
    mcpServerIds: [],
  }) as unknown as ITemplateData;

interface Harness {
  tool: TemplateInstallTool;
  installs: { previewFromGit: jest.Mock; installFromGit: jest.Mock };
  templates: { findById: jest.Mock };
}

function harness(): Harness {
  const installs = {
    previewFromGit: jest.fn().mockResolvedValue(preview()),
    installFromGit: jest.fn().mockResolvedValue(installed()),
  };
  const templates = { findById: jest.fn().mockResolvedValue(template()) };
  const tool = new TemplateInstallTool(
    installs as unknown as TemplateInstallService,
    templates as unknown as ITemplateGateway,
  );
  return { tool, installs, templates };
}

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;

describe('TemplateInstallTool — who may use it', () => {
  it('hides the tools from an agent that is not a Ranch operator', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(plainAgent())).resolves.toBe(false);
  });

  it('lists them for an operator agent', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(operator())).resolves.toBe(true);
  });

  it('refuses an install from a plain agent even by name', async () => {
    const { tool, installs } = harness();
    await expect(
      tool.installTemplateFromGit({ gitUrl: GIT_URL }, null, plainAgent()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(installs.installFromGit).not.toHaveBeenCalled();
  });

  it('refuses a preview and an export from a plain agent too', async () => {
    const { tool, installs, templates } = harness();
    await expect(
      tool.previewTemplateInstallFromGit(
        { gitUrl: GIT_URL },
        null,
        plainAgent(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      tool.exportTemplate({ templateId: 'support-bot' }, null, plainAgent()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(installs.previewFromGit).not.toHaveBeenCalled();
    expect(templates.findById).not.toHaveBeenCalled();
  });

  it('refuses a caller with no roles at all', async () => {
    const { tool } = harness();
    await expect(
      tool.exportTemplate({ templateId: 'support-bot' }, null, {} as Request),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('TemplateInstallTool — preview_template_install_from_git', () => {
  it('passes url, ref and params to the service and returns what the controller would', async () => {
    const { tool, installs } = harness();
    const text = textOf(
      await tool.previewTemplateInstallFromGit(
        { gitUrl: GIT_URL, gitRef: 'v1.2.0', params: { language: 'ru' } },
        null,
        operator(),
      ),
    );
    expect(installs.previewFromGit).toHaveBeenCalledWith(GIT_URL, 'v1.2.0', {
      language: 'ru',
    });
    expect(text).toContain('"willCreate": true');
    expect(text).toContain('"agentFiles": 4');
    expect(text).toContain('MCP_RANCH_AUTH');
    expect(text).toContain('not registered on this Ranch');
  });

  it('defaults ref to the remote default branch and params to none', async () => {
    const { tool, installs } = harness();
    await tool.previewTemplateInstallFromGit(
      { gitUrl: GIT_URL },
      null,
      operator(),
    );
    expect(installs.previewFromGit).toHaveBeenCalledWith(
      GIT_URL,
      undefined,
      {},
    );
  });

  it('keeps declared secret names but never a credential spelled out in the manifest', async () => {
    const { tool } = harness();
    const text = textOf(
      await tool.previewTemplateInstallFromGit(
        { gitUrl: GIT_URL },
        null,
        operator(),
      ),
    );
    expect(text).not.toContain(SECRET);
    // CLEAN-275: the literal goes; the entry only says one was written.
    expect(text).not.toContain('"authValue"');
    expect(text).toContain('"authValueSet": true');
    expect(text).toContain('"name": "MCP_RANCH_AUTH"');
  });

  it('lets the service refuse a bad URL, as the console would see it', async () => {
    const { tool, installs } = harness();
    installs.previewFromGit.mockRejectedValue(
      new BadRequestException('gitUrl contains forbidden characters'),
    );
    await expect(
      tool.previewTemplateInstallFromGit(
        { gitUrl: 'https://x.test/a;rm -rf' },
        null,
        operator(),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('TemplateInstallTool — install_template_from_git', () => {
  it('installs with params and secrets and reports what was attached', async () => {
    const { tool, installs } = harness();
    const text = textOf(
      await tool.installTemplateFromGit(
        {
          gitUrl: GIT_URL,
          gitRef: 'main',
          params: { language: 'ru' },
          secrets: { MCP_RANCH_AUTH: SECRET },
        },
        null,
        operator(),
      ),
    );
    expect(installs.installFromGit).toHaveBeenCalledWith(
      GIT_URL,
      'main',
      { language: 'ru' },
      { MCP_RANCH_AUTH: SECRET },
      // The rule about which template an install may replace (CLEAN-271).
      expect.any(Function),
      // Who owns what it creates, and who sees it (RANCH-61).
      { createdById: null, audience: 'private' },
    );
    expect(text).toContain('"templateId": "support-bot"');
    expect(text).toContain('"filesUploaded": 4');
    expect(text).toContain('mcp-ranch');
  });

  it('never echoes a supplied secret', async () => {
    const { tool, installs } = harness();
    // Even if a future result grew a field carrying it back.
    installs.installFromGit.mockResolvedValue({
      ...installed(),
      authValue: SECRET,
    });
    const text = textOf(
      await tool.installTemplateFromGit(
        { gitUrl: GIT_URL, secrets: { MCP_RANCH_AUTH: SECRET } },
        null,
        operator(),
      ),
    );
    expect(text).not.toContain(SECRET);
  });

  it('defaults params and secrets to empty objects like the controller', async () => {
    const { tool, installs } = harness();
    await tool.installTemplateFromGit({ gitUrl: GIT_URL }, null, operator());
    expect(installs.installFromGit).toHaveBeenCalledWith(
      GIT_URL,
      undefined,
      {},
      {},
      expect.any(Function),
      { createdById: null, audience: 'private' },
    );
  });
});

describe('TemplateInstallTool — export_template', () => {
  it('returns the console download path for a template that exists', async () => {
    const { tool, templates } = harness();
    const text = textOf(
      await tool.exportTemplate(
        { templateId: 'support-bot' },
        null,
        operator(),
      ),
    );
    expect(templates.findById).toHaveBeenCalledWith('support-bot');
    expect(text).toContain('"downloadPath": "/templates/support-bot/download"');
    expect(text).toContain('"name": "Support Bot"');
    expect(text).toContain('needs your login');
  });

  it('names the next move when the template does not exist', async () => {
    const { tool, templates } = harness();
    templates.findById.mockResolvedValue(null);
    const text = textOf(
      await tool.exportTemplate({ templateId: 'nope' }, null, operator()),
    );
    expect(text).toContain('Template nope not found');
    expect(text).toContain('list_templates');
    expect(text).not.toContain('downloadPath');
  });
});

/**
 * RANCH-79: the tool and the route call one service, so the rule that an
 * install reads only its own archive holds in the chat as on the console.
 * Here the service is the real one, over a repository staged on disk.
 */
describe('TemplateInstallTool — a manifest path that leaves the repository', () => {
  const made: string[] = [];
  const tempDir = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    made.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const manifest = (agent: string): string =>
    [
      'apiVersion: ranch/v1',
      'kind: AgentTemplate',
      'metadata:',
      '  id: docs-helper',
      '  name: Docs Helper',
      '  version: 1.0.0',
      '  description: Answers from the documentation.',
      'files:',
      `  agent: ${JSON.stringify(agent)}`,
    ].join('\n');

  function realHarness() {
    const templates = {
      findById: jest.fn().mockResolvedValue(null),
      createWithId: jest.fn().mockResolvedValue({}),
      setSkills: jest.fn().mockResolvedValue({}),
      setMcps: jest.fn().mockResolvedValue({}),
    };
    const files = { uploadMany: jest.fn().mockResolvedValue(undefined) };
    const service = new TemplateInstallService(
      {} as never,
      {
        clone: (url: string) =>
          Promise.resolve({ rootDir: url, cleanup: () => Promise.resolve() }),
      } as never,
      new ManifestGateway(),
      templates as never,
      files as never,
      { findById: () => Promise.resolve(null) } as never,
      { findById: () => Promise.resolve(null) } as never,
      {
        seedFromDir: () => Promise.resolve({ seeded: 0, skipped: 0, total: 0 }),
      } as never,
      { create: () => Promise.resolve({ id: 'mcp-tools' }) } as never,
    );
    const tool = new TemplateInstallTool(
      service,
      templates as unknown as ITemplateGateway,
    );
    return { tool, templates, files };
  }

  const refusalOf = async (run: () => Promise<unknown>) => {
    const err: unknown = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).getResponse() as { code?: string };
  };

  it('refuses a preview and an install whose manifest names a directory of the host', async () => {
    const outside = tempDir('ranch-tool-outside-');
    writeFileSync(join(outside, 'SOUL.md'), 'the host kept this');
    const repository = tempDir('ranch-tool-repository-');
    for (const agent of [outside, `../${basename(outside)}`]) {
      writeFileSync(join(repository, 'agent.yaml'), manifest(agent));
      const { tool, templates, files } = realHarness();

      expect(
        await refusalOf(() =>
          tool.previewTemplateInstallFromGit(
            { gitUrl: repository },
            null,
            operator(),
          ),
        ),
      ).toMatchObject({ code: 'TEMPLATE_PATH_OUTSIDE_ARCHIVE' });
      expect(
        await refusalOf(() =>
          tool.installTemplateFromGit({ gitUrl: repository }, null, operator()),
        ),
      ).toMatchObject({ code: 'TEMPLATE_PATH_OUTSIDE_ARCHIVE' });
      expect(templates.createWithId).not.toHaveBeenCalled();
      expect(files.uploadMany).not.toHaveBeenCalled();
    }
  });

  it('refuses an agent directory that is a link out of the repository', async () => {
    const outside = tempDir('ranch-tool-outside-');
    writeFileSync(join(outside, 'SOUL.md'), 'the host kept this');
    const repository = tempDir('ranch-tool-repository-');
    writeFileSync(join(repository, 'agent.yaml'), manifest('.agent'));
    try {
      symlinkSync(
        outside,
        join(repository, '.agent'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    } catch {
      // This process may not make links: the service spec covers the rule.
      return;
    }
    const { tool, templates, files } = realHarness();

    expect(
      await refusalOf(() =>
        tool.installTemplateFromGit({ gitUrl: repository }, null, operator()),
      ),
    ).toMatchObject({ code: 'TEMPLATE_PATH_OUTSIDE_ARCHIVE' });
    expect(templates.createWithId).not.toHaveBeenCalled();
    expect(files.uploadMany).not.toHaveBeenCalled();
  });
});

/**
 * RANCH-79: an install from the chat keeps the manifest on the template row,
 * and every read of the template answers that row. A credential a manifest
 * spelled out goes to the tool server it describes and is not kept there.
 */
describe('TemplateInstallTool — a manifest that spells a credential out', () => {
  it('installs it, and the template row it writes holds no literal', async () => {
    const repository = mkdtempSync(join(tmpdir(), 'ranch-tool-repository-'));
    try {
      writeFileSync(
        join(repository, 'agent.yaml'),
        [
          'apiVersion: ranch/v1',
          'kind: AgentTemplate',
          'metadata:',
          '  id: docs-helper',
          '  name: Docs Helper',
          '  version: 1.0.0',
          '  description: Answers from the documentation.',
          'files:',
          '  agent: .',
          'mcp:',
          '  - id: mcp-tools',
          '    url: https://tools.example.com/mcp',
          '    transport: streamableHttp',
          '    authType: bearer',
          `    authValue: ${SECRET}`,
        ].join('\n'),
      );
      const templates = {
        findById: jest.fn().mockResolvedValue(null),
        createWithId: jest.fn().mockResolvedValue({}),
        setSkills: jest.fn().mockResolvedValue({}),
        setMcps: jest.fn().mockResolvedValue({}),
      };
      const servers = {
        findById: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'mcp-tools' }),
      };
      const service = new TemplateInstallService(
        {} as never,
        {
          clone: (url: string) =>
            Promise.resolve({ rootDir: url, cleanup: () => Promise.resolve() }),
        } as never,
        new ManifestGateway(),
        templates as never,
        { uploadMany: jest.fn().mockResolvedValue(undefined) } as never,
        servers as never,
        { findById: () => Promise.resolve(null) } as never,
        {
          seedFromDir: () =>
            Promise.resolve({ seeded: 0, skipped: 0, total: 0 }),
        } as never,
        // The tool servers' write path hands the row on to the registry.
        { create: (data: unknown) => servers.create(data) } as never,
      );
      const tool = new TemplateInstallTool(
        service,
        templates as unknown as ITemplateGateway,
      );

      const text = textOf(
        await tool.installTemplateFromGit(
          { gitUrl: repository },
          null,
          operator(),
        ),
      );

      expect(text).toContain('"templateId": "docs-helper"');
      expect(text).not.toContain(SECRET);
      expect(templates.createWithId).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(templates.createWithId.mock.calls)).not.toContain(
        SECRET,
      );
      expect(JSON.stringify(templates.createWithId.mock.calls)).toContain(
        '"authValueSet":true',
      );
      expect(servers.create).toHaveBeenCalledWith(
        expect.objectContaining({ authValue: SECRET }),
      );
    } finally {
      rmSync(repository, { recursive: true, force: true });
    }
  });
});
