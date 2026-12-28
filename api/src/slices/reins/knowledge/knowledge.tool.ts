import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import { Request } from 'express';
import { IAuthTokenPayload } from '#/user/auth/domain';
import { IAgentGateway } from '#/agent/agent/domain';
import { ITemplateGateway } from '#/agent/template/domain';
import { IDynamicallyDescribedTool } from '#/mcp/interfaces/dynamic-description.interface';
import { KnowledgeService } from './domain/knowledge.service';
import { IKnowledgeGateway } from './domain/knowledge.gateway';
import { LightragTimeoutError } from '../lightrag/domain/lightrag.types';
import { agentHasKnowledge, boundKnowledgeIds } from './domain/boundKnowledge';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import {
  fitContextToBudget,
  IContextBlock,
  MIN_BUDGET_PER_BASE,
  TOOL_RESULT_BUDGET_CHARS,
} from './domain/knowledgeContext';

// The result is what the retrieval service found, verbatim, not an answer
// its model wrote (CLEAN-184): a refusal written by another model used to
// reach the agent as if the documents had said "no". The batching sentence
// stays: lookups run concurrently, and models that are not told so ask one
// at a time and make the user wait for the sum.
const BASE_DESCRIPTION =
  'Search your bound knowledge bases and get back the matching document fragments verbatim, each with the document it came from. You compose the answer from those fragments yourself; nothing in the result was written by another model. MUST be called FIRST, before drafting any response, when the user asks about a topic that could plausibly be covered by your bound knowledge bases (see the list below). Do NOT hedge with phrases like "isn\'t explicitly detailed" or "based on what I know" before calling this tool - drafting an answer first and then querying is a bug. When the request contains several independent questions, issue all of those calls in the same turn rather than one after another: they run concurrently. Prefer this over web_search for anything that could be in user-uploaded content.\n\n' +
  'Reading the result: `passages` are exact excerpts (tables and lists come through as text); when a passage answers the question directly, answer with confidence and cite its source - do not add "I cannot guarantee" or "check the spec sheet". `truncated: true` means more matches existed than fit; ask a narrower question if you need them. A lookup that returns no passages or `no_relevant_content` only means that phrasing matched nothing; it never contradicts a passage another lookup returned. `facts` are short graph relations, secondary to passages.\n\n' +
  'Phrasing lookups: the documents are spec sheets, order forms and manuals - search in their vocabulary. Use the official feature name ("Adaptive Front-Lighting System (AFS)", not "adaptive headlights"), the exact trim names, and the model year. If a lookup in the visitor\'s words brings nothing from the document that should hold the answer, run one more lookup in spec-sheet terms before concluding anything. For a "which trim has X" / "is X standard on" question, do not start with an unfiltered search: call list_knowledge_documents with the model and year, then make the FIRST lookup here with `document` set to that year\'s Spec Deck "Equipment & Features" sheet (as the listing spells it) and a query naming the feature as the deck spells it plus "Std" — that one lookup returns the whole row with every trim cell. Use `document` the same way whenever you know which document owns a fact. The knowledge_id parameter is optional and rarely worth setting: one call covers everything bound to you.';

interface ToolResult {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

/**
 * Compact on purpose: indentation and newlines in pretty-printed JSON are
 * budget spent on nothing, and the budget is measured on this very string.
 */
const okCompact = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
});

const err = (message: string): ToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true,
});

type ContextBlockOrError =
  | IContextBlock
  | { knowledge_id: string; knowledge_name: string | null; error: string };

