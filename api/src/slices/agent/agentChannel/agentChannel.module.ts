import { Module, forwardRef } from '@nestjs/common';
import { FileModule } from '#/agent/file/file.module';
import { AgentModule } from '#/agent/agent/agent.module';
import { ShareLinkModule } from '#/agent/shareLink/shareLink.module';
import { BridleModule } from '#/bridle/bridle.module';
import { AuthModule } from '#/user/auth/auth.module';
import { AgentChannelController } from './agentChannel.controller';
import { AgentChannelTool } from './agentChannel.tool';
import { IAgentChannelGateway } from './domain/agentChannel.gateway';
import { AgentChannelGateway } from './data/agentChannel.gateway';
import { AgentChannelMapper } from './data/agentChannel.mapper';
import { AnswerRuleService } from './domain/answerRule.service';
import { ChannelCheckService } from './domain/channelCheck.service';
import { ChannelConnectService } from './domain/channelConnect.service';
import { ChannelStateService } from './domain/channelState.service';

// FileModule is forwardRef'd because the file slice already participates
// in the AgentModule ↔ FileModule cycle; importing it directly here is
// safe (we only consume IFileGateway, no back-edge), but forwardRef
// matches the rest of the file slice's consumers and survives any
// future restructuring.
//
// AgentModule (IAgentGateway, for the chat tool's existence check) must be a
// forwardRef: AgentModule → WorkflowModule → AgentChannelModule already
// exists, so a plain import here would close the cycle.
//
// The three services are what a save and a state read are made of
// (RANCH-126): the check asks Telegram, and the route and the tool both go
// through the other two. `StartReportService`, which the check names its
// stand-in variable to, comes from a global module.
//
// ShareLinkModule (ShareLinkService, for whether the agent has an active
// share link: the rule of who it answers decides what its visitors get) is a
// forwardRef for the same cycle: it imports AgentModule, which reaches this
// module through WorkflowModule.
//
// BridleModule (IBridleGateway, to tell a running agent that its channels
// were saved) is a forwardRef for that cycle too: it imports AgentModule.
@Module({
  imports: [
    forwardRef(() => FileModule),
    forwardRef(() => AgentModule),
    forwardRef(() => ShareLinkModule),
    forwardRef(() => BridleModule),
    AuthModule,
  ],
  controllers: [AgentChannelController],
  providers: [
    AgentChannelMapper,
    AgentChannelTool,
    AnswerRuleService,
    ChannelCheckService,
    ChannelConnectService,
    ChannelStateService,
    {
      provide: IAgentChannelGateway,
      useClass: AgentChannelGateway,
    },
  ],
  exports: [IAgentChannelGateway],
})
export class AgentChannelModule {}
