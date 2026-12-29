import { Module } from '@nestjs/common';
import { AgentModule } from './agent.module';
import { MeAgentController } from './me.controller';
import { MyAgentTool } from './myAgent.tool';
import { UserAgentService } from './domain/userAgent.service';
import { TemplateModule } from '#/agent/template/template.module';
import { TemplateAccessModule } from '#/user/templateAccess/templateAccess.module';
import { AgentQuotaModule } from '#/user/agentQuota/agentQuota.module';
import { LlmModule } from '#/llm/llm.module';
import { UserModule } from '#/user/user/user.module';

/**
 * A person's own agents (RANCH-64): `GET /me/agent-offer`, `POST /me/agents`.
 *
 * A module of its own, beside AgentModule rather than inside it: it reads
 * the offer (TemplateAccessModule) and the quota (AgentQuotaModule), and
 * both of those import AgentModule already. Inside AgentModule that would
 * be two more forwardRef cycles; out here it is a leaf nothing imports.
 */
@Module({
  imports: [
    AgentModule,
    TemplateModule,
    TemplateAccessModule,
    AgentQuotaModule,
    LlmModule,
    UserModule,
  ],
  controllers: [MeAgentController],
  providers: [UserAgentService, MyAgentTool],
})
export class UserAgentModule {}
