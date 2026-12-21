import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '#/user/auth/auth.module';
import { AgentModule } from '#/agent/agent/agent.module';
import { TemplateModule } from '#/agent/template/template.module';
import { SkillModule } from '#/skill/skill.module';
import { AgentLimitModule } from '#/agent/limit/agentLimit.module';
import { ChatModule } from '#/chat/chat.module';
// The port's own file, not the slice's index: the index pulls in the chat
// services, and through them this module again.
import { IChatGateway } from '#/chat/domain/chat.gateway';
import { IShareLinkGateway } from './domain/shareLink.gateway';
import {
  IShareConversations,
  IShareVisitorGateway,
} from './domain/shareVisitor.gateway';
import { ShareLinkService } from './domain/shareLink.service';
import { ShareLinkGateway } from './data/shareLink.gateway';
import { ShareVisitorGateway } from './data/shareVisitor.gateway';
import { ShareLinkMapper } from './data/shareLink.mapper';
import { ShareLinkController } from './shareLink.controller';
import { ShareController } from './share.controller';
import { ShareLinkTool } from './shareLink.tool';

// AgentModule must be a forwardRef here because BridleModule (which imports
// ShareLinkModule for chat-time token validation) is itself imported by
// AgentModule, creating
// AgentModule → BridleModule → ShareLinkModule → AgentModule. AuthModule
// stays plain — it brings JwtAuthGuard for the owner-side controller and
// takes part in no cycle.
//
// TemplateModule, SkillModule and AgentLimitModule are read by
// `resolveForVisitor` for the visitor's info panel (CLEAN-237): the template
// description and skills, and the configured limits.
//
// ChatModule answers one question for the visitor side (RANCH-79): whether
// a name is a conversation of the agent, which is how an id from before
// visitors had a proof is recognised. It is asked through the chat slice's
// own gateway, under this slice's name for the question
// (IShareConversations), and never of the table. A forwardRef for the same
// cycle as above: ChatModule → AgentModule → BridleModule → ShareLinkModule.
//
// ShareController is registered next to the owner controller even though it is
// unguarded: both sides of one feature, one module, so `/share/resolve` can
// never drift away from the service that mints the tokens it resolves.
@Module({
  imports: [
    AuthModule,
    forwardRef(() => AgentModule),
    TemplateModule,
    SkillModule,
    AgentLimitModule,
    forwardRef(() => ChatModule),
  ],
  controllers: [ShareLinkController, ShareController],
  providers: [
    ShareLinkMapper,
    ShareLinkService,
    ShareLinkTool,
    {
      provide: IShareLinkGateway,
      useClass: ShareLinkGateway,
    },
    {
      provide: IShareVisitorGateway,
      useClass: ShareVisitorGateway,
    },
    {
      provide: IShareConversations,
      useExisting: IChatGateway,
    },
  ],
  exports: [ShareLinkService],
})
export class ShareLinkModule {}
