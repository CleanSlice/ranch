import { forwardRef, Module } from '@nestjs/common';
import { TemplateModule } from '#/agent/template/template.module';
import { AgentModule } from '#/agent/agent/agent.module';
import { UserModule } from '#/user/user/user.module';
import { TemplateAccessModule } from '#/user/templateAccess/templateAccess.module';
import { AgentQuotaController } from './agentQuota.controller';
import { AgentQuotaService } from './domain';
import { AgentQuotaTool } from './agentQuota.tool';

@Module({
  imports: [
    TemplateModule,
    UserModule,
    TemplateAccessModule,
    forwardRef(() => AgentModule),
  ],
  controllers: [AgentQuotaController],
  providers: [AgentQuotaService, AgentQuotaTool],
  exports: [AgentQuotaService],
})
export class AgentQuotaModule {}
