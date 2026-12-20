import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '#/user/auth/auth.module';
import { AgentModule } from '#/agent/agent/agent.module';
import { TemplateModule } from '#/agent/template/template.module';
import { SkillModule } from '#/skill/skill.module';
import { KnowledgeModule } from '#/reins/knowledge/knowledge.module';
import { BridleModule } from '#/bridle/bridle.module';
import { SettingModule } from '#/setting/setting.module';
import { UserModule } from '#/user/user/user.module';
import { IPeerGateway } from './domain/peer.gateway';
import { IDelegationGateway } from './domain/delegation.gateway';
import { AgentCardService } from './domain/agentCard.service';
import { A2aServerService } from './domain/a2a.server.service';
import { A2aTaskStore } from './domain/a2aTask.store';
import { PeerGateway } from './data/peer.gateway';
import { DelegationGateway } from './data/delegation.gateway';
import { PeerMapper } from './data/peer.mapper';
import { DelegationMapper } from './data/delegation.mapper';
import { A2aCardGuard, A2aPeerGuard } from './guards/a2a.guards';
import { A2aClient } from './domain/a2a.client';
import { PeerService } from './domain/peer.service';
import { PeerStartCheckService } from './domain/peerStartCheck.service';
import { PeerAccessService } from './domain/peerAccess';
import { HandoverService } from './domain/handover';
import { PEER_PARTY_RESOLVER } from '#/mcp/interfaces/peer-party.interface';
import { DelegationService } from './domain/delegation.service';
import { AskAgentTool } from './askAgent.tool';
import { PeerAdminTool } from './peerAdmin.tool';
import { PeerSelfTool } from './peerSelf.tool';
import { A2aController } from './a2a.controller';
import { PeerController } from './peer.controller';
import { PeerLinkController } from './peerLink.controller';

/**
 * Agents talking to agents (CLEAN-74): agent cards, peer connections, the A2A
 * server surface, the `ask_agent` tool and the delegation audit trail.
 *
 * AgentModule is a forwardRef for the same reason ShareLinkModule needs one:
 * AgentModule → BridleModule → … → this module → AgentModule. AuthModule stays
 * plain — it brings the guards for the owner-side controller and is in no cycle.
 */
@Module({
  imports: [
    AuthModule,
    forwardRef(() => AgentModule),
    TemplateModule,
    SkillModule,
    KnowledgeModule,
    forwardRef(() => BridleModule),
    SettingModule,
    // The account behind a colleague's question (`PeerAccessService`).
    forwardRef(() => UserModule),
  ],
  controllers: [A2aController, PeerController, PeerLinkController],
  providers: [
    PeerMapper,
    DelegationMapper,
    { provide: IPeerGateway, useClass: PeerGateway },
    { provide: IDelegationGateway, useClass: DelegationGateway },
    AgentCardService,
    A2aClient,
    // The one rule every listing, tool and hand-over asks (CLEAN-236).
    PeerAccessService,
    // Signs and reads the token a handed-over question carries, and tells
    // the MCP layer whose question a tool call is part of.
    HandoverService,
    { provide: PEER_PARTY_RESOLVER, useExisting: HandoverService },
    PeerService,
    // Names to the Owner, at start, the outside colleagues whose address
    // the outside-address rule would refuse (RANCH-79).
    PeerStartCheckService,
    DelegationService,
    // MCP tool: ask_agent. Discovered by the #mcp registry like every
    // @Tool provider, and listed only for agents that have peers.
    AskAgentTool,
    // MCP tools: the peer set itself, for operator agents only (CLEAN-103).
    PeerAdminTool,
    // MCP tools: any agent, its own colleagues only (CLEAN-105).
    PeerSelfTool,
    A2aTaskStore,
    A2aServerService,
    A2aCardGuard,
    A2aPeerGuard,
  ],
  exports: [
    AgentCardService,
    IPeerGateway,
    IDelegationGateway,
    PeerAccessService,
  ],
})
export class PeerModule {}
