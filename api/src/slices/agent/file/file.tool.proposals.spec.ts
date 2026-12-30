import type { Request } from 'express';
import { FileTool, archiveLinkAddress, isPrivateAddress } from './file.tool';
import type { IAgentGateway } from '#/agent/agent/domain';
import type { IBridleGateway } from '#/bridle/domain';
import type { IFileGateway, SyncGuardService } from './domain';
import { WorkspaceFiles } from './domain/workspaceFiles';
import { ProposalNeedsRemoveConfirmError } from './domain/fileProposal.service';
import { UserRoleTypes } from '#/user/user/domain';
import { asTrustedAgent } from '#/mcp/testing';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';

/**
 * The five CLEAN-112 tools: list/read return what the console shows, and
 * write/create/import never touch S3 on the first call — they propose, and
 * only a confirming call that names the proposal applies it.
 */
const request = (roles: UserRoleTypes[]): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles },
  }) as unknown as Request;

const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));

const pendingRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'prop-1',
  agentId: 'agent-a',
  chatAgentId: 'agent-ops',
  kind: 'single',
  op: 'write',
  path: 'agent.config.json',
  status: 'pending',
  additions: 1,
  deletions: 1,
  changedLines: 2,
  firstChangedLine: 12,
  diffStatus: 'ok',
  proposedBytes: 856,
  summary: null,
  mode: null,
  reason: null,
  result: null,
  ...overrides,
});

function harness() {
  const agents = {
    findById: jest
      .fn()
      .mockResolvedValue({ id: 'agent-a', name: 'Support Bot' }),
  };
  const files = {
    list: jest.fn().mockResolvedValue([
      {
        path: 'SOUL.md',
        size: 10,
        updatedAt: new Date(0),
        kind: 'text',
        editable: true,
      },
      {
        path: 'skills/x/SKILL.md',
        size: 20,
        updatedAt: new Date(0),
        kind: 'text',
        editable: true,
      },
      {
        path: 'data/photo.png',
        size: 2000,
        updatedAt: new Date(0),
        kind: 'binary',
        editable: false,
      },
    ]),
    readRange: jest.fn().mockResolvedValue({
      path: 'SOUL.md',
      content: 'hello',
      size: 5,
      totalSize: 5,
      offset: 0,
      nextOffset: null,
      hasMore: false,
      updatedAt: new Date(0),
      kind: 'text',
      editable: true,
    }),
    putStage: jest.fn().mockResolvedValue(undefined),
    save: jest.fn().mockResolvedValue(undefined),
  };
  const archive = {
    validate: jest.fn().mockResolvedValue({
      entries: [
        {
          path: 'SOUL.md',
          size: 3,
          etagChecksum: 'x',
          bytes: Buffer.from('new'),
        },
      ],
      wrapperStripped: null,
    }),
    plan: jest.fn().mockResolvedValue({
      importId: 'imp',
      mode: 'merge',
      includeSessions: false,
      wrapperStripped: null,
      counts: { add: 0, change: 1, unchanged: 0, remove: 0, skip: 0 },
      totalBytes: 3,
      entries: [{ path: 'SOUL.md', action: 'change', size: 3 }],
      more: 0,
      warnings: [],
    }),
  };
  const proposals = {
    propose: jest.fn().mockResolvedValue(pendingRow()),
    proposeImport: jest.fn().mockResolvedValue(
      pendingRow({
        id: 'prop-set',
        kind: 'set',
        op: 'import',
        path: null,
        mode: 'merge',
        summary: {
          counts: { add: 0, change: 1, unchanged: 0, remove: 0, skip: 0 },
        },
      }),
    ),
    get: jest.fn().mockResolvedValue(pendingRow()),
    apply: jest
      .fn()
      .mockResolvedValue(
        pendingRow({ status: 'applied', result: { etag: 'e2' } }),
      ),
    skip: jest.fn().mockResolvedValue(pendingRow({ status: 'skipped' })),
  };
  const attachments = {
    fetch: jest.fn().mockResolvedValue({
      id: 'att-1',
      name: 'ws.zip',
      mimeType: 'application/zip',
      size: 3,
      body: Buffer.from('zip'),
    }),
  };
  const tool = new FileTool(
    agents as unknown as IAgentGateway,
    new WorkspaceFiles(files as unknown as IFileGateway),
    {} as IBridleGateway,
    {} as SyncGuardService,
    archive as never,
    proposals as never,
    attachments as never,
    permissionOver(agents),
  );
  return { tool, agents, files, archive, proposals, attachments };
}

