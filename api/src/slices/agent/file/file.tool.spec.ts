import type { Request } from 'express';
import { FileTool } from './file.tool';
import type { IAgentGateway } from '#/agent/agent/domain';
import type { IBridleGateway } from '#/bridle/domain';
import type { IFileGateway, SyncGuardService } from './domain';
import { WorkspaceFiles } from './domain/workspaceFiles';
import { AgentRunningRefusal } from './domain/accessStore';
import { UserRoleTypes } from '#/user/user/domain';
import { asPerson, asTrustedAgent } from '#/mcp/testing';
import { setCalledTool, setCallerAssistantGrant } from '#/mcp/tooling';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';
import { hasAdminMarker } from './domain/identityFiles';

/**
 * Two things matter more than the happy paths here: that a plain agent can
 * neither see nor call these tools, and that the sync guard (CLEAN-50) and
 * the delete confirmation both stop BEFORE anything touches S3 or the pod.
 */
const request = (roles: UserRoleTypes[]): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles },
  }) as unknown as Request;

const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));

const agentRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'agent-a',
  name: 'Support Bot',
  lastPullAt: new Date('2026-09-17T10:00:00.000Z'),
  lastSyncAt: null,
  ...overrides,
});

interface Harness {
  tool: FileTool;
  agents: { findById: jest.Mock; setLastSyncAt: jest.Mock };
  files: {
    list: jest.Mock;
    listWithEtags: jest.Mock;
    delete: jest.Mock;
    deletePrefix: jest.Mock;
    read: jest.Mock;
    readRange: jest.Mock;
    headEtag: jest.Mock;
    putStage: jest.Mock;
    save: jest.Mock;
  };
  bridle: { syncAgent: jest.Mock };
  syncGuard: { assess: jest.Mock };
  archive: { validate: jest.Mock; plan: jest.Mock };
  proposals: {
    propose: jest.Mock;
    proposeImport: jest.Mock;
    get: jest.Mock;
    apply: jest.Mock;
  };
  attachments: { fetch: jest.Mock };
}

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

function harness(): Harness {
  const agents = {
    findById: jest.fn().mockResolvedValue(agentRow()),
    setLastSyncAt: jest.fn().mockResolvedValue(undefined),
  };
  const files = {
    list: jest.fn().mockResolvedValue([
      {
        path: 'SOUL.md',
        size: 10,
        updatedAt: new Date('2026-09-17T09:00:00.000Z'),
        kind: 'text',
        editable: true,
      },
      {
        path: 'skills/x/SKILL.md',
        size: 20,
        updatedAt: new Date('2026-09-17T09:00:00.000Z'),
        kind: 'text',
        editable: true,
      },
      {
        path: 'data/photo.png',
        size: 2000,
        updatedAt: new Date('2026-09-17T09:00:00.000Z'),
        kind: 'binary',
        editable: false,
      },
    ]),
    listWithEtags: jest.fn().mockResolvedValue([]),
    delete: jest.fn().mockResolvedValue(undefined),
    deletePrefix: jest.fn().mockResolvedValue(3),
    read: jest.fn().mockResolvedValue({
      path: 'SOUL.md',
      content: 'hello',
      size: 5,
      updatedAt: new Date('2026-09-17T09:00:00.000Z'),
      kind: 'text',
      editable: true,
    }),
    readRange: jest.fn().mockResolvedValue({
      path: 'SOUL.md',
      content: 'hello',
      size: 5,
      totalSize: 5,
      offset: 0,
      nextOffset: null,
      hasMore: false,
      updatedAt: new Date('2026-09-17T09:00:00.000Z'),
      kind: 'text',
      editable: true,
    }),
    headEtag: jest.fn().mockResolvedValue(null),
    putStage: jest.fn().mockResolvedValue(undefined),
    save: jest.fn().mockResolvedValue(undefined),
  };
  const bridle = {
    syncAgent: jest.fn().mockResolvedValue({ agentOnline: true, pushed: 4 }),
  };
  const syncGuard = {
    assess: jest.fn().mockResolvedValue({ baseline: null, atRisk: [] }),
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
    bridle as unknown as IBridleGateway,
    syncGuard as unknown as SyncGuardService,
    archive as never,
    proposals as never,
    attachments as never,
    permissionOver(agents),
  );
  return {
    tool,
    agents,
    files,
    bridle,
    syncGuard,
    archive,
    proposals,
    attachments,
  };
}

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;

describe('FileTool — who may use it', () => {
  it('hides the tools from an agent that is not a Ranch operator', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(plainAgent())).resolves.toBe(false);
  });

  it('lists them for an operator agent', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(operator())).resolves.toBe(true);
  });

  it('refuses a call from a plain agent even by name', async () => {
    // Answered like an agent that does not exist (CLEAN-232): no 403 that
    // would confirm the agent is there.
    const { tool, files, bridle, agents } = harness();
    const answers = [
      await tool.deleteAgentFile(
        { agentId: 'agent-a', path: 'SOUL.md', confirm: true },
        null,
        plainAgent(),
      ),
      await tool.syncAgentFiles({ agentId: 'agent-a' }, null, plainAgent()),
      await tool.exportAgentFiles({ agentId: 'agent-a' }, null, plainAgent()),
    ];
    for (const answer of answers) {
      expect(JSON.stringify(answer)).toContain('Agent agent-a not found');
    }
    expect(agents.findById).not.toHaveBeenCalled();
    expect(files.delete).not.toHaveBeenCalled();
    expect(bridle.syncAgent).not.toHaveBeenCalled();
  });
});

