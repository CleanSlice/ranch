/**
 * RANCH-8, audit §2 (FR-010, FR-013). CLEAN-275 made a stored secret
 * write-only for everybody; the assistant's file tools still read the
 * workspace files the secrets are kept in. Here the workspace holds a
 * sentinel in each secret store (the agent's secrets, a person's secrets,
 * the bot token, the legacy channel file, a person's browser cookies), and
 * every file tool is called on them by an operator agent and by the Owner
 * in person: no result carries the sentinel, reads and writes are refused
 * with the write-only sentence, and the list and the export count leave the
 * stores out. Ordinary files work as before.
 *
 * The tools run over the real `WorkspaceFiles` and the real
 * `FileProposalService`, so a write is refused where production refuses it.
 */
import type { Request } from 'express';
import { UserRoleTypes } from '#/user/user/domain';
import { FileTool } from '#/agent/file/file.tool';
import { WorkspaceFiles } from '#/agent/file/domain/workspaceFiles';
import { FileProposalService } from '#/agent/file/domain/fileProposal.service';
import { SECRET_STORE_REFUSAL } from '#/agent/file/domain/secretStorePaths';
import type { IFileGateway } from '#/agent/file/domain/file.gateway';
import type { IAgentGateway } from '#/agent/agent/domain';
import { asPerson, asTrustedAgent } from '#/mcp/testing';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';

const SENTINEL = 'SENTINEL-SECRET-files-9c1e';

/**
 * A bot token of the shape Telegram issues, with the sentinel inside it: a
 * stored token has that shape since a save checks it (RANCH-126), and the
 * search for the sentinel still finds it.
 */
const BOT_TOKEN = `123456789:${SENTINEL}-AAAAAAAA`;

const STORED: Record<string, string> = {
  'notes.md': 'ordinary notes',
  'data/usage.json': '{"turns":3}',
  'data/secrets/agent-a.json': `{"API_KEY":"${SENTINEL}"}`,
  'data/secrets/user-1.json': `{"PERSONAL":"${SENTINEL}"}`,
  'data/channels/telegram.json': `{"botToken":"${BOT_TOKEN}","botName":"docs_helper_bot","adminIds":"42","savedAt":"2026-12-01T10:00:00.000Z"}`,
  'data/channels.json': `{"telegram":{"botToken":"${BOT_TOKEN}"}}`,
  'browser-state/admin/default.json': `{"cookies":[{"value":"${SENTINEL}"}]}`,
};

/** A raw gateway that hands any stored object back, sentinel and all. */
function leakyFiles() {
  const at = new Date('2026-12-01T10:00:00Z');
  const writes: string[] = [];
  const raw = {
    list: jest.fn(async () =>
      Object.keys(STORED).map((path) => ({
        path,
        size: STORED[path].length,
        updatedAt: at,
        kind: 'text' as const,
        editable: true,
      })),
    ),
    listWithEtags: jest.fn(async () =>
      Object.keys(STORED).map((path) => ({ path, size: 1, etag: 'e' })),
    ),
    readRange: jest.fn(async (_a: string, path: string) => ({
      path,
      kind: 'text',
      editable: true,
      totalSize: (STORED[path] ?? '').length,
      offset: 0,
      size: (STORED[path] ?? '').length,
      nextOffset: null,
      hasMore: false,
      updatedAt: at,
      content: STORED[path] ?? '',
    })),
    read: jest.fn(async (_a: string, path: string) => ({
      path,
      kind: 'text',
      size: (STORED[path] ?? '').length,
      content: STORED[path] ?? '',
      updatedAt: at,
    })),
    headEtag: jest.fn(async (_a: string, path: string) =>
      path in STORED ? 'e' : null,
    ),
    save: jest.fn(async (_a: string, path: string) => {
      writes.push(`save ${path}`);
    }),
    delete: jest.fn(async (_a: string, path: string) => {
      writes.push(`delete ${path}`);
    }),
    deletePrefix: jest.fn(async (_a: string, path: string) => {
      writes.push(`deletePrefix ${path}`);
      return 1;
    }),
    putProposalContent: jest.fn(async () => {
      writes.push('proposal');
    }),
  };
  return { files: new WorkspaceFiles(raw as unknown as IFileGateway), writes };
}

