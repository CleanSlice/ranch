import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { heldRoles, rolesAdmit } from '#/user/auth/guards/roles.guard';
import { UserRoleTypes } from '#/user/user/domain';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '#/user/auth/guards';
import {
  IInfraConfigGateway,
  ISettingGateway,
  ownerOnlySetting,
  readingSettingsAsShown,
  settingAsRead,
  writeSettingBy,
  type ISettingWriter,
} from './domain';
import { GithubTokenCheckDto, SettingDto, UpsertSettingDto } from './dtos';
import { GithubTokenCheckService } from './domain/githubTokenCheck.service';

/**
 * The settings a page may read before anyone is signed in. The consoles ask
 * for the `auth` group on the login and register pages and in the layout to
 * learn whether registration is open; once every route needed a token
 * (CLEAN-175) that read answered 401 and the app took it for a dead session,
 * logging the visitor out of nothing and bouncing to /login in a loop. The
 * public route below serves exactly these keys and nothing else from the
 * group, so the rest of the settings stay behind the guard.
 */
const PUBLIC_AUTH_SETTINGS = new Set(['registration_enabled']);

/** Who writes: the account behind the request, and whether it is the Owner. */
function writerOf(
  req?: Request & { user?: IAuthTokenPayload },
): ISettingWriter {
  const sub = typeof req?.user?.sub === 'string' ? req.user.sub : '';
  return {
    userId: sub && !sub.startsWith('agent:') ? sub : null,
    owner: rolesAdmit([UserRoleTypes.Owner], heldRoles(req?.user)),
  };
}

@ApiTags('settings')
@Controller('settings')
export class SettingController {
  constructor(
    private gateway: ISettingGateway,
    private infraConfig: IInfraConfigGateway,
    private githubCheck?: GithubTokenCheckService,
  ) {}

  // Every answer below goes through `settingAsRead`: a stored secret is
  // write-only, for everybody (CLEAN-275). And every read is live: a
  // person reading settings is not work for the Ranch assistant, whatever
  // token the request carries (`readingSettingsAsShown`).

  @Get()
  @ApiOperation({ summary: 'List all settings' })
  @ApiOkResponse({ type: [SettingDto] })
  async findAll() {
    const rows = await readingSettingsAsShown(() => this.gateway.findAll());
    return rows.map(settingAsRead);
  }

  // Declared before `:group` so the router prefers it for `auth`.
  @Public()
  @Get('auth')
  @ApiOperation({
    summary:
      'The auth settings a page may read before login (registration_enabled only). Public; the rest of the group, like every other group, needs a token.',
  })
  @ApiOkResponse({ type: [SettingDto] })
  async findPublicAuthGroup() {
    const rows = await readingSettingsAsShown(() =>
      this.gateway.findByGroup('auth'),
    );
    return rows
      .filter((row) => PUBLIC_AUTH_SETTINGS.has(row.name))
      .map(settingAsRead);
  }

  @Post('github/check')
  @ApiOperation({
    operationId: 'checkGithubToken',
    summary:
      'Ask GitHub whether the stored integrations.github_pat works: the account, its scopes, the rate limit. The token is never returned (CLEAN-275); the console checked it in the browser while it could read it.',
  })
  @ApiOkResponse({ type: GithubTokenCheckDto })
  checkGithubToken(): Promise<GithubTokenCheckDto> {
    if (!this.githubCheck) {
      return new GithubTokenCheckService(this.gateway).check();
    }
    return this.githubCheck.check();
  }

  @Get(':group')
  @ApiOperation({ summary: 'List settings in a group' })
  @ApiOkResponse({ type: [SettingDto] })
  async findByGroup(@Param('group') group: string) {
    const rows = await readingSettingsAsShown(() =>
      this.gateway.findByGroup(group),
    );
    return rows.map(settingAsRead);
  }

  @Get(':group/:name')
  @ApiOperation({ summary: 'Get a single setting by group/name' })
  @ApiOkResponse({ type: SettingDto })
  async findByKey(@Param('group') group: string, @Param('name') name: string) {
    const setting = await readingSettingsAsShown(() =>
      this.gateway.findByKey(group, name),
    );
    if (!setting) throw new NotFoundException('Setting not found');
    return settingAsRead(setting);
  }

  @Put(':group/:name')
  @ApiOperation({
    summary:
      'Create or replace a setting. A secret is written and never read back: the answer says set, not the value (CLEAN-275). To keep a stored secret, do not send it; to clear it, DELETE the setting.',
  })
  @ApiOkResponse({ type: SettingDto })
  async upsert(
    @Param('group') group: string,
    @Param('name') name: string,
    @Body() dto: UpsertSettingDto,
    @Req() req?: Request & { user?: IAuthTokenPayload },
  ) {
    this.assertMayWrite(group, name, req);
    // Through `writeBy`: when it is not the Owner who writes, the Ranch
    // assistant keeps the value this setting had (CLEAN-271).
    const result = await writeSettingBy(
      this.gateway,
      group,
      name,
      dto,
      writerOf(req),
    );
    if (group === 'infrastructure') this.infraConfig.invalidate();
    return result && settingAsRead(result);
  }

  @Delete(':group/:name')
  @ApiOperation({ summary: 'Delete a setting' })
  async remove(
    @Param('group') group: string,
    @Param('name') name: string,
    @Req() req?: Request & { user?: IAuthTokenPayload },
  ) {
    this.assertMayWrite(group, name, req);
    await writeSettingBy(this.gateway, group, name, null, writerOf(req));
    if (group === 'infrastructure') this.infraConfig.invalidate();
  }

  /**
   * The settings of `ownerOnlySettings.ts` are written by the Owner only:
   * what the Ranch assistant is built from (CLEAN-271), the switch that
   * opens self-registration, and the keys that name where stored secrets
   * are sent (RANCH-79). The answer carries the entry's own sentence and
   * code. Every other setting is as it was.
   */
  private assertMayWrite(
    group: string,
    name: string,
    req?: Request & { user?: IAuthTokenPayload },
  ): void {
    const ownerOnly = ownerOnlySetting(group, name);
    if (!ownerOnly) return;
    if (rolesAdmit([UserRoleTypes.Owner], heldRoles(req?.user))) return;
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      code: ownerOnly.code,
      message: ownerOnly.message,
    });
  }
}