const parse = (result: { content: { text: string }[] }) =>
  JSON.parse(result.content[0].text) as Record<string, unknown>;
const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;

describe('list_agent_files / read_agent_file', () => {
  it('are refused for a plain agent', async () => {
    // Answered like an agent that does not exist (CLEAN-232).
    const { tool, files } = harness();
    const listed = await tool.listAgentFiles(
      { agentId: 'agent-a' },
      undefined,
      plainAgent(),
    );
    const read = await tool.readAgentFile(
      { agentId: 'agent-a', path: 'SOUL.md' },
      undefined,
      plainAgent(),
    );
    for (const result of [listed, read]) {
      expect(JSON.stringify(result)).toContain('Agent agent-a not found');
    }
    for (const call of Object.values(files)) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it('list narrows by prefix and carries kind/editable', async () => {
    const { tool } = harness();
    const all = parse(
      await tool.listAgentFiles({ agentId: 'agent-a' }, undefined, operator()),
    );
    expect(all.count).toBe(3);
    const skills = parse(
      await tool.listAgentFiles(
        { agentId: 'agent-a', prefix: 'skills' },
        undefined,
        operator(),
      ),
    );
    expect(
      (skills.files as Array<{ path: string }>).map((f) => f.path),
    ).toEqual(['skills/x/SKILL.md']);
    expect((all.files as Array<{ kind: string }>)[2].kind).toBe('binary');
  });

  it('read passes offset and caps the slice, and reports a refusal as an error result', async () => {
    const { tool, files } = harness();
    const res = parse(
      await tool.readAgentFile(
        { agentId: 'agent-a', path: 'SOUL.md', offset: 0, limit: 10_000_000 },
        undefined,
        operator(),
      ),
    );
    expect(res.content).toBe('hello');
    expect(files.readRange.mock.calls[0][3]).toBeLessThanOrEqual(512 * 1024);
    files.readRange.mockRejectedValueOnce(
      new Error('data/photo.png is not a text file'),
    );
    const refused = await tool.readAgentFile(
      { agentId: 'agent-a', path: 'data/photo.png' },
      undefined,
      operator(),
    );
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain('not a text file');
  });
});

describe('write_agent_file / create_agent_file', () => {
  it('propose on the first call and write nothing', async () => {
    const { tool, proposals, files } = harness();
    const res = parse(
      await tool.writeAgentFile(
        { agentId: 'agent-a', path: 'agent.config.json', content: '{"a":1}' },
        undefined,
        operator(),
      ),
    );
    expect(res.status).toBe('pending');
    expect(res.proposalId).toBe('prop-1');
    expect(proposals.propose).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent-a',
        chatAgentId: 'agent-ops',
        op: 'write',
      }),
    );
    expect(files.save).not.toHaveBeenCalled();
    expect(proposals.apply).not.toHaveBeenCalled();
  });

  it('confirm applies exactly the named proposal', async () => {
    const { tool, proposals } = harness();
    const res = parse(
      await tool.writeAgentFile(
        {
          agentId: 'agent-a',
          path: 'agent.config.json',
          content: 'x',
          confirm: true,
          proposalId: 'prop-1',
        },
        undefined,
        operator(),
      ),
    );
    expect(res.status).toBe('applied');
    expect(proposals.apply).toHaveBeenCalledWith(
      'prop-1',
      expect.objectContaining({ via: 'tool', actor: 'agent:agent-ops' }),
    );
  });

  it('confirm without an id, with a foreign id, or with a wrong agent refuses', async () => {
    const { tool, proposals } = harness();
    const noId = await tool.writeAgentFile(
      { agentId: 'agent-a', path: 'a', content: 'x', confirm: true },
      undefined,
      operator(),
    );
    expect(noId.isError).toBe(true);
    proposals.get.mockResolvedValueOnce(pendingRow({ agentId: 'other' }));
    const foreign = await tool.writeAgentFile(
      {
        agentId: 'agent-a',
        path: 'a',
        content: 'x',
        confirm: true,
        proposalId: 'prop-1',
      },
      undefined,
      operator(),
    );
    expect(foreign.isError).toBe(true);
    expect(proposals.apply).not.toHaveBeenCalled();
  });

  it('confirm on a proposal the person already applied reports the final state', async () => {
    const { tool, proposals } = harness();
    proposals.get.mockResolvedValueOnce(pendingRow({ status: 'applied' }));
    const res = parse(
      await tool.writeAgentFile(
        {
          agentId: 'agent-a',
          path: 'a',
          content: 'x',
          confirm: true,
          proposalId: 'prop-1',
        },
        undefined,
        operator(),
      ),
    );
    expect(res.status).toBe('applied');
    expect(proposals.apply).not.toHaveBeenCalled();
  });

  it('create defaults to empty content and proposes with op create', async () => {
    const { tool, proposals } = harness();
    await tool.createAgentFile(
      { agentId: 'agent-a', path: 'notes/todo.md' },
      undefined,
      operator(),
    );
    expect(proposals.propose).toHaveBeenCalledWith(
      expect.objectContaining({ op: 'create', content: '' }),
    );
  });

  it('refuses oversize content before proposing', async () => {
    const { tool, proposals } = harness();
    const res = await tool.writeAgentFile(
      {
        agentId: 'agent-a',
        path: 'big.txt',
        content: 'x'.repeat(1024 * 1024 + 1),
      },
      undefined,
      operator(),
    );
    expect(res.isError).toBe(true);
    expect(proposals.propose).not.toHaveBeenCalled();
  });
});

