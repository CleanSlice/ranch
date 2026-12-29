import { Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  agentNotFound,
  callerAgentId,
  callerAgentIsAssistant,
  callerParty,
  ok,
  requirePerson,
  type ToolResult,
} from '#/mcp/tooling';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { clientIdOfAccount } from '#/bridle/domain/chatIdentity';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import {
  TranscriptMessage,
  TranscriptReaderService,
} from '#/agent/file/domain';
import {
  ChatSyncService,
  IChatGateway,
  IChatTopicGateway,
  topicLabelsFor,
  type IChatSessionData,
} from './domain';

/** The channel a person's own conversations are held on, as in `MyChatController`. */
const OWN_CHANNEL = 'bridle';
/** The language a tool names topics in, as in `ChatTool`. */
const TOPIC_LANGUAGE = 'en';
/** What a person is shown of their own conversation: never a tool event. */
const OWN_TYPES: TranscriptMessage['role'][] = ['user', 'assistant', 'summary'];

const DEFAULT_PER_PAGE = 50;
const MAX_PER_PAGE = 100;
const DEFAULT_MESSAGE_LIMIT = 20;
const MAX_MESSAGE_LIMIT = 200;

const NOT_FOUND = (id: string) =>
  ok({ error: `Chat ${id} not found — call list_my_chats to find the id` });

/**
 * The person's own conversations, for the person (RANCH-133): what the app
 * console shows under Chats, by the routes of `MyChatController`. The chat
 * tools of `ChatTool` read everybody's conversations and are an operator's.
 *
 * Whose conversations is never an argument. It is the party the call is
 * made for (`requirePerson`), and their chat identity is worked out from
 * that party's role as their console token would give it: `admin` for the
 * Owner, their account id for anybody else. A conversation that is somebody
 * else's, on another channel, or with an agent the person no longer reaches
 * (CLEAN-231) is one that does not exist: the same words for all three.
 *
 * Through an agent that is not the Ranch assistant, only the person's
 * conversations with that agent are read (`onlyWith`): what a tool answers
 * stays in the asking agent's transcript, which that agent's managers read,
 * and a conversation with another agent is not theirs to see. The assistant
 * and the person's own client key read all of the person's conversations.
 *
 * Read-only. Rating an answer and marking a conversation seen stay in the
 * console: they say what the person did on their own screen.
 */
@ToolAudience('person')
@Injectable()
export class MyChatTool {
  private readonly logger = new Logger(MyChatTool.name);

  constructor(
    private readonly chats: IChatGateway,
    private readonly reader: TranscriptReaderService,
    private readonly sync: ChatSyncService,
    private readonly access: AgentAccessService,
    private readonly agents: IAgentGateway,
    private readonly topics: IChatTopicGateway,
  ) {}

  /** Who the call is for, as an account and as the owner of conversations. */
  private who(httpRequest: Request) {
    const person = requirePerson(httpRequest);
    return {
      userId: person.userId,
      externalUserId: clientIdOfAccount({
        id: person.userId,
        role: person.role,
      }),
    };
  }

  /** The one agent a plain agent's call is kept to: itself. Null for no limit. */
  private onlyWith(httpRequest: Request): string | null {
    const bearer = callerAgentId(httpRequest);
    return bearer !== null && !callerAgentIsAssistant(httpRequest)
      ? bearer
      : null;
  }

  /** The conversation, when it is this person's and with an agent they reach. */
  private async owned(
    httpRequest: Request,
    id: string,
  ): Promise<IChatSessionData | null> {
    const { externalUserId } = this.who(httpRequest);
    const only = this.onlyWith(httpRequest);
    const session = await this.chats.findById(id);
    if (
      !session ||
      session.channel !== OWN_CHANNEL ||
      session.externalUserId !== externalUserId ||
      (only !== null && session.agentId !== only)
    ) {
      return null;
    }
    const reach = await this.access.reachableIds(callerParty(httpRequest));
    return reach.has(session.agentId) ? session : null;
  }

