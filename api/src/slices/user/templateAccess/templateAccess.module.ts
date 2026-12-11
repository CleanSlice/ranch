import { forwardRef, Module } from '@nestjs/common';
import { TemplateModule } from '#/agent/template/template.module';
import { AgentModule } from '#/agent/agent/agent.module';
import { UserModule } from '#/user/user/user.module';
import { TemplateAccessController } from './templateAccess.controller';
import { ITemplateAccessGateway, TemplateAccessService } from './domain';
import { TemplateAccessGateway } from './data/templateAccess.gateway';
import { TemplateAccessTool } from './templateAccess.tool';

@Module({
  imports: [TemplateModule, UserModule, forwardRef(() => AgentModule)],
  controllers: [TemplateAccessController],
  providers: [
    TemplateAccessService,
    TemplateAccessTool,
    { provide: ITemplateAccessGateway, useClass: TemplateAccessGateway },
  ],
  exports: [TemplateAccessService],
})
export class TemplateAccessModule {}
