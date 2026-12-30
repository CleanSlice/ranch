import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  CONFIRM_SENTENCE,
  agentNotFound,
  callerHoldsManageTools,
  confirmed,
  manageCaller,
  managesByGrantOnly,
  ok,
  operatorOnly,
} from '#/mcp/tooling';
import type { ToolResult } from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import { IAgentGateway } from '#/agent/agent/domain';
import { AgentPermissionService } from '#/agent/agent/domain/agentPermission.service';
import { IBridleAttachmentGateway, IBridleGateway } from '#/bridle/domain';
import { IAuthTokenPayload } from '#/user/auth/domain';
import { callerAgentId, callerIsOperator, err } from '#/mcp/tooling';
import {
  AGENT_RUNNING,
  AgentRunningRefusal,
  FileProposalService,
  IMPORT_MAX_ARCHIVE_BYTES,
  IMPORT_MAX_FILES,
  IMPORT_MAX_FILE_BYTES,
  MAX_EDIT_BYTES,
  MAX_RANGE_BYTES,
  ProposalNeedsRemoveConfirmError,
  ProposalNotPendingError,
  RANGE_BYTES,
  SyncGuardService,
  WorkspaceArchiveService,
  WorkspaceFiles,
  agentWritesAccessStore,
  buildFilesZip,
  deleteRemovesAccessStore,
  expectedEtags,
  isAccessStorePath,
  isTranscriptPath,
  isZipSignature,
  joinFolder,
  mayHoldAccessStore,
  mayHoldTranscripts,
  normaliseTargetFolder,
  resolveSelectedFiles,
  toArchiveEntries,
  validateTargets,
} from './domain';
import type { IFileChangeProposal, IImportTarget } from './domain';
import {
  adminBlocksOf,
  hasAdminMarker,
  mayHoldAdminBlocks,
  personView,
} from './domain/identityFiles';
import { normaliseWorkspacePath } from './domain/secretStorePaths';
import { randomUUID } from 'crypto';
import {
  OutsideAddressRefused,
  isPublicAddress,
  resolveOutsideAddress,
  type OutsideLookupFn,
} from '#/setup/outsideAddress';
import { request as httpsRequest } from 'https';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

type StoredAttachment = NonNullable<
  Awaited<ReturnType<IBridleAttachmentGateway['fetch']>>
>;

/** A zip by content, name or declared type — anything else is a plain file. */
function looksLikeZip(stored: StoredAttachment): boolean {
  return (
    isZipSignature(stored.body) ||
    /\.zip$/i.test(stored.name ?? '') ||
    stored.mimeType === 'application/zip' ||
    stored.mimeType === 'application/x-zip-compressed'
  );
}

/**
 * Conversation transcripts and a person who manages the agent only because
 * the assistant setting gave them a file ability (RANCH-79). The transcript
 * folders hold what other people said to the agent, and such a person is not
 * an operator (`managesByGrantOnly`): a listing leaves the folders out and
 * says so, and a call that would read, change or remove one is refused with
 * `operatorOnly`. The agent's creator and an operator are not asked.
 */
const TRANSCRIPTS_LEFT_OUT =
  'Conversation transcripts (sessions/, data/sessions/) are for an Owner ' +
  'or Admin and are not listed here.';

/**
 * The refusal a tool answers when the call touches a transcript, or null
 * for a caller who may. Each tool builds its own with `operatorOnly`, so
 * the sentence names what that tool would have done.
 */
type TranscriptGuard = () => ToolResult | null;

/** Whether applying `row` would write a transcript. */
function proposalTouchesTranscripts(row: IFileChangeProposal): boolean {
  return row.kind === 'single'
    ? isTranscriptPath(row.path ?? '')
    : row.includeSessions === true;
}

/**
 * The agent's store of who is let in, `data/access.json` (RANCH-126): the
 * people the agent answers and its rule of who it answers. It is an
 * operator's file. A caller who is not one, the agent's creator included,
 * is not listed it and is refused reading, changing and deleting it. Who is
 * an operator is asked of the party the call is made for.
 */
const ACCESS_STORE_REFUSAL =
  'The agent’s list of who it lets in (data/access.json) is for an Owner or Admin.';

/** That refusal, or null for an operator. Asked when a call touches the store. */
const storeClosed = (httpRequest: Request): ToolResult | null =>
  callerIsOperator(httpRequest) ? null : err(ACCESS_STORE_REFUSAL);

/**
 * What a save or a delete of the store is answered while the agent runs,
 * an operator's too (FR-038): the route's sentence and its code.
 */
const storeBusy = (): ToolResult =>
  err(`${AGENT_RUNNING.message} (${AGENT_RUNNING.code})`);

const CONFIRM_BY_PROPOSAL =
  'The first call only proposes: the person sees a card with the change ' +
  'and must accept it (Apply on the card, or a yes in the chat). Call again ' +
  'with confirm: true AND the proposalId from the first result to apply ' +
  'exactly that proposal. Changes reach the running agent on its next restart.';

/**
 * The workspace actions of the console's Files tab that `rancher.tool.ts`
 * did not cover (CLEAN-109): delete, sync from the pod, export. Listing,
 * reading and writing files stay where they were.
 *
 * Each method mirrors the matching `FileController` handler — same
 * gateways, same guards, same response shape — so an agent cannot do from
 * the chat what the console would have refused. The sync guard (CLEAN-50)
 * in particular is copied rather than referenced: the pod pushes blindly
 * over S3, and the at-risk list is the only thing standing between an
 * operator and a silent overwrite.
 *
 * `manage-agent` (CLEAN-232): hidden from plain agents, listed for whoever
 * may manage at least one agent, and each call asks `AgentPermissionService`
 * about the agent it names. One the caller may not manage is answered like
 * one that is not there; the Ranch admin agent's workspace is the Owner's
 * alone, because its files are its instructions.
 */