  /** These conversations as the tools hand them back. */
  private async shown(sessions: IChatSessionData[]) {
    const ids = [...new Set(sessions.map((s) => s.agentId))];
    const [names, labelsOf] = await Promise.all([
      Promise.all(
        ids.map(
          async (id) =>
            [id, (await this.agents.findById(id))?.name ?? null] as const,
        ),
      ),
      topicLabelsFor(this.topics, sessions, TOPIC_LANGUAGE),
    ]);
    const nameOf = new Map(names);
    return sessions.map((s) => ({
      id: s.id,
      agentId: s.agentId,
      agentName: nameOf.get(s.agentId) ?? null,
      title: s.title,
      preview: s.preview,
      lastRole: s.lastRole,
      lastMessageAt: s.lastMessageAt,
      messageCount: s.messageCount,
      userMessageCount: s.userMessageCount,
      summary: s.summary,
      outcome: s.outcome,
      question: s.question,
      topics: labelsOf(s),
      archived: s.archived,
      createdAt: s.createdAt,
    }));
  }

  @Tool({
    name: 'list_my_chats',
    topic: ToolTopics.ChatsUsage,
    effect: 'read',
    title: 'Your conversations',
    template: 'Show my recent conversations «with agent name»',
    description:
      'The conversations of the person asking with the agents of this ' +
      'Ranch, most recently active first, as their Chats page shows them: ' +
      'the agent (`agentId`, `agentName`), title, preview, counts and, ' +
      'when a summary exists, the main `question`, the `outcome` ' +
      '(resolved, open or unknown; null while there is no summary) and ' +
      'the `topics`. Nobody else’s can be asked for: the tool takes no ' +
      'person. Asked through an agent that is not the Ranch assistant, ' +
      'only the conversations with that agent are given. Filter by agent id (list_agents resolves a name) or a ' +
      'search over the title and the last message; archived ones are ' +
      'hidden unless asked for. Conversations with an agent the person ' +
      'can no longer use are left out. Paged: `total` says how many ' +
      'match. When a conversation the person knows happened is missing, ' +
      'call again with `refresh` true: the list is brought up to date ' +
      'from the agents’ own files first, and `refreshed` says what that ' +
      'found. Use the `id` of a row with get_my_chat or export_my_chat.',
    parameters: z.object({
      agentId: z.string().optional().describe('Only with this agent'),
      search: z
        .string()
        .optional()
        .describe('Matches the title or the last message'),
      archived: z
        .boolean()
        .optional()
        .describe('Show archived conversations instead (default false)'),
      refresh: z
        .boolean()
        .optional()
        .describe(
          'Bring the list up to date from the agents’ files first; only ' +
            'when a conversation is missing',
        ),
      page: z.number().int().min(1).optional().describe('Page, from 1'),
      perPage: z
        .number()
        .int()
        .min(1)
        .max(MAX_PER_PAGE)
        .optional()
        .describe(`Rows per page (default ${DEFAULT_PER_PAGE})`),
    }),
  })
  async listMyChats(
    args: {
      agentId?: string;
      search?: string;
      archived?: boolean;
      refresh?: boolean;
      page?: number;
      perPage?: number;
    },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    const { externalUserId } = this.who(httpRequest);
    const page = args.page ?? 1;
    const perPage = Math.min(args.perPage ?? DEFAULT_PER_PAGE, MAX_PER_PAGE);
    const reach = await this.access.reachableIds(callerParty(httpRequest));
    const only = this.onlyWith(httpRequest);
    if (args.agentId && only !== null && args.agentId !== only) {
      return agentNotFound(httpRequest, args.agentId);
    }
    // The agent that is asked about, named or not: a named agent stands in
    // for the scope in the list below, so it is checked against the reach.
    const agentId = only ?? args.agentId;
    if (agentId && !reach.has(agentId)) {
      return agentNotFound(httpRequest, agentId);
    }
    const refreshed = args.refresh
      ? await this.sync.syncForExternalUser(externalUserId, agentId, reach)
      : null;
    const { items, total } = await this.chats.list({
      ...(agentId ? { agentId } : {}),
      ...(args.search ? { search: args.search } : {}),
      agentScope: reach.where(),
      channel: OWN_CHANNEL,
      externalUserId,
      archived: args.archived ?? false,
      page,
      perPage,
    });
    return ok({
      items: await this.shown(items),
      total,
      page,
      perPage,
      ...(refreshed ? { refreshed } : {}),
    });
  }

