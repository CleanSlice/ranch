import { forwardRef, Module } from '@nestjs/common';
import { SettingModule } from '#/setting/setting.module';
import { UserModule } from '#/user/user/user.module';
import { AgentModule } from '#/agent/agent/agent.module';
import { LlmModule } from '#/llm/llm.module';
import { TemplateController } from './template.controller';
import { ITemplateGateway } from './domain/template.gateway';
import { TemplateGateway } from './data/template.gateway';
import { TemplateMapper } from './data/template.mapper';
import { TemplateAdminTool } from './templateAdmin.tool';
import { CallerToolPolicy } from '#/mcp/interfaces/caller-tool-policy.interface';
import { TemplateToolPolicyService } from './domain/templateToolPolicy.service';
import { TemplateVisibilityService } from './domain/templateVisibility.service';
import { TemplateAudienceService } from './domain/templateAudience.service';
import { TemplateStartCheck } from './domain/templateStartCheck.service';

@Module({
  // AgentModule imports this module; the tool's restart-by-template needs
  // AgentModule back, so the reference is deferred to break the cycle.
  // LlmModule is a leaf: the template's model is checked against it (RANCH-64).
  imports: [
    SettingModule,
    UserModule,
    LlmModule,
    forwardRef(() => AgentModule),
  ],
  controllers: [TemplateController],
  providers: [
    TemplateMapper,
    {
      provide: ITemplateGateway,
      useClass: TemplateGateway,
    },
    TemplateAdminTool,
    TemplateVisibilityService,
    TemplateAudienceService,
    // What a start says about stored templates (RANCH-79); the start report
    // it writes to comes from the global StartChecksModule.
    TemplateStartCheck,
    // The MCP catalogue and tools/call read the template's tool allowlist
    // through this token (CLEAN-209); McpModule is global and looks it up by
    // token, so nothing there imports this module.
    { provide: CallerToolPolicy, useClass: TemplateToolPolicyService },
  ],
  exports: [
    ITemplateGateway,
    CallerToolPolicy,
    TemplateVisibilityService,
    TemplateAudienceService,
  ],
})
export class TemplateModule {}