@ToolAudience('manage-agent')
@Injectable()
export class FileTool implements IConditionallyListedTool {
  constructor(
    @Inject(forwardRef(() => IAgentGateway))
    private readonly agents: IAgentGateway,
    // Not the raw gateway (RANCH-8): secret stores are write-only here,
    // for every caller, the Owner and the assistant included.
    private readonly files: WorkspaceFiles,
    @Inject(forwardRef(() => IBridleGateway))
    private readonly bridle: IBridleGateway,
    private readonly syncGuard: SyncGuardService,
    private readonly archive: WorkspaceArchiveService,
    private readonly proposals: FileProposalService,
    @Inject(forwardRef(() => IBridleAttachmentGateway))
    private readonly attachments: IBridleAttachmentGateway,
    private readonly permission: AgentPermissionService,
  ) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return callerHoldsManageTools(httpRequest);
  }

  /** The agent, when it exists and this caller may manage it. */
  private manageable(httpRequest: Request, agentId: string) {
    return this.permission.manageable(manageCaller(httpRequest), agentId);
  }

  /**
   * What an administrator wrote for administrators only (`<!-- admin-only
   * -->` in a markdown file) is neither shown to nor lost by anybody below
   * Admin (RANCH-136), as on the identity route: a creator and a person
   * given a file ability get the file without it, and may not replace or
   * remove a file that has one. Null for an operator and when none of
   * `paths` carries such a block; the refusal otherwise.
   *
   * shortcut: reads the files one by one, enough for a workspace's few
   * dozen markdown files; read them in parallel if a folder delete or an
   * import gets slow.
   */
  private async keptForAdmins(
    httpRequest: Request,
    agentId: string,
    paths: string[],
    what: string,
  ): Promise<ToolResult | null> {
    if (callerIsOperator(httpRequest)) return null;
    for (const path of paths.filter(mayHoldAdminBlocks)) {
      let stored: string;
      try {
        stored = (await this.files.read(agentId, path)).content;
      } catch (e) {
        if (e instanceof NotFoundException) continue;
        return err(this.messageOf(e, `Could not read ${path}`));
      }
      if (adminBlocksOf(stored).length > 0) {
        return err(
          `${what} «${path}» is for an Owner or Admin: a part of it is kept ` +
            'for the agent’s administrators. Nothing was done. The person ' +
            'can change their own part of SOUL.md, USER.md and HEARTBEAT.md ' +
            'in the console, under the agent’s Personality.',
        );
      }
    }
    return null;
  }

  /**
   * `keptForAdmins` for an import: a markdown entry may not bring a marker
   * of its own nor land on a file that has a block, and a replace, which
   * removes what the archive lacks, is judged by every file there is.
   */
  private async importKeptForAdmins(
    httpRequest: Request,
    agentId: string,
    entries: Array<{ path: string; bytes: Buffer }>,
    replace: boolean,
  ): Promise<ToolResult | null> {
    if (callerIsOperator(httpRequest)) return null;
    for (const e of entries) {
      const own = this.ownMarker(
        httpRequest,
        e.path,
        e.bytes.toString('utf-8'),
      );
      if (own) return own;
    }
    return this.keptForAdmins(
      httpRequest,
      agentId,
      [
        ...entries.map((e) => e.path),
        ...(replace ? (await this.files.list(agentId)).map((n) => n.path) : []),
      ],
      'Importing over',
    );
  }

  /** `keptForAdmins` for a pending proposal, by what it would write today. */
  private async keptAtConfirm(
    httpRequest: Request,
    row: IFileChangeProposal,
  ): Promise<ToolResult | null> {
    if (callerIsOperator(httpRequest)) return null;
    if (row.kind === 'single') {
      const path = row.path ?? '';
      const stored = await this.keptForAdmins(
        httpRequest,
        row.agentId,
        [path],
        'Changing',
      );
      if (stored || !mayHoldAdminBlocks(path)) return stored;
      // The proposed text too (RANCH-154): only an administrator can have
      // proposed a text with such a part, into a file that had none yet,
      // and it is theirs to accept or drop. A text that is gone is the
      // apply's to refuse; one that could not be read is not judged open.
      let proposed = '';
      try {
        proposed = await this.proposals.content(row.id);
      } catch (e) {
        if (!(e instanceof NotFoundException)) {
          return err(this.messageOf(e, 'Could not read the proposed text'));
        }
      }
      return hasAdminMarker(proposed)
        ? err(
            `Changing «${path}» is for an Owner or Admin: a part of the ` +
              'proposed text is kept for the agent’s administrators. ' +
              'Nothing was done.',
          )
        : null;
    }
    const stage = await this.files.getStage(row.agentId, row.importId ?? '');
    // An expired stage is the apply's to refuse.
    if (!stage) return null;
    const selected = stage.meta.kind === 'files';
    const { entries } = await this.archive.validate(stage.zip, {
      stripWrapper: !selected,
    });
    return this.importKeptForAdmins(
      httpRequest,
      row.agentId,
      entries,
      !selected && row.mode === 'replace',
    );
  }

  /** The refusal for a text of the person's that carries a marker of its own. */
  private ownMarker(httpRequest: Request, path: string, text: string) {
    return !callerIsOperator(httpRequest) &&
      mayHoldAdminBlocks(path) &&
      hasAdminMarker(text)
      ? err(`The text of «${path}» may not contain admin-only markers.`)
      : null;
  }

  // ── Read (CLEAN-112) ─────────────────────────────────────────────

  @Tool({
    name: 'list_agent_files',
    topic: ToolTopics.AgentWorkspace,
    effect: 'read',
    title: 'List workspace files',
    template: 'List the files of the agent «name»',
    description:
      'Files stored for an agent (path, size, kind, editable, updated). Use ' +
      '`prefix` to narrow (for example `skills/`). Binary files can be listed ' +
      'and exported, not read. Files that hold stored secrets (the agent’s ' +
      'secrets, its channel settings, saved browser sessions) are write-only ' +
      'and never listed. Conversation transcripts are listed for an Owner, ' +
      'an Admin and the agent’s creator only; anybody else gets `leftOut` ' +
      'saying so. The agent’s list of who it lets in (data/access.json) is ' +
      'listed for an Owner or Admin only. Resolve the agent id with ' +
      'list_agents first.',
    parameters: z.object({
      agentId: z.string(),
      prefix: z
        .string()
        .optional()
        .describe('Only paths under this folder, e.g. skills/'),
    }),
  })
  async listAgentFiles(
    args: { agentId: string; prefix?: string },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, args.agentId);
    if (!agent) return agentNotFound(httpRequest, args.agentId);
    const prefix = args.prefix
      ? args.prefix.endsWith('/')
        ? args.prefix
        : `${args.prefix}/`
      : '';
    // Said whether or not there was one to leave out (RANCH-79): the answer
    // must not tell an agent that has conversations from one that has none.
    const withoutTranscripts = managesByGrantOnly(httpRequest, agent);
    const withoutStore = !callerIsOperator(httpRequest);
    const nodes = (await this.files.list(args.agentId)).filter(
      (n) =>
        (!prefix || n.path.startsWith(prefix)) &&
        !(withoutTranscripts && isTranscriptPath(n.path)) &&
        !(withoutStore && isAccessStorePath(n.path)),
    );
    return ok({
      agentId: args.agentId,
      agentName: agent.name,
      count: nodes.length,
      files: nodes.map((n) => ({
        path: n.path,
        size: n.size,
        kind: n.kind,
        editable: n.editable,
        updatedAt: n.updatedAt.toISOString(),
      })),
      ...(withoutTranscripts ? { leftOut: TRANSCRIPTS_LEFT_OUT } : {}),
    });
  }

  @Tool({
    name: 'read_agent_file',
    topic: ToolTopics.AgentWorkspace,
    effect: 'read',
    title: 'Read a workspace file',
    template: 'Read «path» from the agent «name»',
    description:
      'Reads a text file in slices of up to 512 KB; the result carries ' +
      '`nextOffset` when more remains — pass it as `offset` to continue. ' +
      'Binary files are refused: offer export_agent_files instead. A file ' +
      'that holds stored secrets is refused for everybody: secrets are ' +
      'write-only, set them with the secret and channel tools. A ' +
      'conversation transcript (sessions/, data/sessions/) is read for an ' +
      'Owner, an Admin and the agent’s creator only; the agent’s list of ' +
      'who it lets in (data/access.json) for an Owner or Admin only. Below Admin, a ' +
      'markdown file comes without the part kept for the agent’s ' +
      'administrators (`note` says so), and such a file cannot be changed, ' +
      'replaced by an import or deleted from the chat.',
    parameters: z.object({
      agentId: z.string(),
      path: z.string().describe('Relative path, e.g. agent.config.json'),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).optional(),
    }),
  })
  async readAgentFile(
    args: { agentId: string; path: string; offset?: number; limit?: number },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, args.agentId);
    if (!agent) return agentNotFound(httpRequest, args.agentId);
    const closed = isTranscriptPath(args.path)
      ? operatorOnly(httpRequest, agent, 'Reading a conversation transcript')
      : isAccessStorePath(args.path)
        ? storeClosed(httpRequest)
        : null;
    if (closed) return closed;
    try {
      // Below Admin, a markdown file is read whole first (RANCH-136): a
      // slice could end inside an administrators' block.
      if (!callerIsOperator(httpRequest) && mayHoldAdminBlocks(args.path)) {
        const whole = await this.files.read(args.agentId, args.path);
        if (adminBlocksOf(whole.content).length > 0) {
          const content = personView(whole.content);
          const size = Buffer.byteLength(content, 'utf-8');
          return ok({
            agentId: args.agentId,
            path: whole.path,
            kind: whole.kind,
            editable: false,
            totalSize: size,
            offset: 0,
            size,
            nextOffset: null,
            hasMore: false,
            updatedAt: whole.updatedAt.toISOString(),
            content,
            note: 'A part of this file is kept for the agent’s administrators and is not shown.',
          });
        }
      }
      const chunk = await this.files.readRange(
        args.agentId,
        args.path,
        args.offset ?? 0,
        Math.min(MAX_RANGE_BYTES, args.limit ?? RANGE_BYTES),
      );
      return ok({
        agentId: args.agentId,
        path: chunk.path,
        kind: chunk.kind,
        editable: chunk.editable,
        totalSize: chunk.totalSize,
        offset: chunk.offset,
        size: chunk.size,
        nextOffset: chunk.nextOffset,
        hasMore: chunk.hasMore,
        updatedAt: chunk.updatedAt.toISOString(),
        content: chunk.content,
      });
    } catch (e) {
      return err(this.messageOf(e, `Could not read ${args.path}`));
    }
  }

  // ── Write through a proposal (CLEAN-112) ─────────────────────────

  @Tool({
    name: 'write_agent_file',
    topic: ToolTopics.AgentWorkspace,
    effect: 'write',
    title: 'Change a workspace file',
    template: 'Change «path» of the agent «name»: «what to change»',
    destructive: true,
    description:
      'Replaces the content of a text file in the agent workspace. ' +
      CONFIRM_BY_PROPOSAL +
      ' Files larger than 1 MiB cannot be written this way — tell the ' +
      'person to use the Files tab. Invalid JSON for a `.json` path is ' +
      'refused before proposing.',
    parameters: z.object({
      agentId: z.string(),
      path: z.string().describe('Relative path, e.g. agent.config.json'),
      content: z.string().describe('The whole new content of the file.'),
      confirm: z
        .boolean()
        .optional()
        .describe(
          'Set true only together with `proposalId`, after the person accepted.',
        ),
      proposalId: z
        .string()
        .optional()
        .describe('The id returned by the proposing call.'),
    }),
  })
  async writeAgentFile(
    args: {
      agentId: string;
      path: string;
      content: string;
      confirm?: boolean;
      proposalId?: string;
    },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, args.agentId);
    if (!agent) return agentNotFound(httpRequest, args.agentId);
    return this.proposeOrApply(args, 'write', httpRequest, agent, () =>
      operatorOnly(httpRequest, agent, 'Changing a conversation transcript'),
    );
  }

  @Tool({
    name: 'create_agent_file',
    topic: ToolTopics.AgentWorkspace,
    effect: 'write',
    title: 'Create a workspace file',
    template: 'Create «path» in the agent «name»',
    destructive: true,
    description:
      'Creates a new text file in the agent workspace; refused when the path ' +
      'already exists (use write_agent_file for that). ' +
      CONFIRM_BY_PROPOSAL,
    parameters: z.object({
      agentId: z.string(),
      path: z.string().describe('Relative path, e.g. notes/todo.md'),
      content: z
        .string()
        .optional()
        .describe('Initial content; empty by default.'),
      confirm: z.boolean().optional(),
      proposalId: z.string().optional(),
    }),
  })
  async createAgentFile(
    args: {
      agentId: string;
      path: string;
      content?: string;
      confirm?: boolean;
      proposalId?: string;
    },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, args.agentId);
    if (!agent) return agentNotFound(httpRequest, args.agentId);
    return this.proposeOrApply(
      { ...args, content: args.content ?? '' },
      'create',
      httpRequest,
      agent,
      () =>
        operatorOnly(httpRequest, agent, 'Changing a conversation transcript'),
    );
  }

  @Tool({
    name: 'skip_agent_file_proposal',
    topic: ToolTopics.AgentWorkspace,
    effect: 'write',
    title: 'Skip a proposed file change',
    template: 'Do not apply the change you proposed to the agent «name»',
    description:
      'Closes a pending proposal of write_agent_file, create_agent_file or ' +
      'import_agent_files without writing anything, when the person says ' +
      'no. Its card in the chat then shows it as skipped. Takes the ' +
      '`proposalId` the proposing call returned. A proposal that was ' +
      'already applied or skipped is answered with how it ended.',
    parameters: z.object({
      agentId: z.string(),
      proposalId: z.string().describe('The id returned by the proposing call.'),
    }),
  })
  async skipAgentFileProposal(
    args: { agentId: string; proposalId: string },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, args.agentId);
    if (!agent) return agentNotFound(httpRequest, args.agentId);
    let row: IFileChangeProposal;
    try {
      row = await this.proposals.get(args.proposalId);
    } catch {
      return err(`No proposal ${args.proposalId}.`);
    }
    if (row.agentId !== args.agentId) {
      return err(`Proposal ${args.proposalId} belongs to another agent.`);
    }
    // Whoever may not say yes to a proposal may not say no to it either,
    // nor learn how it ended: the same two closed kinds as at the yes.
    const closed = proposalTouchesTranscripts(row)
      ? operatorOnly(httpRequest, agent, 'Changing a conversation transcript')
      : row.kind === 'single' && isAccessStorePath(row.path ?? '')
        ? storeClosed(httpRequest)
        : null;
    if (closed) return closed;
    // And a change to a file that holds an administrators' part (RANCH-136)
    // was proposed by one of them: it is theirs to drop.
    const kept =
      row.status === 'pending'
        ? await this.keptAtConfirm(httpRequest, row)
        : null;
    if (kept) return kept;
    try {
      const done = await this.proposals.skip(
        args.proposalId,
        `agent:${callerAgentId(httpRequest) ?? 'operator'}`,
      );
      return ok(this.finalResult(done));
    } catch (e) {
      if (e instanceof ProposalNotPendingError)
        return ok(this.finalResult(e.row));
      return err(this.messageOf(e, 'Could not skip the proposal'));
    }
  }

  /**
   * `transcripts` is asked twice (RANCH-79): before a proposal is made,
   * because its card shows the file's present text beside the new one, and
   * before one is applied, by what the proposal changes and not by the path
   * this call happens to name. The store of who is let in is asked about at
   * the same two places (RANCH-126), and a change to it is not proposed
   * under a running agent: its card would ask for a yes that is refused.
   */
  private async proposeOrApply(
    args: {
      agentId: string;
      path: string;
      content: string;
      confirm?: boolean;
      proposalId?: string;
    },
    op: 'write' | 'create',
    httpRequest: AuthedRequest,
    agent: { name: string; status?: string | null },
    transcripts: TranscriptGuard,
  ) {
    const chatAgentId = callerAgentId(httpRequest) ?? 'operator';

    if (args.confirm) {
      return this.confirmProposal(
        args.agentId,
        args.proposalId,
        chatAgentId,
        undefined,
        transcripts,
        httpRequest,
      );
    }
    const closed = isTranscriptPath(args.path)
      ? transcripts()
      : isAccessStorePath(args.path)
        ? (storeClosed(httpRequest) ??
          (agentWritesAccessStore(agent) ? storeBusy() : null))
        : null;
    if (closed) return closed;
    if (Buffer.byteLength(args.content, 'utf-8') > MAX_EDIT_BYTES) {
      return err(
        `${args.path} is too large to write from the chat (limit ${MAX_EDIT_BYTES} bytes) — ask the person to use the Files tab.`,
      );
    }
    // Before a proposal is made: its card shows the file's present text.
    const kept =
      this.ownMarker(httpRequest, args.path, args.content) ??
      (await this.keptForAdmins(
        httpRequest,
        args.agentId,
        [args.path],
        'Changing',
      ));
    if (kept) return kept;
    try {
      const row = await this.proposals.propose({
        agentId: args.agentId,
        chatAgentId,
        path: args.path,
        content: args.content,
        op,
      });
      return ok(this.pendingResult(row, agent.name));
    } catch (e) {
      return err(
        this.messageOf(e, `Could not propose the change to ${args.path}`),
      );
    }
  }

  // ── Import through a proposal (CLEAN-112) ────────────────────────

  @Tool({
    name: 'import_agent_files',
    topic: ToolTopics.AgentWorkspace,
    effect: 'write',
    title: 'Import files into a workspace',
    template: 'Import «attachment(s) or link» into the agent «name»',
    destructive: true,
    description:
      'Imports a zip with the workspace layout (root files, data/, memory/, ' +
      'skills/, workspace/). Give either the id of the chat attachment the ' +
      'person uploaded or an https link. The first call stages the archive ' +
      'and previews it (added / changed / removed / skipped); the person ' +
      'must accept. `mode: replace` also deletes files that are not in the ' +
      'archive and needs its own explicit acceptance (confirmRemove). ' +
      'Chat attachments are limited to 10 MB; larger archives go through ' +
      'the Import button in the Files tab (a local file picker stays in the ' +
      'console) or a link. ' +
      'Plain files work too: give `attachmentIds` (one or more non-zip ' +
      'attachments). Each is matched by its exact file name anywhere in the ' +
      'workspace: one match → it replaces that file; none → it is added in ' +
      '`targetFolder` (root by default); several → the result lists the ' +
      'candidates under `needsChoice` and you must ask the person, then ' +
      'call again with `targets: [{ name, path }]`. Selected files never ' +
      'delete anything. ' +
      CONFIRM_BY_PROPOSAL,
    parameters: z.object({
      agentId: z.string(),
      attachmentId: z
        .string()
        .optional()
        .describe(
          'Id of an attachment in this chat: a zip (workspace archive) or one plain file.',
        ),
      attachmentIds: z
        .array(z.string())
        .optional()
        .describe(
          'Ids of plain (non-zip) attachments to import as selected files.',
        ),
      url: z.string().optional().describe('https link to a zip.'),
      mode: z.enum(['merge', 'replace']).optional(),
      includeSessions: z.boolean().optional(),
      targetFolder: z
        .string()
        .optional()
        .describe(
          'Selected files: folder for names that match nothing; empty = root.',
        ),
      targets: z
        .array(z.object({ name: z.string(), path: z.string() }))
        .optional()
        .describe(
          'Selected files: the chosen path per file name, after the person settled an ambiguous name.',
        ),
      confirm: z.boolean().optional(),
      proposalId: z.string().optional(),
      confirmRemove: z
        .boolean()
        .optional()
        .describe('Replace mode: the person also accepted the removals.'),
    }),
  })
  async importAgentFiles(
    args: {
      agentId: string;
      attachmentId?: string;
      attachmentIds?: string[];
      url?: string;
      mode?: 'merge' | 'replace';
      includeSessions?: boolean;
      targetFolder?: string;
      targets?: IImportTarget[];
      confirm?: boolean;
      proposalId?: string;
      confirmRemove?: boolean;
    },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, args.agentId);
    if (!agent) return agentNotFound(httpRequest, args.agentId);
    const chatAgentId = callerAgentId(httpRequest) ?? 'operator';
    // Without `includeSessions` an import skips the transcript folders by
    // itself, in both directions; with it, it replaces them (RANCH-79).
    const transcripts: TranscriptGuard = () =>
      operatorOnly(
        httpRequest,
        agent,
        'Importing conversation transcripts (includeSessions)',
      );

    if (args.confirm) {
      return this.confirmProposal(
        args.agentId,
        args.proposalId,
        chatAgentId,
        args.confirmRemove,
        transcripts,
        httpRequest,
      );
    }
    const closed = args.includeSessions ? transcripts() : null;
    if (closed) return closed;

    // Selected files (CLEAN-192): explicit ids, or one attachment that is
    // not a zip. Same rule as the Files-tab dialog, same services.
    if (args.attachmentIds?.length) {
      return this.importSelectedFiles(
        agent.name,
        args,
        chatAgentId,
        httpRequest,
        args.attachmentIds,
      );
    }

    let zip: Buffer;
    let source: 'attachment' | 'url';
    try {
      if (args.attachmentId) {
        // Attachments are scoped to the chat agent (the one the person is
        // talking to), never to the target workspace.
        const stored = await this.attachments.fetch(
          chatAgentId,
          args.attachmentId,
        );
        if (!stored)
          return err(
            `Attachment ${args.attachmentId} was not found in this chat.`,
          );
        if (!looksLikeZip(stored)) {
          return this.importSelectedFiles(
            agent.name,
            args,
            chatAgentId,
            httpRequest,
            [args.attachmentId],
            [stored],
          );
        }
        zip = stored.body;
        source = 'attachment';
      } else if (args.url) {
        zip = await this.fetchArchive(args.url);
        source = 'url';
      } else {
        return err(
          'Give either `attachmentId` (a zip attached in the chat) or `url` (an https link).',
        );
      }
    } catch (e) {
      return err(this.messageOf(e, 'Could not fetch the archive'));
    }

    const mode = args.mode ?? 'merge';
    const includeSessions = args.includeSessions ?? false;
    try {
      const { entries, wrapperStripped } = await this.archive.validate(zip);
      const kept = await this.importKeptForAdmins(
        httpRequest,
        args.agentId,
        entries,
        mode === 'replace',
      );
      if (kept) return kept;
      const importId = randomUUID();
      await this.files.putStage(args.agentId, importId, zip, {
        agentId: args.agentId,
        source,
        size: zip.length,
        entries: entries.length,
        createdAt: new Date(),
      });
      const plan = await this.archive.plan(
        args.agentId,
        entries,
        { mode, includeSessions },
        { importId, wrapperStripped },
      );
      const row = await this.proposals.proposeImport({
        agentId: args.agentId,
        chatAgentId,
        importId,
        plan,
        mode,
        includeSessions,
      });
      return ok({
        ...this.pendingResult(row, agent.name),
        plan: {
          mode,
          includeSessions,
          counts: plan.counts,
          totalBytes: plan.totalBytes,
          wrapperStripped: plan.wrapperStripped,
          warnings: plan.warnings,
          sample: plan.entries
            .filter((e) => e.action !== 'unchanged')
            .slice(0, 20),
        },
      });
    } catch (e) {
      return err(this.messageOf(e, 'The archive was refused'));
    }
  }

  /**
   * Plain attachments → resolve by name → (ask on ambiguity) → stage as a
   * files stage → the same set proposal and card as an archive import.
   */
  private async importSelectedFiles(
    agentName: string,
    args: {
      agentId: string;
      mode?: 'merge' | 'replace';
      targetFolder?: string;
      targets?: IImportTarget[];
    },
    chatAgentId: string,
    httpRequest: Request,
    attachmentIds: string[],
    prefetched: StoredAttachment[] = [],
  ) {
    if (args.mode === 'replace') {
      return err(
        'Selected files never remove anything; use a workspace archive for replace.',
      );
    }
    if (attachmentIds.length > IMPORT_MAX_FILES) {
      return err(
        `Too many files (${attachmentIds.length}); the limit is ${IMPORT_MAX_FILES}. Use a workspace archive instead.`,
      );
    }

    const stored: StoredAttachment[] = [...prefetched];
    try {
      for (const id of attachmentIds.slice(prefetched.length)) {
        const s = await this.attachments.fetch(chatAgentId, id);
        if (!s) return err(`Attachment ${id} was not found in this chat.`);
        stored.push(s);
      }
    } catch (e) {
      return err(this.messageOf(e, 'Could not fetch the attachments'));
    }
    for (const s of stored) {
      if (s.body.length > IMPORT_MAX_FILE_BYTES) {
        return err(
          `${s.name} is over the per-file limit (${IMPORT_MAX_FILE_BYTES} bytes).`,
        );
      }
    }

    try {
      const targetFolder = normaliseTargetFolder(args.targetFolder);
      const existing = await this.files.listWithEtags(args.agentId);
      const names = stored.map((s) => s.name);
      // Matched by name, a file is named in the answer: the store of who is
      // let in is no match for a caller who is not listed it (RANCH-126).
      const withoutStore = !callerIsOperator(httpRequest);
      const rows = resolveSelectedFiles(
        names,
        targetFolder,
        existing.filter((f) => !(withoutStore && isAccessStorePath(f.path))),
      );

      const chosen = new Map(
        (args.targets ?? []).map((t) => [t.name, t.path] as const),
      );
      const needsChoice = rows
        .filter((r) => r.match === 'ambiguous' && !chosen.has(r.name))
        .map((r) => ({
          name: r.name,
          candidates: r.candidates,
          addAsNew: joinFolder(targetFolder, r.name),
        }));
      if (needsChoice.length > 0) {
        return ok({
          ok: true,
          status: 'needs_choice',
          agentId: args.agentId,
          agentName,
          targetFolder,
          needsChoice,
          next: 'Ask the person which file each name should replace (or whether to add it as new in the target folder), then call again with `targets: [{ name, path }]` for those names.',
        });
      }

      const targets: IImportTarget[] = rows.map((r) => ({
        name: r.name,
        path: chosen.get(r.name) ?? (r.path as string),
      }));
      const paths = validateTargets(targets, rows, targetFolder);
      const entries = toArchiveEntries(
        stored.map((s) => ({ name: s.name, bytes: s.body })),
        paths,
      );
      const kept = await this.importKeptForAdmins(
        httpRequest,
        args.agentId,
        entries,
        false,
      );
      if (kept) return kept;
      const zip = await buildFilesZip(entries);
      const importId = randomUUID();
      await this.files.putStage(args.agentId, importId, zip, {
        agentId: args.agentId,
        source: 'attachment',
        size: zip.length,
        entries: entries.length,
        createdAt: new Date(),
        kind: 'files',
        expected: expectedEtags(entries, existing),
      });
      const plan = await this.archive.plan(
        args.agentId,
        entries,
        { mode: 'merge', includeSessions: false },
        { importId, wrapperStripped: null },
      );
      const row = await this.proposals.proposeImport({
        agentId: args.agentId,
        chatAgentId,
        importId,
        plan,
        mode: 'merge',
        includeSessions: false,
      });
      return ok({
        ...this.pendingResult(row, agentName),
        plan: {
          mode: 'merge',
          counts: plan.counts,
          totalBytes: plan.totalBytes,
          warnings: plan.warnings,
          sample: plan.entries.slice(0, 20),
        },
        targets: entries.map((e) => e.path),
      });
    } catch (e) {
      return err(this.messageOf(e, 'The files were refused'));
    }
  }

  private async confirmProposal(
    agentId: string,
    proposalId: string | undefined,
    chatAgentId: string,
    confirmRemove: boolean | undefined,
    transcripts: TranscriptGuard,
    httpRequest: Request,
  ) {
    if (!proposalId) {
      return err(
        'No pending proposal to confirm: call without confirm first to propose, then confirm with its proposalId.',
      );
    }
    let row: IFileChangeProposal;
    try {
      row = await this.proposals.get(proposalId);
    } catch {
      return err(`No proposal ${proposalId}.`);
    }
    if (row.agentId !== agentId) {
      return err(`Proposal ${proposalId} belongs to another agent.`);
    }
    // A proposal somebody else made is applied by whoever says yes: one
    // that writes a transcript is not this caller's to accept (RANCH-79).
    // Nor is one that saves the store of who is let in (RANCH-126). An
    // import never holds that file, so only a single proposal can.
    const closed = proposalTouchesTranscripts(row)
      ? transcripts()
      : row.kind === 'single' && isAccessStorePath(row.path ?? '')
        ? storeClosed(httpRequest)
        : null;
    if (closed) return closed;
    if (row.status !== 'pending') {
      // The person may have pressed Apply on the card already — say so.
      return ok(this.finalResult(row));
    }
    // Asked again at the yes (RANCH-136): an administrator may have written
    // a part of their own since the proposal was made.
    const kept = await this.keptAtConfirm(httpRequest, row);
    if (kept) return kept;
    try {
      const done = await this.proposals.apply(proposalId, {
        actor: `agent:${chatAgentId}`,
        via: 'tool',
        confirmRemove,
      });
      return ok(this.finalResult(done));
    } catch (e) {
      if (e instanceof ProposalNotPendingError)
        return ok(this.finalResult(e.row));
      // The proposal stays pending: it is applied once the agent is stopped.
      if (e instanceof AgentRunningRefusal) return storeBusy();
      if (e instanceof ProposalNeedsRemoveConfirmError) {
        return err(
          `Replace would remove ${e.remove} files that are not in the archive. Ask the person to accept the removals, then call again with confirm: true, proposalId and confirmRemove: true.`,
        );
      }
      return err(this.messageOf(e, 'Could not apply the proposal'));
    }
  }

  private pendingResult(row: IFileChangeProposal, agentName: string) {
    return {
      ok: true,
      proposalId: row.id,
      status: 'pending',
      agentId: row.agentId,
      agentName,
      summary:
        row.kind === 'single'
          ? {
              path: row.path,
              op: row.op,
              additions: row.additions,
              deletions: row.deletions,
              changedLines: row.changedLines,
              firstChangedLine: row.firstChangedLine,
              diffStatus: row.diffStatus,
              proposedBytes: row.proposedBytes,
            }
          : { counts: row.summary?.counts, mode: row.mode },
      next:
        'Show the person the change and wait. Call again with confirm: true ' +
        'and this proposalId only after they accept in the chat or press Apply on the card.',
    };
  }

  private finalResult(row: IFileChangeProposal) {
    return {
      ok: row.status === 'applied',
      proposalId: row.id,
      status: row.status,
      agentId: row.agentId,
      path: row.path,
      reason: row.reason,
      result: row.result,
      notice:
        row.status === 'applied'
          ? 'Saved to S3. The running agent picks it up on its next restart.'
          : row.status === 'stale'
            ? 'The file changed since this was proposed — read it again and propose anew.'
            : undefined,
    };
  }

  /** https only, public addresses only, capped at the archive limit. */
  private async fetchArchive(url: string): Promise<Buffer> {
    // Resolve once, refuse what is not public, and PIN that address into
    // the connection: a second resolution at connect time is what a
    // DNS-rebinding host exploits (public answer for the check, private one
    // for the fetch). TLS still validates the certificate against the
    // hostname (SNI is set from `servername`), so the pin does not weaken
    // the transport.
    const pinned = await archiveLinkAddress(url);
    return downloadPinned(
      pinned.target,
      pinned.address,
      pinned.family,
      IMPORT_MAX_ARCHIVE_BYTES,
    );
  }

  private messageOf(e: unknown, fallback: string): string {
    const msg = (e as { message?: unknown })?.message;
    if (typeof msg === 'string' && msg) return msg;
    if (Array.isArray(msg)) return msg.join('; ');
    return fallback;
  }

  @Tool({
    name: 'delete_agent_file',
    topic: ToolTopics.AgentWorkspace,
    effect: 'write',
    title: 'Delete a workspace file',
    template: 'Delete «path» from the agent «name»',
    destructive: true,
    description:
      'Delete one file from the agent workspace in S3, or a whole folder ' +
      '(for example a skill directory) when `recursive` is true. Resolve the ' +
      'agent id with list_agents and the path with list_agent_files first. ' +
      'Returns the number of objects deleted. Template-managed skills come ' +
      'back on the next restart unless the agent is detached from the ' +
      'template. ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      agentId: z.string(),
      path: z.string().describe('Relative path, e.g. skills/x-poster/SKILL.md'),
      recursive: z
        .boolean()
        .optional()
        .describe(
          'When true, `path` is a folder and every file under it is deleted.',
        ),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async deleteAgentFile(
    args: {
      agentId: string;
      path: string;
      recursive?: boolean;
      confirm?: boolean;
    },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, args.agentId);
    if (!agent) return agentNotFound(httpRequest, args.agentId);

    // Before the question (RANCH-79): a yes must not be asked for what
    // will be refused. A folder is judged by what it could hold.
    const closed = (
      args.recursive
        ? mayHoldTranscripts(args.path)
        : isTranscriptPath(args.path)
    )
      ? operatorOnly(
          httpRequest,
          agent,
          args.recursive
            ? 'Deleting a folder that holds conversation transcripts'
            : 'Deleting a conversation transcript',
        )
      : null;
    if (closed) return closed;
    // The store of who is let in (RANCH-126), judged the same way.
    const notTheirs = (
      args.recursive
        ? mayHoldAccessStore(args.path)
        : isAccessStorePath(args.path)
    )
      ? storeClosed(httpRequest)
      : null;
    if (notTheirs) return notTheirs;
    // Under a running agent (FR-038) a folder is judged by what it holds
    // today: operators delete folders of a running agent.
    if (
      agentWritesAccessStore(agent) &&
      (await deleteRemovesAccessStore(
        this.files,
        args.agentId,
        args.path,
        args.recursive,
      ))
    ) {
      return storeBusy();
    }

    // A folder is judged by the markdown files it holds today (RANCH-136).
    const folder = normaliseWorkspacePath(args.path);
    const kept = await this.keptForAdmins(
      httpRequest,
      args.agentId,
      args.recursive && !callerIsOperator(httpRequest)
        ? (await this.files.list(args.agentId))
            .map((n) => n.path)
            .filter(
              (p) =>
                !folder || normaliseWorkspacePath(p).startsWith(`${folder}/`),
            )
        : [args.path],
      'Deleting',
    );
    if (kept) return kept;

    const what = args.recursive
      ? `delete the folder «${args.path}» and everything under it from the agent «${agent.name}»`
      : `delete «${args.path}» from the agent «${agent.name}»`;
    const refusal = confirmed(args, what);
    if (refusal) return refusal;

    let deleted = 1;
    try {
      if (args.recursive) {
        deleted = await this.files.deletePrefix(args.agentId, args.path);
      } else {
        await this.files.delete(args.agentId, args.path);
      }
    } catch (e) {
      // A secret store is write-only (RANCH-8): say so, as the route does.
      if (e instanceof ForbiddenException) return err(e.message);
      throw e;
    }

    return ok({
      agentId: args.agentId,
      path: args.path,
      recursive: Boolean(args.recursive),
      deleted,
      notice:
        'Removed from S3 only. The running agent keeps its boot-time copy ' +
        'until restarted; a template-managed skill is recreated on restart ' +
        'unless the agent is detached from its template.',
    });
  }

  @Tool({
    name: 'sync_agent_files',
    topic: ToolTopics.AgentWorkspace,
    effect: 'write',
    title: 'Sync files from the pod',
    template: 'Sync the workspace files of the agent «name» from its pod',
    description:
      'Ask the running agent to push its local workspace files to S3, so the ' +
      'console and read_agent_file see what the pod sees. Refuses with an ' +
      '`atRisk` list (and does NOT sync) when S3 holds files edited from ' +
      "Ranch (console, tools, import) after the pod's last pull or push — " +
      'those could be overwritten; files the pod uploaded itself are never ' +
      'listed. Show the ' +
      'list to the person; call again with `confirm: true` only after they ' +
      'accepted the risk. Returns `agentOnline` and the number of files ' +
      'pushed; an offline agent pushes nothing.',
    parameters: z.object({
      agentId: z.string(),
      confirm: z
        .boolean()
        .optional()
        .describe(
          'Set true only after the person saw the at-risk list and accepted ' +
            'that those S3 files may be overwritten.',
        ),
    }),
  })
  async syncAgentFiles(
    args: { agentId: string; confirm?: boolean },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, args.agentId);
    if (!agent) return agentNotFound(httpRequest, args.agentId);

    // Same guard as FileController.sync (CLEAN-50): `confirm` skips the
    // check because the operator already saw and accepted the list.
    if (!args.confirm) {
      const { baseline, atRisk } = await this.syncGuard.assess(
        args.agentId,
        agent.lastPullAt,
        agent.lastSyncAt,
      );
      if (baseline && atRisk.length > 0) {
        // A transcript at risk is counted, not named, for a person who is
        // not listed them (RANCH-79): the sync still waits for their yes.
        // The store of who is let in, the same for a caller who is not an
        // operator (RANCH-126).
        const withoutTranscripts = managesByGrantOnly(httpRequest, agent);
        const withoutStore = !callerIsOperator(httpRequest);
        const stores = atRisk.filter(
          (n) => withoutStore && isAccessStorePath(n.path),
        ).length;
        const named = atRisk.filter(
          (n) =>
            !(withoutTranscripts && isTranscriptPath(n.path)) &&
            !(withoutStore && isAccessStorePath(n.path)),
        );
        const transcripts = atRisk.length - named.length - stores;
        return ok({
          requiresConfirmation: true,
          synced: false,
          atRisk: named.map((n) => ({
            path: n.path,
            updatedAt: n.updatedAt.toISOString(),
          })),
          ...(transcripts > 0 ? { transcriptsAtRisk: transcripts } : {}),
          ...(stores > 0 ? { accessListAtRisk: stores } : {}),
          baseline: baseline.toISOString(),
          notice:
            'Not synced. These S3 files changed after the pod last aligned ' +
            'with S3 and a sync may overwrite them. Show the list to the ' +
            'person; call again with confirm: true once they accept.',
        });
      }
    }

    const result = await this.bridle.syncAgent(args.agentId);
    // Offline sync did nothing, so it must not advance the conflict baseline.
    if (result.agentOnline) {
      await this.agents.setLastSyncAt(args.agentId);
    }
    return ok({
      agentId: args.agentId,
      agentOnline: result.agentOnline,
      pushed: result.pushed,
      ...(result.agentOnline
        ? {}
        : {
            notice:
              'The agent is not connected, nothing was pushed. Start or ' +
              'restart it and sync again.',
          }),
    });
  }

  @Tool({
    name: 'export_agent_files',
    topic: ToolTopics.AgentWorkspace,
    effect: 'read',
    title: 'Export the workspace',
    template: 'Export the workspace of the agent «name»',
    description:
      'Prepare a download of the whole agent workspace (files, skills, ' +
      'runtime state) as a zip — the safety net before a destructive change. ' +
      'The zip cannot travel through the chat: the result gives the console ' +
      'path to open (it needs the person’s login) and how many files the ' +
      'archive will hold. Stored secrets are write-only and not exported. ' +
      'Resolve the agent id with list_agents first.',
    parameters: z.object({ agentId: z.string() }),
  })
  async exportAgentFiles(
    { agentId }: { agentId: string },
    _context: unknown,
    httpRequest: AuthedRequest,
  ) {
    const agent = await this.manageable(httpRequest, agentId);
    if (!agent) return agentNotFound(httpRequest, agentId);

    // The count is of what this caller is listed (RANCH-79). The download
    // itself is a console route, which a granted ability does not open.
    const withoutTranscripts = managesByGrantOnly(httpRequest, agent);
    const withoutStore = !callerIsOperator(httpRequest);
    const nodes = (await this.files.list(agentId)).filter(
      (n) =>
        !(withoutTranscripts && isTranscriptPath(n.path)) &&
        !(withoutStore && isAccessStorePath(n.path)),
    );
    return ok({
      agentId,
      agentName: agent.name,
      fileCount: nodes.length,
      downloadPath: `/agents/${agentId}/files/export`,
      note: 'Open this path in the console (it needs your login) to download the zip.',
    });
  }
}