  @Tool({
    name: 'get_my_chat',
    topic: ToolTopics.ChatsUsage,
    effect: 'read',
    title: 'Read one of your conversations',
    template: 'Show the last «20» messages of my conversation «id»',
    description:
      'One of the conversations of the person asking: the same facts ' +
      'list_my_chats gives about it, and its messages, tail first — the ' +
      'last `limit` turns (default 20) with role, text and time, plus the ' +
      'name, type and size of any files they attached (never their ' +
      'contents). An answer the person rated carries `myRating`: 1 ' +
      'helpful, -1 not helpful, with the comment they left; nobody ' +
      'else’s rating is shown. `summary` turns are markers for older ' +
      'history that was compacted. When `hasMore` is true, pass ' +
      '`nextCursor` back to read the older page. What the agent did ' +
      'between the turns (its tool calls) is not shown. Rating an answer ' +
      'is done by the person in the console, not here.',
    parameters: z.object({
      id: z.string().describe('Conversation id (list_my_chats has them)'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_MESSAGE_LIMIT)
        .optional()
        .describe(
          `How many of the latest messages to return (default ${DEFAULT_MESSAGE_LIMIT})`,
        ),
      cursor: z
        .string()
        .optional()
        .describe('`nextCursor` from a previous page, to read older turns'),
    }),
  })
  async getMyChat(
    args: { id: string; limit?: number; cursor?: string },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    const { userId } = this.who(httpRequest);
    const session = await this.owned(httpRequest, args.id);
    if (!session) return NOT_FOUND(args.id);
    const [chat] = await this.shown([session]);

    let all: TranscriptMessage[];
    try {
      all = await this.reader.read(
        session.agentId,
        `data/sessions/${session.sessionKey}.jsonl`,
        { types: OWN_TYPES, filterTransient: true },
      );
    } catch (e) {
      // As on the route: a row may predate its file. Empty, not a failure.
      this.logger.warn(
        `transcript read failed for ${session.agentId}/${session.sessionKey}: ${(e as Error).message}`,
      );
      return ok({
        ...chat,
        messages: [],
        nextCursor: null,
        hasMore: false,
        note: 'The messages of this conversation could not be read; only its facts are shown.',
      });
    }

    const page = TranscriptReaderService.page(
      all,
      args.cursor,
      Math.min(args.limit ?? DEFAULT_MESSAGE_LIMIT, MAX_MESSAGE_LIMIT),
    );
    const mine = await this.chats.listFeedbackByAuthor(session.id, userId);
    return ok({
      ...chat,
      // Only what the person typed, never the model-facing text of a turn.
      messages: TranscriptReaderService.withoutAgentText(page.messages).map(
        (m) => {
          const rated = mine.find((f) => f.messageId === m.id);
          return {
            id: m.id,
            role: m.role,
            text: m.text,
            ts: m.ts,
            ...(m.attachments?.length ? { attachments: m.attachments } : {}),
            ...(rated
              ? { myRating: { rating: rated.rating, comment: rated.comment } }
              : {}),
          };
        },
      ),
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    });
  }

  @Tool({
    name: 'export_my_chat',
    topic: ToolTopics.ChatsUsage,
    effect: 'read',
    title: 'Download one of your conversations',
    template: 'Where do I download my conversation «id»?',
    description:
      'Where the person asking downloads one of their own conversations ' +
      'as a file. The download needs their console login, so this returns ' +
      'the page to open in the console, where Export gives json, markdown ' +
      'or csv, rather than the file. Confirms first that the conversation ' +
      'is theirs.',
    parameters: z.object({
      id: z.string().describe('Conversation id (list_my_chats has them)'),
    }),
  })
  async exportMyChat(
    { id }: { id: string },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    const session = await this.owned(httpRequest, id);
    if (!session) return NOT_FOUND(id);
    const [chat] = await this.shown([session]);
    return ok({
      chatId: chat.id,
      agentId: chat.agentId,
      agentName: chat.agentName,
      title: chat.title,
      consolePath: `/chats/${chat.id}`,
      formats: ['json', 'markdown', 'csv'],
      note: 'Open this page in the console (it needs your login) and choose Export.',
    });
  }
}
