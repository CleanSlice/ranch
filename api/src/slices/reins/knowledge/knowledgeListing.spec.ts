import type { Request } from 'express';
import { KnowledgeTool } from './knowledge.tool';
import { KnowledgeDocumentsTool } from './knowledgeDocuments.tool';

/**
 * Who is offered the knowledge tools (RANCH-120).
 *
 * They used to arrive with a server: Knowledge, handed to an agent only when
 * it had a knowledge base, and Documents, handed to every agent with the
 * same catalogue, so an agent with no base was offered a search over
 * nothing. Every agent has the one Ranch server now, and each tool answers
 * for itself.
 */
function build(opts: {
  agentBases?: string[];
  templateBases?: string[];
  existing?: string[];
}) {
  const agents = {
    findById: () =>
      Promise.resolve({
        id: 'agent-1',
        templateId: 't1',
        knowledgeIds: opts.agentBases ?? [],
      }),
  };
  const templates = {
    findById: () =>
      Promise.resolve({ defaultKnowledgeIds: opts.templateBases ?? [] }),
  };
  const knowledges = {
    findExistingByIds: (ids: string[]) =>
      Promise.resolve(
        ids
          .filter((id) => (opts.existing ?? ids).includes(id))
          .map((id) => ({ id })),
      ),
  };
  return {
    search: new KnowledgeTool(
      {} as never,
      agents as never,
      templates as never,
      knowledges as never,
    ),
    documents: new KnowledgeDocumentsTool(
      {} as never,
      agents as never,
      templates as never,
      knowledges as never,
    ),
  };
}

const agent = { user: { sub: 'agent:agent-1' } } as unknown as Request;
const person = { user: { sub: 'user-1' } } as unknown as Request;

describe('the knowledge tools, for an agent', () => {
  it('are offered when the agent has a knowledge base', async () => {
    const { search, documents } = build({ agentBases: ['kb1'] });

    expect(await search.isListedForRequest(agent)).toBe(true);
    expect(await documents.isListedForRequest(agent)).toBe(true);
  });

  it('are offered when only its template has one', async () => {
    const { search, documents } = build({ templateBases: ['kb-default'] });

    expect(await search.isListedForRequest(agent)).toBe(true);
    expect(await documents.isListedForRequest(agent)).toBe(true);
  });

  it('are not offered to an agent with no base', async () => {
    const { search, documents } = build({});

    expect(await search.isListedForRequest(agent)).toBe(false);
    expect(await documents.isListedForRequest(agent)).toBe(false);
  });

  it('are not offered when the base it names is gone', async () => {
    const { search, documents } = build({ agentBases: ['gone'], existing: [] });

    expect(await search.isListedForRequest(agent)).toBe(false);
    expect(await documents.isListedForRequest(agent)).toBe(false);
  });
});

describe('the knowledge tools, for a caller that is not an agent', () => {
  it('keep the search listed as before, and the documents list not', async () => {
    const { search, documents } = build({});

    expect(await search.isListedForRequest(person)).toBe(true);
    expect(await documents.isListedForRequest(person)).toBe(false);
  });
});
