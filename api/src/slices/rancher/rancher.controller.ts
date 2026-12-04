import {
  ConflictException,
  Controller,
  Get,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AgentPermissionService } from '#/agent/agent/domain/agentPermission.service';
import type { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { JwtAuthGuard, Roles, RolesGuard } from '#/user/auth/guards';
import { heldRoles, rolesAdmit } from '#/user/auth/guards/roles.guard';
import { assistantSettingDrift } from '#/setting/domain';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { accessCallerOf } from '#/user/agentAccess/guards';
import { UserRoleTypes } from '#/user/user/domain';
import { RancherService } from './domain/rancher.service';
import { RancherSetupError } from './domain/rancher.types';
import {
  rancherStatusFor,
  type IRancherAdminView,
  type IRancherStatusView,
} from './domain/rancherStatusView';

@ApiTags('rancher')
@ApiBearerAuth()
@Controller('rancher')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RancherController {
  constructor(
    private rancherService: RancherService,
    private access: AgentAccessService,
    private permission: AgentPermissionService,
  ) {}

  @Get('status')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
  @ApiOperation({
    summary:
      'Stepper state for the Rancher setup wizard: do we have an LLM, storage, the special template, and an admin agent (`hasAdmin`)? `admin` is the Ranch admin agent as the caller may read it: null for a caller whose access lists do not reach it, without configuration for a caller who may not manage it (an Admin), whole for the Owner (CLEAN-231). Also (RANCH-31): `local`, whether the API runs from a checkout beside the bundled services; `rancherLlm`, the model the Rancher uses or would get (id, provider, model, label; null for a caller who may not manage an existing Rancher); `templateSeeded`, whether the template has its files.',
  })
  async status(
    @Req() req?: Request & { user?: IAuthTokenPayload },
  ): Promise<IRancherStatusView> {
    const status = await this.rancherService.getStatus();
    const agent = status.admin;
    // The agent is addressed by its flag here, not by an id, so neither
    // route marker sees it: the lists and the manage rule are asked by hand,
    // as GET /agents/admin/current does.
    let reaches = false;
    let manages = false;
    if (agent) {
      reaches = await this.access.reaches(accessCallerOf(req), agent.id);
      manages =
        reaches &&
        (await this.permission.canManage(
          AgentPermissionService.callerOfBearer(req?.user),
          agent,
        ));
    }
    const view = rancherStatusFor(status, { reaches, manages });
    // For the Owner only: the settings whose live value is not the one the
    // assistant is deployed from (CLEAN-271). Keys, never values.
    if (!rolesAdmit([UserRoleTypes.Owner], heldRoles(req?.user))) return view;
    return { ...view, settingsDrift: await assistantSettingDrift() };
  }

  // Owner only since CLEAN-271: this creates the template the Ranch
  // assistant is made from and seeds its instructions. What the assistant is
  // built from is the Owner's, before the assistant exists as much as after.
  @Post('template')
  @Roles(UserRoleTypes.Owner)
  @ApiOperation({
    summary:
      'Create the special Rancher template (idempotent). Returns the existing one if already created. Owner only: it is what the Ranch assistant is built from (CLEAN-271).',
  })
  ensureTemplate() {
    return this.rancherService.ensureTemplate();
  }

  // The last step of first-run setup, as one operation (RANCH-31). The
  // console used to make the template and then create the agent itself, with
  // a model it picked from a list; two presses made two agents. This looks
  // first and creates once.
  //
  // It has no agent tool, on purpose (docs/agent-tools.md): it creates the
  // agent that would have to call it, and once that agent exists the call
  // changes nothing.
  @Post('agent')
  @Roles(UserRoleTypes.Owner)
  @ApiOperation({
    operationId: 'ensureRancherAgent',
    summary:
      'Create the Ranch admin agent (the Rancher), once. Idempotent: an admin agent that exists is returned (200) and nothing is created or redeployed; otherwise the Rancher template is ensured and seeded, the earliest connected active chat model is picked, and the agent is created as the admin agent (201). Refused with 409 `setup_incomplete` (and `missing`: `model`, `storage`) when a model or storage is not set up, and with 503 `template_seed_failed` when the template files could not be written to storage; nothing is created on a refusal. Overlapping calls share one run. Owner only.',
  })
  async ensureAgent(
    @Req() req: Request & { user?: IAuthTokenPayload },
    @Res({ passthrough: true }) res: Response,
  ): Promise<IRancherAdminView> {
    // A person's own id, never an `agent:` subject, as on POST /agents.
    const sub = typeof req.user?.sub === 'string' ? req.user.sub : '';
    const creatorId = sub && !sub.startsWith('agent:') ? sub : null;
    try {
      const { agent, created } =
        await this.rancherService.ensureAgent(creatorId);
      res.status(created ? 201 : 200);
      // The Owner's view of it, as the status gives it: whole, without the
      // bare creator id.
      const { createdById: _createdById, ...view } = agent;
      return view;
    } catch (err) {
      if (!(err instanceof RancherSetupError)) throw err;
      const body = {
        code: err.code,
        message: err.message,
        ...(err.missing.length ? { missing: err.missing } : {}),
      };
      throw err.code === 'setup_incomplete'
        ? new ConflictException(body)
        : new ServiceUnavailableException(body);
    }
  }
}