describe('skip_agent_file_proposal (RANCH-135)', () => {
  it('closes the named proposal without writing, and says how it ended', async () => {
    const { tool, proposals, files } = harness();
    const said = parse(
      await tool.skipAgentFileProposal(
        { agentId: 'agent-a', proposalId: 'prop-1' },
        undefined,
        operator(),
      ),
    );
    expect(proposals.skip).toHaveBeenCalledWith('prop-1', 'agent:agent-ops');
    expect(said.status).toBe('skipped');
    expect(proposals.apply).not.toHaveBeenCalled();
    expect(files.save).not.toHaveBeenCalled();
  });

  it('refuses a proposal of another agent, and an agent the caller does not manage', async () => {
    const { tool, proposals } = harness();
    proposals.get.mockResolvedValue(pendingRow({ agentId: 'agent-b' }));
    const foreign = await tool.skipAgentFileProposal(
      { agentId: 'agent-a', proposalId: 'prop-1' },
      undefined,
      operator(),
    );
    expect(textOf(foreign)).toContain('belongs to another agent');
    const plain = await tool.skipAgentFileProposal(
      { agentId: 'agent-a', proposalId: 'prop-1' },
      undefined,
      plainAgent(),
    );
    expect(textOf(plain)).toContain('Agent agent-a not found');
    expect(proposals.skip).not.toHaveBeenCalled();
  });
});

