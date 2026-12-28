import type { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import type { ITemplateGateway } from '#/agent/template/domain';
import type { IKnowledgeGateway } from './knowledge.gateway';

/**
 * The knowledge bases an agent may read: its own binding, or its template's
 * defaults when it has none of its own. One rule, used by `query_knowledge`
 * to decide what to search and by the chat's citation record to decide what
 * a cited source may link to (CLEAN-138) — a runtime naming a document from
 * a base its agent was never given must not make that document openable.
 */
export async function boundKnowledgeIds(
  agentId: string,
  agents: Pick<IAgentGateway, 'findById'>,
  templates: Pick<ITemplateGateway, 'findById'>,
): Promise<string[]> {
  const agent = await agents.findById(agentId);
  if (!agent) return [];
  if (agent.knowledgeIds.length > 0) return agent.knowledgeIds;
  const template = await templates.findById(agent.templateId);
  return template?.defaultKnowledgeIds ?? [];
}

/**
 * Whether an agent has a knowledge base to search: one it is bound to that
 * still exists. It is what the knowledge tools are listed by (RANCH-120).
 * They used to come with the Knowledge server, which an agent was handed
 * only when it had a base; every agent is handed the one Ranch server now,
 * so the tools answer the question themselves.
 */
export async function agentHasKnowledge(
  agentId: string,
  agents: Pick<IAgentGateway, 'findById'>,
  templates: Pick<ITemplateGateway, 'findById'>,
  knowledges: Pick<IKnowledgeGateway, 'findExistingByIds'>,
): Promise<boolean> {
  const ids = await boundKnowledgeIds(agentId, agents, templates);
  if (ids.length === 0) return false;
  return (await knowledges.findExistingByIds(ids)).length > 0;
}