/**
 * HTTPS GET that connects to `address` (already checked) instead of resolving
 * the hostname again, never follows redirects (a redirect could point back
 * inside), and stops reading past `maxBytes`. Exported for the spec.
 */
export function downloadPinned(
  target: URL,
  address: string,
  family: number,
  maxBytes: number,
  timeoutMs = 30_000,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const req = httpsRequest(
      {
        protocol: 'https:',
        hostname: target.hostname,
        servername: target.hostname,
        port: target.port || 443,
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        headers: { accept: 'application/zip, application/octet-stream' },
        timeout: timeoutMs,
        // The pin: whatever the resolver says now is ignored in favour of the
        // address that passed the private-range check.
        lookup: (_host, options, callback) => {
          if (
            options &&
            typeof options === 'object' &&
            (options as { all?: boolean }).all
          ) {
            (
              callback as (
                e: null,
                a: Array<{ address: string; family: number }>,
              ) => void
            )(null, [{ address, family }]);
          } else {
            (callback as (e: null, a: string, f: number) => void)(
              null,
              address,
              family,
            );
          }
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(
            new Error('The link redirects — give the final address instead'),
          );
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`The link answered ${status}`));
          return;
        }
        const declared = Number(res.headers['content-length'] ?? '0');
        if (declared > maxBytes) {
          res.destroy();
          reject(new Error(`The archive is over the ${maxBytes}-byte limit`));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            res.destroy();
            reject(new Error(`The archive is over the ${maxBytes}-byte limit`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('The link did not answer in time'));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Where an archive link may be fetched from, checked the way every outside
 * address is (RANCH-79, `setup/outsideAddress`): https, no credentials,
 * every address the name resolves to public. Stricter than the rule in one
 * thing, as it always was: nothing here is allowed by the Owner's internal
 * host list or by a run from source, because the link comes out of a chat.
 * So the sentences are this tool's own and promise no setting. A name that
 * answers inside and one that does not answer get the same sentence.
 */
export async function archiveLinkAddress(
  url: string,
  lookup?: OutsideLookupFn,
): Promise<{ target: URL; address: string; family: number }> {
  try {
    const resolved = await resolveOutsideAddress(
      url,
      { internalHosts: [], runFromSource: false },
      lookup,
    );
    const [first] = resolved.addresses;
    return {
      target: resolved.url,
      address: first.address,
      family: first.family,
    };
  } catch (e) {
    if (!(e instanceof OutsideAddressRefused)) throw e;
    switch (e.reason) {
      case 'credentials':
        throw new Error('The link must not carry credentials');
      case 'private_host':
      case 'private_address':
        throw new Error('The link points at a private address');
      case 'unresolved':
        throw new Error('The link does not resolve to a public address');
      default:
        throw new Error('Only https links are accepted');
    }
  }
}

/**
 * Whether an address is anything but a public one. Kept under this name
 * for its callers; the judgement is `isPublicAddress` of the
 * outside-address rule, so there is one table of ranges in the API.
 */
export function isPrivateAddress(address: string): boolean {
  return !isPublicAddress(address);
}