describe('import_agent_files', () => {
  it('fetches the attachment from the chat agent, stages, plans and proposes a set', async () => {
    const { tool, attachments, files, proposals } = harness();
    const res = parse(
      await tool.importAgentFiles(
        { agentId: 'agent-a', attachmentId: 'att-1' },
        undefined,
        operator(),
      ),
    );
    expect(attachments.fetch).toHaveBeenCalledWith('agent-ops', 'att-1');
    expect(files.putStage).toHaveBeenCalledWith(
      'agent-a',
      expect.any(String),
      expect.any(Buffer),
      expect.objectContaining({ source: 'attachment' }),
    );
    expect(proposals.proposeImport).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'merge' }),
    );
    expect(res.status).toBe('pending');
    expect(res.proposalId).toBe('prop-set');
  });

  it('needs a source and refuses a non-https link and a missing attachment', async () => {
    const { tool, attachments } = harness();
    expect(
      (
        await tool.importAgentFiles(
          { agentId: 'agent-a' },
          undefined,
          operator(),
        )
      ).isError,
    ).toBe(true);
    const http = await tool.importAgentFiles(
      { agentId: 'agent-a', url: 'http://example.com/a.zip' },
      undefined,
      operator(),
    );
    expect(http.isError).toBe(true);
    expect(textOf(http)).toContain('https');
    attachments.fetch.mockResolvedValueOnce(null);
    const missing = await tool.importAgentFiles(
      { agentId: 'agent-a', attachmentId: 'nope' },
      undefined,
      operator(),
    );
    expect(missing.isError).toBe(true);
  });

  it('refuses links with credentials and loopback hosts before any request', async () => {
    const { tool, files } = harness();
    const creds = await tool.importAgentFiles(
      { agentId: 'agent-a', url: 'https://user:pw@example.com/a.zip' },
      undefined,
      operator(),
    );
    expect(creds.isError).toBe(true);
    expect(textOf(creds)).toContain('credentials');
    const loop = await tool.importAgentFiles(
      { agentId: 'agent-a', url: 'https://127.0.0.1/a.zip' },
      undefined,
      operator(),
    );
    expect(loop.isError).toBe(true);
    expect(textOf(loop)).toContain('private address');
    expect(files.putStage).not.toHaveBeenCalled();
  });

  it('confirming a replace with removals needs confirmRemove', async () => {
    const { tool, proposals } = harness();
    proposals.get.mockResolvedValue(
      pendingRow({
        id: 'prop-set',
        kind: 'set',
        op: 'import',
        mode: 'replace',
        path: null,
      }),
    );
    proposals.apply.mockRejectedValueOnce(
      new ProposalNeedsRemoveConfirmError(pendingRow() as never, 3),
    );
    const res = await tool.importAgentFiles(
      { agentId: 'agent-a', confirm: true, proposalId: 'prop-set' },
      undefined,
      operator(),
    );
    expect(res.isError).toBe(true);
    expect(textOf(res)).toContain('remove 3 files');
    proposals.apply.mockResolvedValueOnce(
      pendingRow({ id: 'prop-set', status: 'applied', result: { written: 3 } }),
    );
    const done = parse(
      await tool.importAgentFiles(
        {
          agentId: 'agent-a',
          confirm: true,
          proposalId: 'prop-set',
          confirmRemove: true,
        },
        undefined,
        operator(),
      ),
    );
    expect(done.status).toBe('applied');
    expect(proposals.apply).toHaveBeenLastCalledWith(
      'prop-set',
      expect.objectContaining({ confirmRemove: true }),
    );
  });
});