function harness() {
  const agents = {
    findById: jest.fn(async (id: string) => ({
      id,
      name: id === 'agent-ranch' ? 'Ranch' : 'Support',
      isAdmin: id === 'agent-ranch',
      createdById: null,
      lastPullAt: null,
      lastSyncAt: null,
    })),
    findAdmin: jest.fn(async () => ({ id: 'agent-ranch', name: 'Ranch' })),
  } as unknown as IAgentGateway;
  const { files, writes } = leakyFiles();
  const proposals = new FileProposalService(
    files,
    { create: jest.fn() } as never,
    {} as never,
    { findActiveTurn: () => null } as never,
    agents,
  );
  const tool = new FileTool(
    agents,
    files,
    {} as never,
    {} as never,
    {} as never,
    proposals,
    {} as never,
    permissionOver(agents),
  );
  return { tool, writes };
}

const request = (): Request =>
  ({
    user: { sub: 'agent:agent-ranch', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

const CALLERS: [string, () => Request][] = [
  ['an operator agent', () => asTrustedAgent(request())],
  [
    'the Owner in person',
    () => asPerson(request(), UserRoleTypes.Owner, 'user-owner'),
  ],
];

const SECRET_PATHS = Object.keys(STORED).filter(
  (p) => p !== 'notes.md' && p !== 'data/usage.json',
);

const textOf = (r: { content: { text: string }[] }) =>
  r.content.map((c) => c.text).join('\n');

describe('the file tools never return a stored secret, to anybody (RANCH-8)', () => {
  for (const [who, as] of CALLERS) {
    for (const agentId of ['agent-a', 'agent-ranch']) {
      describe(`${who}, on ${agentId}`, () => {
        it('list_agent_files leaves every secret store out', async () => {
          const { tool } = harness();
          const text = textOf(
            await tool.listAgentFiles({ agentId }, null, as() as never),
          );
          expect(text).not.toContain(SENTINEL);
          expect(text).not.toMatch(
            /data\/secrets|data\/channels|browser-state/,
          );
          expect(
            JSON.parse(text).files.map((f: { path: string }) => f.path),
          ).toEqual(['notes.md', 'data/usage.json']);
        });

        it.each(SECRET_PATHS)(
          'read_agent_file %p is refused, without the value',
          async (path) => {
            const { tool } = harness();
            const result = await tool.readAgentFile(
              { agentId, path },
              null,
              as() as never,
            );
            expect(result.isError).toBe(true);
            expect(textOf(result)).toBe(SECRET_STORE_REFUSAL);
          },
        );

        it('write_agent_file and create_agent_file are refused before any proposal', async () => {
          const { tool, writes } = harness();
          for (const call of [
            () =>
              tool.writeAgentFile(
                {
                  agentId,
                  path: 'data/secrets/agent-a.json',
                  content: '{"K":"v"}',
                },
                null,
                as() as never,
              ),
            () =>
              tool.createAgentFile(
                { agentId, path: 'browser-state/new.json', content: '{}' },
                null,
                as() as never,
              ),
          ]) {
            const result = await call();
            expect(result.isError).toBe(true);
            expect(textOf(result)).toBe(SECRET_STORE_REFUSAL);
          }
          expect(writes).toEqual([]);
        });

        it('delete_agent_file is refused, for a file and for the folder', async () => {
          const { tool, writes } = harness();
          for (const [path, recursive] of [
            ['data/channels/telegram.json', false],
            ['Data/Secrets', true],
          ] as const) {
            const result = await tool.deleteAgentFile(
              { agentId, path, recursive, confirm: true },
              null,
              as() as never,
            );
            expect(result.isError).toBe(true);
            expect(textOf(result)).toBe(SECRET_STORE_REFUSAL);
          }
          expect(writes).toEqual([]);
        });

        it('export_agent_files counts no secret store', async () => {
          const { tool } = harness();
          const text = textOf(
            await tool.exportAgentFiles({ agentId }, null, as() as never),
          );
          expect(JSON.parse(text).fileCount).toBe(2);
          expect(text).not.toContain(SENTINEL);
        });

        it('an ordinary file reads as before', async () => {
          const { tool } = harness();
          const text = textOf(
            await tool.readAgentFile(
              { agentId, path: 'notes.md' },
              null,
              as() as never,
            ),
          );
          expect(JSON.parse(text).content).toBe('ordinary notes');
        });
      });
    }
  }
});
