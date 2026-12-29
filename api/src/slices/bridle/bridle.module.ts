import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { BridleController } from './bridle.controller';
import { BridleAttachmentTool } from './attachment.tool';
import { BridleClientWsHandler, BridleAgentWsHandler } from './handlers';
import {
  IBridleGateway,
  IBridleAttachmentGateway,
  BridleAttachmentService,
} from './domain';
import { BridleSyncService } from './domain/bridleSync.service';
import { BridleGateway, BridleAttachmentGateway } from './data';
import { BridleApiKeyGuard } from './guards/bridleApiKey.guard';
import { BridleChatAuthGuard } from './guards/bridleChatAuth.guard';
import { FileModule } from '#/agent/file/file.module';
import { AgentModule } from '#/agent/agent/agent.module';
import { ChatModule } from '#/chat/chat.module';
import { S3Module } from '#/aws/s3';
import { SettingModule } from '#/setting/setting.module';
import { ShareLinkModule } from '#/agent/shareLink/shareLink.module';
import { AgentLimitModule } from '#/agent/limit/agentLimit.module';
import { KnowledgeModule } from '#/reins/knowledge/knowledge.module';
import { SourceModule } from '#/reins/source/source.module';
import { ranchJwtOptions } from '#/user/auth/ranchJwtOptions';
import { SourceAccessService } from './domain/sourceAccess.service';
import { ConsoleReachService } from './domain/consoleReach.service';
import { ActivityService } from './activity/activity.service';
import { ActivityTool } from './activity/activity.tool';
import { ActivityWsHandler } from './activity/activityWs.handler';
import { ActivityController } from './activity/activity.controller';

/**
 * Bridle Module — authenticated hub between browsers and agents.
 *
 * Agents connect via /ws/agent (auth: apiKey + agentId).
 * Browsers connect via /ws/client (auth: JWT token + agentId).
 * Multiple agents can connect simultaneously — each scoped by agentId.
 *
 * Usage:
 *
 * ```ts
 * import { BridleModule } from 'bridle/nestjs'
 *
 * @Module({
 *   imports: [BridleModule],
 * })
 * export class AppModule {}
 * ```
 *
 * Requires:
 *   - ConfigModule (for BRIDLE_API_KEY)
 *   - JwtModule (for browser JWT verification)
 *
 * WebSocket endpoints:
 *   /ws/agent  — agent connection (apiKey + agentId)
 *   /ws/client   — browser client connection (JWT + agentId)
 *
 * HTTP endpoints:
 *   POST /api/agent/:agentId/message       — fire & forget
 *   POST /api/agent/:agentId/message/sync  — synchronous (120s timeout)
 *   GET  /api/agent/health               — overall hub status
 *   GET  /api/agent/:agentId/health        — per-agent status
 *   POST /api/agent/:agentId/attachment    — upload an attachment (JWT or share headers)
 *   GET  /api/agent/:agentId/attachment/:id — download it back (JWT or share headers)
 */
@Module({
  imports: [
    ConfigModule,
    // Attachment storage: S3Repository for the bytes, settings for the bucket.
    S3Module,
    SettingModule,
    // Share-link validation for chat identity and the attachment guard. Plain
    // import: ShareLinkModule reaches AgentModule, which already forwardRef's
    // BridleModule, so the cycle closes on that lazy link (research.md R5).
    ShareLinkModule,
    // Request limits (CLEAN-224): the hub asks the limiter before it forwards
    // a request. Plain import for the same reason as ShareLinkModule above.
    AgentLimitModule,
    forwardRef(() => FileModule),
    forwardRef(() => AgentModule),
    forwardRef(() => ChatModule),
    // Cited sources (CLEAN-138): the document route reads the knowledge
    // base's policy and streams the source; ratings land on the source.
    forwardRef(() => KnowledgeModule),
    forwardRef(() => SourceModule),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) =>
        ranchJwtOptions(config, { expiresIn: '24h' }),
      inject: [ConfigService],
    }),
  ],
  providers: [
    { provide: IBridleGateway, useClass: BridleGateway },
    { provide: IBridleAttachmentGateway, useClass: BridleAttachmentGateway },
    BridleAttachmentService,
    // Extracted from the sync HTTP route so the A2A server (CLEAN-74) can
    // wait for an agent reply without being a controller.
    BridleSyncService,
    // Reader-facing gate for cited sources (CLEAN-138).
    SourceAccessService,
    // The access lists on the chat surface (CLEAN-231).
    ConsoleReachService,
    // What each agent is doing for one person (CLEAN-285): a snapshot and a
    // personal feed, composed from the hub and the conversation index.
    ActivityService,
    ActivityTool,
    ActivityWsHandler,
    // MCP tool: query_attachment. Discovered by the #mcp registry like every
    // @Tool provider; served on the same endpoint as the Ranch/Knowledge
    // built-ins and auto-attached through the Documents entry (seeder).
    BridleAttachmentTool,
    BridleClientWsHandler,
    BridleAgentWsHandler,
    BridleApiKeyGuard,
    BridleChatAuthGuard,
  ],
  controllers: [BridleController, ActivityController],
  exports: [
    IBridleGateway,
    IBridleAttachmentGateway,
    BridleApiKeyGuard,
    BridleSyncService,
  ],
})
export class BridleModule {}