describe('import_agent_files — selected files (CLEAN-192)', () => {
  const workspace = [
    { path: 'SOUL.md', size: 10, etag: 'aaa' },
    { path: 'skills/a/SKILL.md', size: 20, etag: 'bbb' },
    { path: 'skills/b/SKILL.md', size: 30, etag: 'ccc' },
  ];
  const plain = (id: string, name: string, body = 'new') => ({
    id,
    name,
    mimeType: 'text/markdown',
    size: body.length,
    body: Buffer.from(body),
  });
  function filesHarness() {
    const h = harness();
    (h.files as unknown as Record<string, jest.Mock>).listWithEtags = jest
      .fn()
      .mockResolvedValue(workspace);
    return h;
  }

  it('routes a plain attachment to the files path and proposes a merge set without writing', async () => {
    const h = filesHarness();
    h.attachments.fetch.mockResolvedValue(plain('att-2', 'SOUL.md'));
    const res = parse(
      await h.tool.importAgentFiles(
        { agentId: 'agent-a', attachmentId: 'att-2' },
        undefined,
        operator(),
      ),
    );
    expect(h.files.putStage).toHaveBeenCalledWith(
      'agent-a',
      expect.any(String),
      expect.any(Buffer),
      expect.objectContaining({
        kind: 'files',
        expected: { 'SOUL.md': 'aaa' },
      }),
    );
    expect(h.archive.plan).toHaveBeenCalledWith(
      'agent-a',
      expect.arrayContaining([expect.objectContaining({ path: 'SOUL.md' })]),
      { mode: 'merge', includeSessions: false },
      expect.objectContaining({ wrapperStripped: null }),
    );
    expect(h.proposals.proposeImport).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'merge', includeSessions: false }),
    );
    expect(res.status).toBe('pending');
    expect(res.targets).toEqual(['SOUL.md']);
    expect(
      (h.files as unknown as Record<string, unknown>).putObjectRaw,
    ).toBeUndefined();
  });

  it('refuses two attachments with the same name before staging', async () => {
    const h = filesHarness();
    h.attachments.fetch
      .mockResolvedValueOnce(plain('a1', 'SKILL.md'))
      .mockResolvedValueOnce(plain('a2', 'SKILL.md'));
    const res = await h.tool.importAgentFiles(
      { agentId: 'agent-a', attachmentIds: ['a1', 'a2'] },
      undefined,
      operator(),
    );
    expect(res.isError).toBe(true);
    expect(textOf(res)).toContain('duplicate name');
    expect(h.files.putStage).not.toHaveBeenCalled();
  });

  it('asks instead of guessing when a name is ambiguous, and proceeds with targets', async () => {
    const h = filesHarness();
    h.attachments.fetch.mockResolvedValue(plain('a1', 'SKILL.md'));
    const ask = parse(
      await h.tool.importAgentFiles(
        { agentId: 'agent-a', attachmentIds: ['a1'], targetFolder: 'docs' },
        undefined,
        operator(),
      ),
    );
    expect(ask.status).toBe('needs_choice');
    expect(ask.needsChoice).toEqual([
      {
        name: 'SKILL.md',
        candidates: ['skills/a/SKILL.md', 'skills/b/SKILL.md'],
        addAsNew: 'docs/SKILL.md',
      },
    ]);
    expect(h.proposals.proposeImport).not.toHaveBeenCalled();
    expect(h.files.putStage).not.toHaveBeenCalled();

    const bad = await h.tool.importAgentFiles(
      {
        agentId: 'agent-a',
        attachmentIds: ['a1'],
        targets: [{ name: 'SKILL.md', path: 'skills/other/SKILL.md' }],
      },
      undefined,
      operator(),
    );
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('cannot go to');

    const good = parse(
      await h.tool.importAgentFiles(
        {
          agentId: 'agent-a',
          attachmentIds: ['a1'],
          targets: [{ name: 'SKILL.md', path: 'skills/b/SKILL.md' }],
        },
        undefined,
        operator(),
      ),
    );
    expect(good.status).toBe('pending');
    expect(good.targets).toEqual(['skills/b/SKILL.md']);
  });

  it('refuses replace on the selected-files path', async () => {
    const h = filesHarness();
    h.attachments.fetch.mockResolvedValue(plain('a1', 'SOUL.md'));
    const res = await h.tool.importAgentFiles(
      { agentId: 'agent-a', attachmentIds: ['a1'], mode: 'replace' },
      undefined,
      operator(),
    );
    expect(res.isError).toBe(true);
    expect(textOf(res)).toContain('never remove');
    expect(h.files.putStage).not.toHaveBeenCalled();
  });

  it('still treats a zip attachment as an archive', async () => {
    const h = filesHarness();
    const res = parse(
      await h.tool.importAgentFiles(
        { agentId: 'agent-a', attachmentId: 'att-1' },
        undefined,
        operator(),
      ),
    );
    expect(res.status).toBe('pending');
    expect(h.files.putStage).toHaveBeenCalledWith(
      'agent-a',
      expect.any(String),
      expect.any(Buffer),
      expect.objectContaining({ source: 'attachment' }),
    );
    expect(h.files.putStage.mock.calls[0][3].kind).toBeUndefined();
  });
});