@ToolAudience('everyone')
@Injectable()
export class KnowledgeTool
  implements IDynamicallyDescribedTool, IConditionallyListedTool
{
  private readonly logger = new Logger(KnowledgeTool.name);

  constructor(
    private readonly knowledgeService: KnowledgeService,
    private readonly agentGateway: IAgentGateway,
    private readonly templateGateway: ITemplateGateway,
    private readonly knowledgeGateway: IKnowledgeGateway,
  ) {}

  /**
   * An agent is offered the search when it has a knowledge base (RANCH-120).
   * The tool came with the Knowledge server, which an agent was handed only
   * when it had one, and with the Documents server, which every agent had:
   * so an agent with no base was offered a search over nothing. Every agent
   * has the one Ranch server now, and the tool says it. A caller that is not
   * an agent is listed it as before; the call itself refuses them.
   */
  async isListedForRequest(
    httpRequest: Request & { user?: IAuthTokenPayload },
  ): Promise<boolean> {
    const agentId = this.extractAgentId(httpRequest);
    if (!agentId) return true;
    return agentHasKnowledge(
      agentId,
      this.agentGateway,
      this.templateGateway,
      this.knowledgeGateway,
    );
  }

  /**
   * MCP tools/list is invoked per-session at agent startup. Returning a
   * description that lists the bases bound to the calling agent (name +
   * description) gives the LLM enough context to decide when to query
   * without first having to enumerate via a separate tool. Returns null
   * (= use static description) when the caller isn't an agent or has no
   * bound bases.
   */
  async describeForRequest(
    httpRequest: Request & { user?: IAuthTokenPayload },
  ): Promise<string | null> {
    const agentId = this.extractAgentId(httpRequest);
    if (!agentId) return null;

    const allowedIds = await this.resolveAllowedIds(agentId);
    if (allowedIds.length === 0) return null;

    const bases = await this.knowledgeGateway.findExistingByIds(allowedIds);
    if (bases.length === 0) return null;

    const lines = bases.map((b) => {
      const description = b.description?.trim();
      return description
        ? `- "${b.name}" (id: ${b.id}) - ${description}`
        : `- "${b.name}" (id: ${b.id})`;
    });
    return [
      BASE_DESCRIPTION,
      '',
      'Knowledge bases bound to this agent (you can omit knowledge_id to search all of them):',
      ...lines,
    ].join('\n');
  }

  @Tool({
    name: 'query_knowledge',
    topic: ToolTopics.Knowledge,
    effect: 'read',
    title: 'Ask the knowledge bases',
    template: 'What does our knowledge say about «question»?',
    description: BASE_DESCRIPTION,
    parameters: z.object({
      knowledge_id: z
        .string()
        .optional()
        .describe(
          'Optional. Omit to search all knowledge bases bound to this agent. Provide only when you already know the specific knowledge base id.',
        ),
      query: z.string().describe('Natural-language search query.'),
      document: z
        .union([z.string(), z.array(z.string())])
        .optional()
        .describe(
          'Optional. The name of the document (or a few names) to search in, as list_knowledge_documents shows it. For a "which trim has X" / "is X standard on" question this is not optional in practice: call list_knowledge_documents with the model and year, then make THIS the first lookup with document = that year\'s Spec Deck "Equipment & Features" sheet (or "Equipment and Features - Hatchback" / "- Sedan") and a query naming the feature as the deck spells it plus "Std" — one lookup returns the whole row. Unfiltered searches first burn the turn without reaching the row. A name that matches nothing returns an error naming the next step. Omit for a search across everything else.',
        ),
    }),
  })
  async query(
    {
      knowledge_id,
      query,
      document,
    }: { knowledge_id?: string; query: string; document?: string | string[] },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ): Promise<ToolResult> {
    const callerAgentId = this.extractAgentId(httpRequest);
    if (!callerAgentId) {
      return err('query_knowledge can only be called by an agent runtime.');
    }

    const allowedIds = await this.resolveAllowedIds(callerAgentId);
    if (allowedIds.length === 0) {
      return err(
        'No knowledge bases are bound to this agent. Skip this tool and try web_search or other sources.',
      );
    }

    if (knowledge_id && !allowedIds.includes(knowledge_id)) {
      return err(
        `Knowledge ${knowledge_id} not bound to this agent. Available: ${allowedIds.join(', ')}. Omit knowledge_id to search all of them.`,
      );
    }

    const targetIds = knowledge_id ? [knowledge_id] : allowedIds;
    // One name or several; blank entries are not a filter (CLEAN-203).
    const documents = (
      document === undefined
        ? []
        : Array.isArray(document)
          ? document
          : [document]
    )
      .map((d) => d.trim())
      .filter((d) => d.length > 0);

    try {
      // Names resolve from the caller's bound set only — the tool never
      // reads a full base list (FR-004).
      const bases = await this.knowledgeGateway.findExistingByIds(targetIds);
      const nameOf = new Map(bases.map((b) => [b.id, b.name]));

      // Every bound base is asked by its own id. Bases still on the shared
      // pool answer from one index, and used to be asked once through the
      // first of them; the service now keeps only the passages of the base
      // it was asked for (RANCH-79), so one question through the first would
      // silently lose what the others hold. The price is one retrieval per
      // pooled base until they have moved to their own index.
      const queryIds = targetIds;

      // The whole result must stay inside the runtime's window; with several
      // bases each gets a share, never less than a readable minimum.
      const budgetPerBase = Math.max(
        MIN_BUDGET_PER_BASE,
        Math.floor(TOOL_RESULT_BUDGET_CHARS / queryIds.length),
      );

      // One retrieval per bound base against that base's own instance; each
      // block names the base it came from (FR-006). A base that cannot be
      // reached is named rather than silently narrowing the answer.
      const results: ContextBlockOrError[] = await Promise.all(
        queryIds.map(async (id) => {
          const knowledge_name = nameOf.get(id) ?? null;
          const startedAt = Date.now();
          try {
            const r = await this.knowledgeService.retrieveContext(
              id,
              query,
              documents.length > 0 ? { documents } : {},
            );
            for (const p of r.passages) {
              if (p.sourceId === null) {
                this.logger.warn(
                  `query_knowledge: passage from ${p.filePath} in knowledge=${id} resolves to no source; shown unattributed, not citable`,
                );
              }
            }
            const raw: IContextBlock = {
              knowledge_id: id,
              knowledge_name,
              complete: r.complete,
              ...(r.reason ? { reason: r.reason } : {}),
              ...(r.documents ? { documents: r.documents } : {}),
              passages: r.passages.map((p) => ({
                source: p.sourceName ?? p.filePath,
                source_id: p.sourceId,
                text: p.text,
              })),
              ...(r.facts.length > 0 ? { facts: r.facts } : {}),
              truncated: false,
              // Filled by the fitting from the passages that are kept: the
              // shape every source-bearing tool result carries (CLEAN-138),
              // which the runtime collects so the model can cite them and the
              // chat can list them.
              sources: [],
            };
            const fitted = fitContextToBudget(raw, query, budgetPerBase);
            this.logger.log(
              `query_knowledge knowledge=${id} via=${r.via ?? 'none'} chunks=${r.passages.length} kept=${fitted.kept} omitted=${fitted.omitted} cut=${fitted.cut} chars=${JSON.stringify(fitted.block).length} ms=${Date.now() - startedAt}`,
            );
            return fitted.block;
          } catch (e) {
            const message = e instanceof Error ? e.message : 'query failed';
            // Logged here because this failure never reaches the outer catch:
            // it is folded into a normal result, and on 2026-09-18 that left
            // an hour of timeouts with no line of ours in the API log.
            this.logger.warn(
              `query_knowledge failed for agent=${callerAgentId} knowledge=${id}: ${message}`,
            );
            return {
              knowledge_id: id,
              knowledge_name,
              error:
                e instanceof LightragTimeoutError
                  ? `Knowledge base ${knowledge_name ?? id} is not answering right now (${message}). It is most likely restarting: say so to the user and try again in a few minutes instead of repeating the call straight away.`
                  : `Knowledge base ${knowledge_name ?? id} could not be reached: ${message}`,
            };
          }
        }),
      );
      // A filter that named no document in any base is a wrong name, not an
      // empty base: say so and point at the listing (CLEAN-203).
      if (
        documents.length > 0 &&
        results.every((r) => 'reason' in r && r.reason === 'document_not_found')
      ) {
        return err(
          `No document named ${documents.map((d) => `"${d}"`).join(', ')} in your knowledge bases. Call list_knowledge_documents to see the names, then pass one exactly as it is listed.`,
        );
      }
      return okCompact(queryIds.length === 1 ? results[0] : { results });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Knowledge query failed';
      this.logger.warn(
        `query_knowledge failed for agent=${callerAgentId}: ${message}`,
      );
      return err(message);
    }
  }

  private extractAgentId(
    httpRequest: Request & { user?: IAuthTokenPayload },
  ): string | null {
    const sub = httpRequest.user?.sub ?? '';
    if (!sub.startsWith('agent:')) return null;
    return sub.slice('agent:'.length);
  }

  private resolveAllowedIds(agentId: string): Promise<string[]> {
    return boundKnowledgeIds(agentId, this.agentGateway, this.templateGateway);
  }
}
