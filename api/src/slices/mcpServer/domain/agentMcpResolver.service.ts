import { Injectable } from '@nestjs/common';
import { ITemplateGateway } from '#/agent/template/domain';
import { IMcpServerGateway } from './mcpServer.gateway';
import type { IMcpServerData } from './mcpServer.types';
import {
  CLEANSLICE_MCP_ID,
  RANCH_MCP_ID,
  RETIRED_MCP_IDS,
} from './mcpServer.seeder';

export interface IAgentMcpSubject {
  templateId: string;
}

/**
 * The single answer to "which MCP servers does this agent get".
 *
 * It used to be answered twice. `agent.controller.ts` injected Documents and
 * forgot CleanSlice; `argo-workflow.gateway.ts` — the path that actually
 * writes MCP_SERVERS_B64, the env var a pod boots with — injected CleanSlice
 * and forgot Documents. Production showed the split exactly: the pod came up
 * with CleanSlice alone while the endpoint answered Documents alone, so
 * `query_attachment` never reached a single agent, no matter what url its
 * row held (CLEAN-87).
 *
 * Two call sites, one function. A gap here is at least a gap in both at once,
 * which is a bug someone will see rather than one that hides.
 *
 * And one server of Ranch's own (RANCH-120). Ranch, Knowledge and Documents
 * were three rows with one address and one catalogue; the runtime opens a
 * connection per name and puts the name in front of every tool, so an agent
 * handed two of them was offered every tool twice. Every agent is handed
 * `Ranch` once. Which of its tools an agent is offered is the tool's and the
 * caller's to say, never the server's (`docs/adr/one-tool-server.md`).
 */
@Injectable()
export class AgentMcpResolver {
  constructor(
    private templateGateway: ITemplateGateway,
    private mcpServerGateway: IMcpServerGateway,
  ) {}

  async resolveForAgent(subject: IAgentMcpSubject): Promise<IMcpServerData[]> {
    const template = await this.templateGateway.findById(subject.templateId);

    const baseServers =
      template && template.mcpServerIds.length > 0
        ? await this.mcpServerGateway.findByIds(template.mcpServerIds)
        : [];
    // A retired row can still be attached until the first start of this
    // build removes it; it is the Ranch address under another name.
    const servers = baseServers.filter(
      (m) => m.enabled && !RETIRED_MCP_IDS.includes(m.id),
    );

    // Always-on built-ins. Every agent can be handed a chat attachment or a
    // knowledge base, and every agent may be asked about CleanSlice
    // architecture, so neither depends on the template. An operator opts out
    // by disabling the row.
    //
    // A missing template is not a reason to strip these: the endpoint path
    // used to return [] outright, leaving such an agent with no tools at all.
    await this.addBuiltIn(servers, RANCH_MCP_ID);
    await this.addBuiltIn(servers, CLEANSLICE_MCP_ID);

    return servers;
  }

  /** Append a built-in unless the template already brought it, or it is off. */
  private async addBuiltIn(
    servers: IMcpServerData[],
    id: string,
  ): Promise<void> {
    if (servers.some((m) => m.id === id)) return;
    const row = await this.mcpServerGateway.findById(id);
    if (row?.enabled) servers.push(row);
  }
}