describe('isPrivateAddress', () => {
  it('flags loopback, private and link-local ranges', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '0.0.0.0',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:10.0.0.1',
      '100.64.0.1',
    ]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
  });
  it('lets public addresses through', () => {
    for (const ip of [
      '8.8.8.8',
      '172.32.0.1',
      '2606:4700::1111',
      '93.184.216.34',
    ]) {
      expect(isPrivateAddress(ip)).toBe(false);
    }
  });
});

/**
 * RANCH-79, D24. The archive link is judged by the same check as every
 * other outside address (`setup/outsideAddress`), with no internal host list
 * at all: spellings of an inside address the old range table let through
 * are refused, and a name that answers inside is told from one that does
 * not answer by nobody.
 */
describe('isPrivateAddress: the one judge of an address', () => {
  it.each([
    ['loopback written as a mapped hex address', '::ffff:7f00:1'],
    ['a private range written as a mapped hex address', '::ffff:a00:1'],
    ['the benchmarking range', '198.18.0.1'],
    ['multicast', '224.0.0.1'],
    ['the reserved range', '240.0.0.1'],
    ['a private range behind the NAT64 prefix', '64:ff9b::a00:1'],
  ])('flags %s', (_what, ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });
});

describe('archiveLinkAddress', () => {
  const lookup = (host: string) =>
    host === 'nowhere.example.com'
      ? Promise.reject(new Error('ENOTFOUND'))
      : Promise.resolve([
          {
            address:
              host === 'inside.example.com' ? '10.0.0.8' : '93.184.216.34',
            family: 4,
          },
        ]);
  const said = (url: string) =>
    archiveLinkAddress(url, lookup).then(
      () => '',
      (e: Error) => e.message,
    );

  it('answers with the address that was checked', async () => {
    await expect(
      archiveLinkAddress('https://files.example.com/a.zip', lookup),
    ).resolves.toMatchObject({ address: '93.184.216.34', family: 4 });
  });

  it.each([
    ['plain http', 'http://files.example.com/a.zip', /Only https links/],
    ['a file', 'file:///etc/passwd', /Only https links/],
    [
      'a password in the link',
      'https://bot:hunter2@files.example.com/a.zip',
      /must not carry credentials/,
    ],
    ['a private address', 'https://10.0.0.8/a.zip', /private address/],
    ['this machine', 'https://localhost/a.zip', /private address/],
    [
      'a cluster name',
      'https://files.platform.svc.cluster.local/a.zip',
      /private address/,
    ],
  ])('refuses %s', async (_what, url, sentence) => {
    const message = await said(url);
    expect(message).toMatch(sentence);
    expect(message).not.toContain('hunter2');
    // Nothing here can be allowed by a setting: the sentence does not say so.
    expect(message).not.toMatch(/Internal hosts/);
  });

  it('says the same of a name that answers inside as of one that does not answer', async () => {
    const inside = await said('https://inside.example.com/a.zip');
    const nowhere = await said('https://nowhere.example.com/a.zip');

    expect(inside).toBe(nowhere);
    expect(inside).toMatch(/does not resolve to a public address/);
  });
});