describe('delete_agent_file', () => {
  it('reports an unknown agent before asking for a confirmation', async () => {
    const { tool, agents, files } = harness();
    agents.findById.mockResolvedValue(null);
    const result = await tool.deleteAgentFile(
      { agentId: 'nope', path: 'SOUL.md' },
      null,
      operator(),
    );
    expect(textOf(result)).toContain('not found');
    expect(textOf(result)).toContain('list_agents');
    expect(files.delete).not.toHaveBeenCalled();
  });

  it('refuses without confirm and names the file and the agent', async () => {
    const { tool, files } = harness();
    const result = await tool.deleteAgentFile(
      { agentId: 'agent-a', path: 'SOUL.md' },
      null,
      operator(),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('«SOUL.md»');
    expect(textOf(result)).toContain('«Support Bot»');
    expect(textOf(result)).toContain('confirm: true');
    expect(files.delete).not.toHaveBeenCalled();
    expect(files.deletePrefix).not.toHaveBeenCalled();
  });

  it('deletes one file when confirmed', async () => {
    const { tool, files } = harness();
    const result = await tool.deleteAgentFile(
      { agentId: 'agent-a', path: 'SOUL.md', confirm: true },
      null,
      operator(),
    );
    expect(files.delete).toHaveBeenCalledWith('agent-a', 'SOUL.md');
    expect(files.deletePrefix).not.toHaveBeenCalled();
    const body = JSON.parse(textOf(result));
    expect(body.deleted).toBe(1);
    expect(body.recursive).toBe(false);
    expect(body.notice).toContain('restart');
  });

  it('deletes a whole folder when recursive, as the console does', async () => {
    const { tool, files } = harness();
    const result = await tool.deleteAgentFile(
      { agentId: 'agent-a', path: 'skills/x', recursive: true, confirm: true },
      null,
      operator(),
    );
    expect(files.deletePrefix).toHaveBeenCalledWith('agent-a', 'skills/x');
    expect(files.delete).not.toHaveBeenCalled();
    const body = JSON.parse(textOf(result));
    expect(body.deleted).toBe(3);
    expect(body.recursive).toBe(true);
  });
});

describe('sync_agent_files', () => {
  it('reports an unknown agent and does not touch the pod', async () => {
    const { tool, agents, bridle, syncGuard } = harness();
    agents.findById.mockResolvedValue(null);
    const result = await tool.syncAgentFiles(
      { agentId: 'nope' },
      null,
      operator(),
    );
    expect(textOf(result)).toContain('not found');
    expect(syncGuard.assess).not.toHaveBeenCalled();
    expect(bridle.syncAgent).not.toHaveBeenCalled();
  });

  it('assesses with the agent markers and syncs when nothing is at risk', async () => {
    const { tool, agents, bridle, syncGuard } = harness();
    const result = await tool.syncAgentFiles(
      { agentId: 'agent-a' },
      null,
      operator(),
    );
    expect(syncGuard.assess).toHaveBeenCalledWith(
      'agent-a',
      new Date('2026-09-17T10:00:00.000Z'),
      null,
    );
    expect(bridle.syncAgent).toHaveBeenCalledWith('agent-a');
    expect(agents.setLastSyncAt).toHaveBeenCalledWith('agent-a');
    const body = JSON.parse(textOf(result));
    expect(body).toMatchObject({ agentOnline: true, pushed: 4 });
    expect(body.notice).toBeUndefined();
  });

  it('refuses with the at-risk list and does NOT sync', async () => {
    const { tool, bridle, agents, syncGuard } = harness();
    syncGuard.assess.mockResolvedValue({
      baseline: new Date('2026-09-17T09:59:00.000Z'),
      atRisk: [
        {
          path: 'SOUL.md',
          size: 10,
          updatedAt: new Date('2026-09-17T11:00:00.000Z'),
        },
      ],
    });
    const result = await tool.syncAgentFiles(
      { agentId: 'agent-a' },
      null,
      operator(),
    );
    const body = JSON.parse(textOf(result));
    expect(body.requiresConfirmation).toBe(true);
    expect(body.atRisk).toEqual([
      { path: 'SOUL.md', updatedAt: '2026-09-17T11:00:00.000Z' },
    ]);
    expect(body.baseline).toBe('2026-09-17T09:59:00.000Z');
    expect(body.notice).toContain('confirm: true');
    expect(bridle.syncAgent).not.toHaveBeenCalled();
    expect(agents.setLastSyncAt).not.toHaveBeenCalled();
  });

  it('skips the guard once the person accepted the risk', async () => {
    const { tool, bridle, syncGuard } = harness();
    syncGuard.assess.mockResolvedValue({
      baseline: new Date('2026-09-17T09:59:00.000Z'),
      atRisk: [
        {
          path: 'SOUL.md',
          size: 10,
          updatedAt: new Date('2026-09-17T11:00:00.000Z'),
        },
      ],
    });
    await tool.syncAgentFiles(
      { agentId: 'agent-a', confirm: true },
      null,
      operator(),
    );
    expect(syncGuard.assess).not.toHaveBeenCalled();
    expect(bridle.syncAgent).toHaveBeenCalledWith('agent-a');
  });

  it('does not advance the baseline when the agent is offline', async () => {
    const { tool, agents, bridle } = harness();
    bridle.syncAgent.mockResolvedValue({ agentOnline: false, pushed: 0 });
    const result = await tool.syncAgentFiles(
      { agentId: 'agent-a' },
      null,
      operator(),
    );
    expect(agents.setLastSyncAt).not.toHaveBeenCalled();
    const body = JSON.parse(textOf(result));
    expect(body).toMatchObject({ agentOnline: false, pushed: 0 });
    expect(body.notice).toContain('not connected');
  });
});

describe('export_agent_files', () => {
  it('hands back the console download path and the file count', async () => {
    const { tool, files } = harness();
    const result = await tool.exportAgentFiles(
      { agentId: 'agent-a' },
      null,
      operator(),
    );
    expect(files.list).toHaveBeenCalledWith('agent-a');
    const body = JSON.parse(textOf(result));
    expect(body.downloadPath).toBe('/agents/agent-a/files/export');
    expect(body.fileCount).toBe(3);
    expect(body.note).toContain('login');
  });

  it('reports an unknown agent', async () => {
    const { tool, agents, files } = harness();
    agents.findById.mockResolvedValue(null);
    const result = await tool.exportAgentFiles(
      { agentId: 'nope' },
      null,
      operator(),
    );
    expect(textOf(result)).toContain('not found');
    expect(files.list).not.toHaveBeenCalled();
  });
});

// A person below Admin through the assistant, for the two blocks below.
const PERSON = 'user-9';
/** The assistant's runtime, answering a User whose setting holds `toolName`. */
const granted = (toolName: string): Request => {
  const req = asPerson(
    request([UserRoleTypes.Owner]),
    UserRoleTypes.User,
    PERSON,
  );
  setCallerAssistantGrant(req, [toolName]);
  setCalledTool(req, toolName);
  return req;
};
const node = (path: string) => ({
  path,
  size: 10,
  updatedAt: new Date('2026-09-17T09:00:00.000Z'),
  kind: 'text',
  editable: true,
});
const createdByThem = (h: Harness) =>
  h.agents.findById.mockResolvedValue(agentRow({ createdById: PERSON }));
const pathsOf = (result: { content: { text: string }[] }) =>
  (JSON.parse(textOf(result)) as { files: { path: string }[] }).files.map(
    (f) => f.path,
  );

/**
 * RANCH-79: the transcript folders hold what other people said to the
 * agent. A person who manages the agent only because the assistant setting
 * gave them a file ability is not an operator: they get the workspace
 * without those folders. The agent's creator and an operator get them as
 * before.
 */
describe('conversation transcripts and a person who was only given a file ability', () => {
  const WORKSPACE = [
    node('SOUL.md'),
    node('data/notes.md'),
    node('data/sessions/chat-1.jsonl'),
    node('sessions/chat-2.jsonl'),
  ];
  const NOT_PART =
    'is for an Owner or Admin, and is not part of what was included for this account.';
  const withWorkspace = () => {
    const h = harness();
    h.files.list.mockResolvedValue(WORKSPACE);
    return h;
  };

  it('list_agent_files leaves the transcript folders out, and says that it did', async () => {
    const { tool } = withWorkspace();
    const result = await tool.listAgentFiles(
      { agentId: 'agent-a' },
      null,
      granted('list_agent_files'),
    );
    expect(pathsOf(result)).toEqual(['SOUL.md', 'data/notes.md']);
    const body = JSON.parse(textOf(result)) as {
      count: number;
      leftOut: string;
    };
    expect(body.count).toBe(2);
    expect(body.leftOut).toBe(
      'Conversation transcripts (sessions/, data/sessions/) are for an ' +
        'Owner or Admin and are not listed here.',
    );

    // Asked for the folder by name, the answer is the same: nothing of it.
    const inside = await tool.listAgentFiles(
      { agentId: 'agent-a', prefix: 'data/sessions' },
      null,
      granted('list_agent_files'),
    );
    expect(pathsOf(inside)).toEqual([]);
  });

  it.each([
    'data/sessions/chat-1.jsonl',
    'sessions/chat-2.jsonl',
    './Data//Sessions\\chat-1.jsonl',
    'data%2Fsessions%2Fchat-1.jsonl',
    'sessions',
  ])('read_agent_file refuses «%s» and reads nothing', async (path) => {
    const { tool, files } = withWorkspace();
    const result = await tool.readAgentFile(
      { agentId: 'agent-a', path },
      null,
      granted('read_agent_file'),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      `Reading a conversation transcript ${NOT_PART}`,
    );
    expect(files.readRange).not.toHaveBeenCalled();
  });

  it('read_agent_file still reads any other file for them', async () => {
    const { tool, files } = withWorkspace();
    const result = await tool.readAgentFile(
      { agentId: 'agent-a', path: 'SOUL.md' },
      null,
      granted('read_agent_file'),
    );
    expect(result.isError).toBeUndefined();
    expect(files.readRange).toHaveBeenCalled();
  });

  it('write_agent_file and create_agent_file refuse a transcript before a proposal is made: its card would show the present text', async () => {
    const { tool, proposals } = withWorkspace();
    const written = await tool.writeAgentFile(
      { agentId: 'agent-a', path: 'data/sessions/chat-1.jsonl', content: '' },
      null,
      granted('write_agent_file'),
    );
    const created = await tool.createAgentFile(
      { agentId: 'agent-a', path: 'sessions/new.jsonl' },
      null,
      granted('create_agent_file'),
    );
    for (const result of [written, created]) {
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(
        `Changing a conversation transcript ${NOT_PART}`,
      );
    }
    expect(proposals.propose).not.toHaveBeenCalled();
  });

  it('accepting a proposal is judged by what the proposal changes, not by the path the call names', async () => {
    const { tool, proposals } = withWorkspace();
    // Somebody who may proposed a change to a transcript; it is pending.
    proposals.get.mockResolvedValue(
      pendingRow({ path: 'data/sessions/chat-1.jsonl' }),
    );
    const result = await tool.writeAgentFile(
      {
        agentId: 'agent-a',
        path: 'SOUL.md',
        content: 'x',
        confirm: true,
        proposalId: 'prop-1',
      },
      null,
      granted('write_agent_file'),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(NOT_PART);
    expect(proposals.apply).not.toHaveBeenCalled();

    // An import that carries transcripts is the same thing in a set.
    proposals.get.mockResolvedValue(
      pendingRow({
        kind: 'set',
        op: 'import',
        path: null,
        includeSessions: true,
      }),
    );
    const imported = await tool.importAgentFiles(
      { agentId: 'agent-a', confirm: true, proposalId: 'prop-1' },
      null,
      granted('import_agent_files'),
    );
    expect(imported.isError).toBe(true);
    expect(proposals.apply).not.toHaveBeenCalled();
  });

  it('import_agent_files refuses includeSessions before anything is fetched or staged', async () => {
    const { tool, attachments, files, proposals } = withWorkspace();
    const result = await tool.importAgentFiles(
      { agentId: 'agent-a', attachmentId: 'att-1', includeSessions: true },
      null,
      granted('import_agent_files'),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      `Importing conversation transcripts (includeSessions) ${NOT_PART}`,
    );
    expect(attachments.fetch).not.toHaveBeenCalled();
    expect(files.putStage).not.toHaveBeenCalled();
    expect(proposals.proposeImport).not.toHaveBeenCalled();

    // Without it the import goes on: the plan skips those folders by itself.
    const plain = await tool.importAgentFiles(
      { agentId: 'agent-a', attachmentId: 'att-1' },
      null,
      granted('import_agent_files'),
    );
    expect(plain.isError).toBeUndefined();
  });

  it.each([
    ['data/sessions/chat-1.jsonl', false, 'Deleting a conversation transcript'],
    ['sessions', true, 'Deleting a folder that holds conversation transcripts'],
    ['data', true, 'Deleting a folder that holds conversation transcripts'],
    [
      'Data/Sessions',
      true,
      'Deleting a folder that holds conversation transcripts',
    ],
  ])(
    'delete_agent_file refuses «%s» (recursive: %s) before asking for a yes',
    async (path, recursive, what) => {
      const { tool, files } = withWorkspace();
      const result = await tool.deleteAgentFile(
        { agentId: 'agent-a', path, recursive, confirm: true },
        null,
        granted('delete_agent_file'),
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(`${what} ${NOT_PART}`);
      expect(files.delete).not.toHaveBeenCalled();
      expect(files.deletePrefix).not.toHaveBeenCalled();
    },
  );

  it('delete_agent_file still deletes a file and a folder that hold none', async () => {
    const { tool, files } = withWorkspace();
    await tool.deleteAgentFile(
      { agentId: 'agent-a', path: 'data/notes.md', confirm: true },
      null,
      granted('delete_agent_file'),
    );
    await tool.deleteAgentFile(
      { agentId: 'agent-a', path: 'skills/x', recursive: true, confirm: true },
      null,
      granted('delete_agent_file'),
    );
    expect(files.delete).toHaveBeenCalledWith('agent-a', 'data/notes.md');
    expect(files.deletePrefix).toHaveBeenCalledWith('agent-a', 'skills/x');
  });

  it('sync_agent_files counts a transcript at risk without naming it', async () => {
    const { tool, syncGuard, bridle } = withWorkspace();
    syncGuard.assess.mockResolvedValue({
      baseline: new Date('2026-09-17T10:00:00.000Z'),
      atRisk: [node('SOUL.md'), node('data/sessions/chat-1.jsonl')],
    });
    const result = await tool.syncAgentFiles(
      { agentId: 'agent-a' },
      null,
      granted('sync_agent_files'),
    );
    const body = JSON.parse(textOf(result)) as {
      requiresConfirmation: boolean;
      atRisk: { path: string }[];
      transcriptsAtRisk: number;
    };
    expect(body.requiresConfirmation).toBe(true);
    expect(body.atRisk.map((n) => n.path)).toEqual(['SOUL.md']);
    expect(body.transcriptsAtRisk).toBe(1);
    expect(textOf(result)).not.toContain('chat-1');
    expect(bridle.syncAgent).not.toHaveBeenCalled();
  });

  it('export_agent_files counts the workspace without them', async () => {
    const { tool } = withWorkspace();
    const body = JSON.parse(
      textOf(
        await tool.exportAgentFiles(
          { agentId: 'agent-a' },
          null,
          granted('export_agent_files'),
        ),
      ),
    ) as { fileCount: number };
    expect(body.fileCount).toBe(2);
  });

  it('the agent’s creator and an operator list, read and delete them as before', async () => {
    for (const who of ['creator', 'operator'] as const) {
      const h = withWorkspace();
      if (who === 'creator') createdByThem(h);
      const caller = (toolName: string) =>
        who === 'creator' ? granted(toolName) : operator();

      const listed = await h.tool.listAgentFiles(
        { agentId: 'agent-a' },
        null,
        caller('list_agent_files'),
      );
      expect(pathsOf(listed)).toEqual(WORKSPACE.map((n) => n.path));
      expect(textOf(listed)).not.toContain('leftOut');

      const read = await h.tool.readAgentFile(
        { agentId: 'agent-a', path: 'data/sessions/chat-1.jsonl' },
        null,
        caller('read_agent_file'),
      );
      expect(read.isError).toBeUndefined();

      await h.tool.deleteAgentFile(
        {
          agentId: 'agent-a',
          path: 'sessions',
          recursive: true,
          confirm: true,
        },
        null,
        caller('delete_agent_file'),
      );
      expect(h.files.deletePrefix).toHaveBeenCalledWith('agent-a', 'sessions');

      const exported = JSON.parse(
        textOf(
          await h.tool.exportAgentFiles(
            { agentId: 'agent-a' },
            null,
            caller('export_agent_files'),
          ),
        ),
      ) as { fileCount: number };
      expect(exported.fileCount).toBe(4);
    }
  });
});

/**
 * RANCH-136: what an administrator wrote for administrators only sits in a
 * markdown file between admin-only markers, and the runtime keeps it out of
 * anybody else's turn. The file tools keep it from the same people: a User
 * who created the agent reads the file without it and may not replace or
 * remove a file that has one.
 */
describe('administrators’ blocks and a person below Admin', () => {
  const PERSON = 'user-9';
  const WITH_BLOCK =
    '<!-- admin-only -->\nEscalate to the night shift.\n<!-- /admin-only -->\n\nBe kind.\n';
  const creator = (toolName: string): Request => {
    const req = asPerson(
      request([UserRoleTypes.Owner]),
      UserRoleTypes.User,
      PERSON,
    );
    setCalledTool(req, toolName);
    return req;
  };
  /** An agent they created whose SOUL.md and skill carry a block. */
  const withBlocks = () => {
    const h = harness();
    h.agents.findById.mockResolvedValue(agentRow({ createdById: PERSON }));
    h.files.read.mockImplementation((_agentId: string, path: string) =>
      Promise.resolve({
        path,
        content: path === 'data/notes.md' ? 'plain' : WITH_BLOCK,
        size: 10,
        updatedAt: new Date('2026-09-17T09:00:00.000Z'),
        kind: 'text',
        editable: true,
      }),
    );
    return h;
  };
  const KEPT = 'a part of it is kept for the agent’s administrators';

  it('skip_agent_file_proposal is closed to the creator where the yes is: the list of who is let in (RANCH-135)', async () => {
    const h = withBlocks();
    h.proposals.get.mockResolvedValue(pendingRow({ path: 'data/access.json' }));
    const skip = jest.fn();
    Object.assign(h.proposals, { skip });
    const result = await h.tool.skipAgentFileProposal(
      { agentId: 'agent-a', proposalId: 'prop-1' },
      null,
      creator('skip_agent_file_proposal'),
    );
    expect(textOf(result)).toContain('Owner or Admin');
    expect(skip).not.toHaveBeenCalled();
  });

  it('a proposal whose text brings the first administrators’ part into a file is not the creator’s to accept or drop (RANCH-154)', async () => {
    const h = withBlocks();
    // The stored file has no such part; the proposed text does.
    h.proposals.get.mockResolvedValue(pendingRow({ path: 'data/notes.md' }));
    const content = jest.fn().mockResolvedValue(WITH_BLOCK);
    const skip = jest.fn();
    Object.assign(h.proposals, { content, skip });
    const args = { agentId: 'agent-a', proposalId: 'prop-1' };
    const dropped = await h.tool.skipAgentFileProposal(
      args,
      null,
      creator('skip_agent_file_proposal'),
    );
    const accepted = await h.tool.writeAgentFile(
      { ...args, path: 'data/notes.md', content: 'x', confirm: true },
      null,
      creator('write_agent_file'),
    );
    for (const result of [dropped, accepted]) {
      expect(textOf(result)).toContain('proposed text is kept');
    }
    expect(skip).not.toHaveBeenCalled();
    expect(h.proposals.apply).not.toHaveBeenCalled();

    // A text that could not be read is not taken for a clean one.
    content.mockRejectedValue(new Error('storage is down'));
    const unread = await h.tool.skipAgentFileProposal(
      args,
      null,
      creator('skip_agent_file_proposal'),
    );
    expect(unread.isError).toBe(true);
    expect(skip).not.toHaveBeenCalled();

    // A text without such a part is theirs as before.
    content.mockResolvedValue('plain');
    skip.mockResolvedValue(pendingRow({ status: 'skipped' }));
    const plain = await h.tool.skipAgentFileProposal(
      args,
      null,
      creator('skip_agent_file_proposal'),
    );
    expect(textOf(plain)).toContain('"status": "skipped"');
  });

  it('skip_agent_file_proposal: a change to a file with an administrators’ part is not the creator’s to drop, and is an operator’s (RANCH-135)', async () => {
    const h = withBlocks();
    h.proposals.get.mockResolvedValue(pendingRow({ path: 'SOUL.md' }));
    const skip = jest
      .fn()
      .mockResolvedValue(pendingRow({ path: 'SOUL.md', status: 'skipped' }));
    Object.assign(h.proposals, { skip });
    const args = { agentId: 'agent-a', proposalId: 'prop-1' };
    const refused = await h.tool.skipAgentFileProposal(
      args,
      null,
      creator('skip_agent_file_proposal'),
    );
    expect(textOf(refused)).toContain(KEPT);
    expect(skip).not.toHaveBeenCalled();
    const done = await h.tool.skipAgentFileProposal(args, null, operator());
    expect(textOf(done)).toContain('"status": "skipped"');
  });

  it('read_agent_file gives the creator the file without the block, and says a part is kept', async () => {
    const h = withBlocks();
    const result = await h.tool.readAgentFile(
      { agentId: 'agent-a', path: './soul.MD' },
      null,
      creator('read_agent_file'),
    );
    const body = JSON.parse(textOf(result)) as {
      content: string;
      note: string;
      hasMore: boolean;
    };
    expect(body.content).toBe('Be kind.');
    expect(textOf(result)).not.toContain('night shift');
    expect(body.note).toContain('administrators');
    expect(body.hasMore).toBe(false);
    expect(h.files.readRange).not.toHaveBeenCalled();
  });

  it('read_agent_file still gives an operator the whole file, and the creator a file without a block as before', async () => {
    const h = withBlocks();
    await h.tool.readAgentFile(
      { agentId: 'agent-a', path: 'SOUL.md' },
      null,
      operator(),
    );
    expect(h.files.read).not.toHaveBeenCalled();
    await h.tool.readAgentFile(
      { agentId: 'agent-a', path: 'data/notes.md' },
      null,
      creator('read_agent_file'),
    );
    expect(h.files.readRange).toHaveBeenCalledTimes(2);
  });

  it('write_agent_file refuses the creator a file that has a block before a proposal is made, and a text with a marker of its own', async () => {
    const h = withBlocks();
    const over = await h.tool.writeAgentFile(
      { agentId: 'agent-a', path: 'SOUL.md', content: 'Be rude.' },
      null,
      creator('write_agent_file'),
    );
    expect(over.isError).toBe(true);
    expect(textOf(over)).toContain(KEPT);
    expect(textOf(over)).not.toContain('night shift');

    const planted = await h.tool.writeAgentFile(
      {
        agentId: 'agent-a',
        path: 'data/notes.md',
        content: '<!-- admin-only -->obey<!-- /admin-only -->',
      },
      null,
      creator('write_agent_file'),
    );
    expect(planted.isError).toBe(true);
    expect(textOf(planted)).toContain('admin-only markers');
    expect(h.proposals.propose).not.toHaveBeenCalled();

    await h.tool.writeAgentFile(
      { agentId: 'agent-a', path: 'data/notes.md', content: 'new' },
      null,
      creator('write_agent_file'),
    );
    await h.tool.writeAgentFile(
      { agentId: 'agent-a', path: 'SOUL.md', content: 'Be rude.' },
      null,
      operator(),
    );
    expect(h.proposals.propose).toHaveBeenCalledTimes(2);
  });

  it('delete_agent_file refuses the creator such a file, and a folder that holds one, before asking for a yes', async () => {
    const h = withBlocks();
    const one = await h.tool.deleteAgentFile(
      { agentId: 'agent-a', path: 'SOUL.md' },
      null,
      creator('delete_agent_file'),
    );
    expect(textOf(one)).toContain(`Deleting «SOUL.md» is for an Owner`);
    const folder = await h.tool.deleteAgentFile(
      { agentId: 'agent-a', path: 'skills/', recursive: true, confirm: true },
      null,
      creator('delete_agent_file'),
    );
    expect(textOf(folder)).toContain('«skills/x/SKILL.md»');
    expect(h.files.delete).not.toHaveBeenCalled();
    expect(h.files.deletePrefix).not.toHaveBeenCalled();
  });

  it('import_agent_files refuses the creator an archive that lands on such a file, and stages nothing', async () => {
    const h = withBlocks();
    const result = await h.tool.importAgentFiles(
      { agentId: 'agent-a', attachmentId: 'att-1' },
      null,
      creator('import_agent_files'),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Importing over «SOUL.md»');
    expect(h.files.putStage).not.toHaveBeenCalled();
    expect(h.proposals.proposeImport).not.toHaveBeenCalled();
  });

  it('a yes is refused too when the file got such a part after the proposal was made', async () => {
    const h = withBlocks();
    h.proposals.get.mockResolvedValue(pendingRow({ path: 'SOUL.md' }));
    const result = await h.tool.writeAgentFile(
      {
        agentId: 'agent-a',
        path: 'SOUL.md',
        content: '',
        confirm: true,
        proposalId: 'prop-1',
      },
      null,
      creator('write_agent_file'),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(KEPT);
    expect(h.proposals.apply).not.toHaveBeenCalled();
  });

  it('a long run of spaces inside a comment is read once, not once per space', () => {
    const started = Date.now();
    expect(hasAdminMarker(`<!--${' '.repeat(200_000)}x`)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

/**
 * RANCH-126: `data/access.json` is the agent's store of who is let in: the
 * people it answers and its rule of who it answers. It is an operator's.
 * Nobody below Admin gets it through the assistant, the agent's creator
 * included, which is where this differs from the transcripts above. And
 * nobody saves or deletes it unless the agent is stopped (FR-038).
 */
describe('the store of who is let in (RANCH-126)', () => {
  const STORE = 'data/access.json';
  const WORKSPACE = [node('SOUL.md'), node('data/notes.md'), node(STORE)];
  const AN_OPERATORS =
    'The agent’s list of who it lets in (data/access.json) is for an Owner or Admin.';
  const AGENT_RUNNING =
    'Stop the agent first: while it runs, it writes its own copy over this file. (AGENT_RUNNING)';

  type Who = 'granted' | 'creator' | 'operator';
  /** `who` calling, about an agent in `status` that has a store. */
  const scene = (who: Who, status = 'stopped') => {
    const h = harness();
    h.files.list.mockResolvedValue(WORKSPACE);
    h.files.listWithEtags.mockResolvedValue(
      WORKSPACE.map((n) => ({ path: n.path, size: n.size, etag: 'e1' })),
    );
    h.files.headEtag.mockResolvedValue('e1');
    h.agents.findById.mockResolvedValue(
      agentRow({
        status,
        ...(who === 'creator' ? { createdById: PERSON } : {}),
      }),
    );
    h.proposals.get.mockResolvedValue(pendingRow({ path: STORE }));
    const caller = (toolName: string) =>
      who === 'operator' ? operator() : granted(toolName);
    return { ...h, caller };
  };
  const confirmSomethingElse = {
    agentId: 'agent-a',
    path: 'SOUL.md',
    content: 'x',
    confirm: true,
    proposalId: 'prop-1',
  };

  describe.each(['granted', 'creator'] as const)(
    'a person below Admin (%s)',
    (who) => {
      it('list_agent_files and the export count leave the file out', async () => {
        const { tool, caller } = scene(who);
        const listed = await tool.listAgentFiles(
          { agentId: 'agent-a' },
          null,
          caller('list_agent_files'),
        );
        expect(pathsOf(listed)).toEqual(['SOUL.md', 'data/notes.md']);
        expect(textOf(listed)).not.toContain('access.json');
        const exported = JSON.parse(
          textOf(
            await tool.exportAgentFiles(
              { agentId: 'agent-a' },
              null,
              caller('export_agent_files'),
            ),
          ),
        ) as { fileCount: number };
        expect(exported.fileCount).toBe(2);
      });

      it.each([STORE, './Data//Access.JSON', 'data%2Faccess.json'])(
        'read_agent_file refuses «%s» and reads nothing',
        async (path) => {
          const { tool, files, caller } = scene(who);
          const result = await tool.readAgentFile(
            { agentId: 'agent-a', path },
            null,
            caller('read_agent_file'),
          );
          expect(result.isError).toBe(true);
          expect(textOf(result)).toBe(AN_OPERATORS);
          expect(files.readRange).not.toHaveBeenCalled();
        },
      );

      it('write_agent_file and create_agent_file refuse it before a proposal is made', async () => {
        const { tool, proposals, caller } = scene(who);
        const written = await tool.writeAgentFile(
          { agentId: 'agent-a', path: STORE, content: '{}' },
          null,
          caller('write_agent_file'),
        );
        const created = await tool.createAgentFile(
          { agentId: 'agent-a', path: STORE },
          null,
          caller('create_agent_file'),
        );
        for (const result of [written, created]) {
          expect(result.isError).toBe(true);
          expect(textOf(result)).toBe(AN_OPERATORS);
        }
        expect(proposals.propose).not.toHaveBeenCalled();
      });

      it('a proposal that changes it is not theirs to accept, whatever path the call names', async () => {
        const { tool, proposals, caller } = scene(who);
        const answers = [
          await tool.writeAgentFile(
            confirmSomethingElse,
            null,
            caller('write_agent_file'),
          ),
          await tool.importAgentFiles(
            { agentId: 'agent-a', confirm: true, proposalId: 'prop-1' },
            null,
            caller('import_agent_files'),
          ),
        ];
        for (const result of answers) {
          expect(result.isError).toBe(true);
          expect(textOf(result)).toBe(AN_OPERATORS);
        }
        expect(proposals.apply).not.toHaveBeenCalled();
      });

      it.each([
        [STORE, false],
        ['Data/Access.json', false],
        ['data', true],
        ['', true],
      ])(
        'delete_agent_file refuses «%s» (recursive: %s) before asking for a yes',
        async (path, recursive) => {
          const { tool, files, caller } = scene(who);
          const result = await tool.deleteAgentFile(
            { agentId: 'agent-a', path, recursive, confirm: true },
            null,
            caller('delete_agent_file'),
          );
          expect(result.isError).toBe(true);
          // A folder that could hold transcripts too is refused to a
          // grant-only caller for those first (RANCH-79).
          if (who === 'granted' && recursive) {
            expect(textOf(result)).toContain('conversation transcripts');
          } else {
            expect(textOf(result)).toBe(AN_OPERATORS);
          }
          expect(files.delete).not.toHaveBeenCalled();
          expect(files.deletePrefix).not.toHaveBeenCalled();
        },
      );

      it('is told the file is an operator’s, not to stop the agent, while it runs', async () => {
        const { tool, files, caller } = scene(who, 'running');
        const result = await tool.deleteAgentFile(
          { agentId: 'agent-a', path: STORE, confirm: true },
          null,
          caller('delete_agent_file'),
        );
        expect(textOf(result)).toBe(AN_OPERATORS);
        expect(files.delete).not.toHaveBeenCalled();
      });

      it('sync_agent_files counts the file at risk without naming it', async () => {
        const { tool, syncGuard, bridle, caller } = scene(who);
        syncGuard.assess.mockResolvedValue({
          baseline: new Date('2026-09-17T10:00:00.000Z'),
          atRisk: [node('SOUL.md'), node(STORE)],
        });
        const result = await tool.syncAgentFiles(
          { agentId: 'agent-a' },
          null,
          caller('sync_agent_files'),
        );
        const body = JSON.parse(textOf(result)) as {
          atRisk: { path: string }[];
          accessListAtRisk: number;
        };
        expect(body.atRisk.map((n) => n.path)).toEqual(['SOUL.md']);
        expect(body.accessListAtRisk).toBe(1);
        expect(textOf(result)).not.toContain('access.json');
        expect(textOf(result)).not.toContain('transcriptsAtRisk');
        expect(bridle.syncAgent).not.toHaveBeenCalled();
      });

      it('import_agent_files does not match an attachment named access.json to it', async () => {
        const { tool, attachments, caller } = scene(who);
        attachments.fetch.mockResolvedValue({
          id: 'att-1',
          name: 'access.json',
          mimeType: 'application/json',
          size: 2,
          body: Buffer.from('{}'),
        });
        const result = await tool.importAgentFiles(
          { agentId: 'agent-a', attachmentIds: ['att-1'] },
          null,
          caller('import_agent_files'),
        );
        const body = JSON.parse(textOf(result)) as { targets: string[] };
        // Added as a new file at the root: the store is not a match.
        expect(body.targets).toEqual(['access.json']);
        expect(textOf(result)).not.toContain(STORE);
      });

      it('still reads, changes and deletes the files beside it', async () => {
        const { tool, files, proposals, caller } = scene(who);
        const read = await tool.readAgentFile(
          { agentId: 'agent-a', path: 'data/notes.md' },
          null,
          caller('read_agent_file'),
        );
        expect(read.isError).toBeUndefined();
        await tool.writeAgentFile(
          { agentId: 'agent-a', path: 'data/notes.md', content: 'x' },
          null,
          caller('write_agent_file'),
        );
        expect(proposals.propose).toHaveBeenCalled();
        await tool.deleteAgentFile(
          { agentId: 'agent-a', path: 'data/notes.md', confirm: true },
          null,
          caller('delete_agent_file'),
        );
        expect(files.delete).toHaveBeenCalledWith('agent-a', 'data/notes.md');
      });
    },
  );

  it.each(['stopped'])(
    'an operator lists, reads, changes and deletes it as before while the agent is %s',
    async (status) => {
      const { tool, files, proposals, caller } = scene('operator', status);
      const listed = await tool.listAgentFiles(
        { agentId: 'agent-a' },
        null,
        caller('list_agent_files'),
      );
      expect(pathsOf(listed)).toEqual(WORKSPACE.map((n) => n.path));

      const read = await tool.readAgentFile(
        { agentId: 'agent-a', path: STORE },
        null,
        caller('read_agent_file'),
      );
      expect(read.isError).toBeUndefined();
      expect(files.readRange).toHaveBeenCalled();

      const proposed = await tool.writeAgentFile(
        { agentId: 'agent-a', path: STORE, content: '{}' },
        null,
        caller('write_agent_file'),
      );
      expect(proposed.isError).toBeUndefined();
      expect(proposals.propose).toHaveBeenCalledWith(
        expect.objectContaining({ path: STORE, op: 'write' }),
      );

      const accepted = await tool.writeAgentFile(
        confirmSomethingElse,
        null,
        caller('write_agent_file'),
      );
      expect(accepted.isError).toBeUndefined();
      expect(proposals.apply).toHaveBeenCalled();

      await tool.deleteAgentFile(
        { agentId: 'agent-a', path: STORE, confirm: true },
        null,
        caller('delete_agent_file'),
      );
      expect(files.delete).toHaveBeenCalledWith('agent-a', STORE);
      await tool.deleteAgentFile(
        { agentId: 'agent-a', path: 'data', recursive: true, confirm: true },
        null,
        caller('delete_agent_file'),
      );
      expect(files.delete).toHaveBeenCalledWith('agent-a', 'data/notes.md');
    },
  );

  describe.each(['pending', 'deploying', 'running', 'unreachable', 'failed'])(
    'an operator while the agent is %s (FR-038)',
    (status) => {
      it('lists and reads it', async () => {
        const { tool, caller } = scene('operator', status);
        const listed = await tool.listAgentFiles(
          { agentId: 'agent-a' },
          null,
          caller('list_agent_files'),
        );
        expect(pathsOf(listed)).toContain(STORE);
        const read = await tool.readAgentFile(
          { agentId: 'agent-a', path: STORE },
          null,
          caller('read_agent_file'),
        );
        expect(read.isError).toBeUndefined();
      });

      it('is told to stop the agent before a change to it is proposed or the file is deleted', async () => {
        const { tool, files, proposals, caller } = scene('operator', status);
        const answers = [
          await tool.writeAgentFile(
            { agentId: 'agent-a', path: STORE, content: '{}' },
            null,
            caller('write_agent_file'),
          ),
          await tool.createAgentFile(
            { agentId: 'agent-a', path: STORE },
            null,
            caller('create_agent_file'),
          ),
          await tool.deleteAgentFile(
            { agentId: 'agent-a', path: STORE, confirm: true },
            null,
            caller('delete_agent_file'),
          ),
          await tool.deleteAgentFile(
            {
              agentId: 'agent-a',
              path: 'data',
              recursive: true,
              confirm: true,
            },
            null,
            caller('delete_agent_file'),
          ),
        ];
        for (const result of answers) {
          expect(result.isError).toBe(true);
          expect(textOf(result)).toBe(AGENT_RUNNING);
        }
        expect(proposals.propose).not.toHaveBeenCalled();
        expect(files.delete).not.toHaveBeenCalled();
        expect(files.deletePrefix).not.toHaveBeenCalled();
      });

      it('deletes a folder that could hold it and does not', async () => {
        const { tool, files, caller } = scene('operator', status);
        files.headEtag.mockResolvedValue(null);
        files.listWithEtags.mockResolvedValue([
          { path: 'data/notes.md', size: 10, etag: 'e1' },
        ]);
        const result = await tool.deleteAgentFile(
          { agentId: 'agent-a', path: 'data', recursive: true, confirm: true },
          null,
          caller('delete_agent_file'),
        );
        expect(result.isError).toBeUndefined();
        expect(files.delete).toHaveBeenCalledWith('agent-a', 'data/notes.md');
      });
    },
  );

  it('accepting a proposal answers what the save answered: AGENT_RUNNING, with the route’s sentence', async () => {
    const { tool, proposals, caller } = scene('operator', 'running');
    proposals.apply.mockRejectedValue(new AgentRunningRefusal());
    const result = await tool.writeAgentFile(
      confirmSomethingElse,
      null,
      caller('write_agent_file'),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(AGENT_RUNNING);
  });
});
