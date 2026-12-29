import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { asGuest, asPerson } from '#/mcp/testing';
import type { ToolResult } from '#/mcp/tooling';
import { UserRoleTypes } from '#/user/user/domain';
import type { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import type { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type {
  TranscriptMessage,
  TranscriptReaderService,
} from '#/agent/file/domain';
import { MyChatTool } from './myChat.tool';
import type {
  ChatSyncService,
  IChatGateway,
  IChatSessionData,
  IChatTopicGateway,
} from './domain';

/**
 * A person's own conversations from the chat (RANCH-133). What matters: the
 * person is the party the call is made for and never an argument, somebody
 * else's conversation is not found in the same words as one that does not
 * exist, an agent taken away hides its conversations, and nothing an
 * operator would see (tool events, the model-facing text, other people's
 * ratings) comes out.
 */
const chat = (
  id: string,
  externalUserId: string,
  over: Partial<IChatSessionData> = {},
): IChatSessionData =>
  ({
    id,
    agentId: 'agent-1',
    channel: 'bridle',
    externalUserId,
    sessionKey: `bridle_${externalUserId}`,
    title: `Title of ${id}`,
    preview: 'preview',
    lastRole: 'assistant',
    lastMessageAt: new Date('2026-12-29T10:00:00.000Z'),
    messageCount: 4,
    userMessageCount: 2,
    summary: null,
    outcome: null,
    question: null,
    topicIds: [],
    insights: { secret: 'bookkeeping' },
    archived: false,
    createdAt: new Date('2026-12-28T10:00:00.000Z'),
    ...over,
  }) as unknown as IChatSessionData;

const TURNS: TranscriptMessage[] = [
  { id: 'm1', role: 'user', text: 'hello', ts: 1, agentText: 'MODEL-FACING' },
  { id: 'm2', role: 'assistant', text: 'hi', ts: 2 },
] as unknown as TranscriptMessage[];

/** The assistant's own token carries Owner; who the call is for is the party. */
const assistant = (): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

const asUser = (userId = 'user-1') =>
  asPerson(assistant(), UserRoleTypes.User, userId);

function harness(reachable: string[] = ['agent-1', 'agent-2']) {
  const rows = [
    chat('chat-mine', 'user-1'),
    chat('chat-theirs', 'user-2'),
    chat('chat-owner', 'admin'),
    chat('chat-telegram', 'user-1', { channel: 'telegram' }),
    chat('chat-taken', 'user-1', { agentId: 'agent-gone' }),
  ];
  const list = jest.fn(
    (filter: { externalUserId?: string; channel?: string }) => {
      const items = rows.filter(
        (r) =>
          r.externalUserId === filter.externalUserId &&
          r.channel === filter.channel &&
          reachable.includes(r.agentId),
      );
      return Promise.resolve({ items, total: items.length });
    },
  );
  const read = jest.fn(() => Promise.resolve(TURNS));
  const syncForExternalUser = jest.fn(() =>
    Promise.resolve({ scannedAgents: 1, scannedFiles: 2, upserted: 1 }),
  );
  const listFeedbackByAuthor = jest.fn((_id: string, authorId: string) =>
    Promise.resolve(
      authorId === 'user-1'
        ? [{ messageId: 'm2', rating: 1, comment: 'thanks' }]
        : [],
    ),
  );
  const tool = new MyChatTool(
    {
      list,
      findById: (id: string) =>
        Promise.resolve(rows.find((r) => r.id === id) ?? null),
      listFeedbackByAuthor,
    } as unknown as IChatGateway,
    { read } as unknown as TranscriptReaderService,
    { syncForExternalUser } as unknown as ChatSyncService,
    {
      reachableIds: () =>
        Promise.resolve({
          has: (id: string) => reachable.includes(id),
          where: () => ({ in: reachable }),
        }),
    } as unknown as AgentAccessService,
    {
      findById: (id: string) => Promise.resolve({ id, name: `Name of ${id}` }),
    } as unknown as IAgentGateway,
    {
      findByIds: () => Promise.resolve(new Map()),
    } as unknown as IChatTopicGateway,
  );
  return { tool, list, read, syncForExternalUser, listFeedbackByAuthor };
}

const said = (result: ToolResult) =>
  JSON.parse((result.content[0] as { text: string }).text) as {
    error?: string;
    items: { id: string }[];
    messages: Record<string, unknown>[];
    [key: string]: unknown;
  };

describe('a person’s own conversations (RANCH-133)', () => {
  it('lists the person’s own, on their own channel, and nobody else’s', async () => {
    const { tool, list, syncForExternalUser } = harness();
    const result = said(await tool.listMyChats({}, null, asUser()));
    expect(result.items.map((c) => c.id)).toEqual(['chat-mine']);
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ externalUserId: 'user-1', channel: 'bridle' }),
    );
    // Bookkeeping and the raw identity stay out of the answer.
    expect(JSON.stringify(result)).not.toContain('bookkeeping');
    expect(result.items[0]).not.toHaveProperty('externalUserId');
    expect(syncForExternalUser).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty('refreshed');
  });

  it('the Owner’s conversations are the ones kept under `admin`', async () => {
    const { tool } = harness();
    const result = said(
      await tool.listMyChats(
        {},
        null,
        asPerson(assistant(), UserRoleTypes.Owner, 'user-9'),
      ),
    );
    expect(result.items.map((c) => c.id)).toEqual(['chat-owner']);
  });

  it('`refresh` brings up to date the person’s own list only, within their reach', async () => {
    const { tool, syncForExternalUser } = harness();
    const result = said(
      await tool.listMyChats({ refresh: true }, null, asUser()),
    );
    expect(syncForExternalUser).toHaveBeenCalledWith(
      'user-1',
      undefined,
      expect.objectContaining({ has: expect.any(Function) as unknown }),
    );
    expect(result.refreshed).toEqual(expect.objectContaining({ upserted: 1 }));
  });

  it('an agent the person does not reach is not found, and nothing is scanned', async () => {
    const { tool, list, syncForExternalUser } = harness();
    const result = await tool.listMyChats(
      { agentId: 'agent-gone', refresh: true },
      null,
      asUser(),
    );
    expect(JSON.stringify(result)).toContain('agent-gone');
    expect(list).not.toHaveBeenCalled();
    expect(syncForExternalUser).not.toHaveBeenCalled();
  });

  it('reads one of their own: the turns without the model-facing text, with their own rating', async () => {
    const { tool, read, listFeedbackByAuthor } = harness();
    const result = said(
      await tool.getMyChat({ id: 'chat-mine' }, null, asUser()),
    );
    expect(result.agentName).toBe('Name of agent-1');
    expect(result.messages).toEqual([
      { id: 'm1', role: 'user', text: 'hello', ts: 1 },
      {
        id: 'm2',
        role: 'assistant',
        text: 'hi',
        ts: 2,
        myRating: { rating: 1, comment: 'thanks' },
      },
    ]);
    // Never a tool event, whatever was asked.
    expect(read).toHaveBeenCalledWith(
      'agent-1',
      'data/sessions/bridle_user-1.jsonl',
      { types: ['user', 'assistant', 'summary'], filterTransient: true },
    );
    expect(listFeedbackByAuthor).toHaveBeenCalledWith('chat-mine', 'user-1');
  });

  it.each([
    ['somebody else’s', 'chat-theirs'],
    ['their own on another channel', 'chat-telegram'],
    ['their own with an agent taken away', 'chat-taken'],
    ['one that does not exist', 'chat-none'],
  ])('%s is not found, in the same words, by both tools', async (_what, id) => {
    const { tool, read } = harness(['agent-1']);
    const words = `Chat ${id} not found — call list_my_chats to find the id`;
    expect(said(await tool.getMyChat({ id }, null, asUser())).error).toBe(
      words,
    );
    expect(said(await tool.exportMyChat({ id }, null, asUser())).error).toBe(
      words,
    );
    expect(read).not.toHaveBeenCalled();
  });

  it('a transcript that cannot be read gives the facts and no messages', async () => {
    const { tool, read } = harness();
    read.mockRejectedValueOnce(new Error('no such key'));
    const result = said(
      await tool.getMyChat({ id: 'chat-mine' }, null, asUser()),
    );
    expect(result.title).toBe('Title of chat-mine');
    expect(result.messages).toEqual([]);
    expect(result.note).toEqual(expect.any(String));
  });

  it('points to the conversation’s page in the console for the download', async () => {
    const { tool } = harness();
    const result = said(
      await tool.exportMyChat({ id: 'chat-mine' }, null, asUser()),
    );
    expect(result.consolePath).toBe('/chats/chat-mine');
    expect(result.formats).toEqual(['json', 'markdown', 'csv']);
  });

  describe('through an agent that is not the Ranch assistant', () => {
    // What a tool answers stays in that agent's transcript, which its
    // managers read: a conversation with another agent is not theirs.
    const through = (agentId: string) =>
      asPerson(
        { user: { sub: `agent:${agentId}`, roles: [] } } as unknown as Request,
        UserRoleTypes.User,
        'user-1',
      );

    it('the list and the refresh are of the conversations with that agent only', async () => {
      const { tool, list, syncForExternalUser } = harness();
      await tool.listMyChats({ refresh: true }, null, through('agent-2'));
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: 'agent-2' }),
      );
      expect(syncForExternalUser).toHaveBeenCalledWith(
        'user-1',
        'agent-2',
        expect.anything(),
      );
    });

    it('an agent the person no longer reaches lists nothing of theirs', async () => {
      const { tool, list, syncForExternalUser } = harness(['agent-1']);
      await tool.listMyChats({ refresh: true }, null, through('agent-gone'));
      expect(list).not.toHaveBeenCalled();
      expect(syncForExternalUser).not.toHaveBeenCalled();
    });

    it('another agent, named, is not found, and nothing is read', async () => {
      const { tool, list } = harness();
      const result = await tool.listMyChats(
        { agentId: 'agent-1' },
        null,
        through('agent-2'),
      );
      expect(JSON.stringify(result)).toContain('agent-1');
      expect(list).not.toHaveBeenCalled();
    });

    it('a conversation with another agent is not found; its own is read', async () => {
      const { tool, read } = harness();
      const other = through('agent-2');
      const words =
        'Chat chat-mine not found — call list_my_chats to find the id';
      expect(
        said(await tool.getMyChat({ id: 'chat-mine' }, null, other)).error,
      ).toBe(words);
      expect(
        said(await tool.exportMyChat({ id: 'chat-mine' }, null, other)).error,
      ).toBe(words);
      expect(read).not.toHaveBeenCalled();

      const own = said(
        await tool.getMyChat({ id: 'chat-mine' }, null, through('agent-1')),
      );
      expect(own.messages).toHaveLength(2);
    });
  });

  it('a guest has no conversations of their own: every tool refuses', async () => {
    const { tool, list } = harness();
    const guest = asGuest(assistant());
    await expect(tool.listMyChats({}, null, guest)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      tool.getMyChat({ id: 'chat-owner' }, null, guest),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      tool.exportMyChat({ id: 'chat-owner' }, null, guest),
    ).rejects.toThrow(ForbiddenException);
    expect(list).not.toHaveBeenCalled();
  });
});
