import { Global, Module } from '@nestjs/common';
import { AuthModule } from '#/user/auth/auth.module';
import { AgentServiceCheck } from './guards/agentService.check';
import { AgentServiceGuard } from './guards/agentService.guard';

/**
 * Who a runtime is, on every surface the hub key opens (RANCH-79, A8).
 *
 * Global, because the routes a runtime calls live in five slices (usage,
 * browser, integration, tool-server sign-in, and the hub's own socket) and
 * each of them asks the same check: a controller names `AgentServiceGuard`
 * in `@UseGuards` and its module imports nothing for it.
 *
 * It registers no token module of its own. The agent's own token and the
 * acting token are signed by the auth module, whose token service and
 * `ActingPartyService` check them here; the database, the start report and
 * the configuration come from their own global modules.
 */
@Global()
@Module({
  imports: [AuthModule],
  providers: [AgentServiceCheck, AgentServiceGuard],
  exports: [AgentServiceCheck, AgentServiceGuard],
})
export class AgentServiceModule {}
