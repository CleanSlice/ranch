import { existsSync } from 'fs';
import * as path from 'path';
import {
  Body,
  Controller,
  Get,
  Headers,
  Logger,
  NotFoundException,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import * as archiver from 'archiver';
import { Request, Response } from 'express';
import { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { JwtAuthGuard, Public } from '#/user/auth/guards';
import { hasAtLeastRole, UserRoleTypes } from '#/user/user/domain/user.types';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { IntegrationService } from './domain/integration.service';
import {
  ExtensionImportStateDto,
  ExtensionImportStateResponseDto,
  IssueIntegrationExtensionTokenDto,
  IssueIntegrationExtensionTokenResponseDto,
} from './dtos';
import { captureBackgroundError } from '#/setup/sentry';
import { sendDownload } from '#/setup/browserContent';

interface IIntegrationExtensionTokenPayload {
  /** Ranch user that minted the token (audit/replay). Owns the imported cookies. */
  sub: string;
  scope: 'integration:cookies';
  /** What the token is for (RANCH-8); absent on tokens from before. */
  typ?: 'ext-integration';
  iat: number;
  exp: number;
}

/**
 * Endpoints called by the Ranch Cookies Chrome extension when running in
 * integration-target mode. Sibling to `browser.extension.controller.ts`:
 * same token model, narrower scope (`integration:cookies`), no agentId
 * since per-user integrations don't bind to a specific agent.
 */
@ApiTags('integrations')
@Controller('integrations/extension')
export class IntegrationExtensionController {
  private readonly logger = new Logger(IntegrationExtensionController.name);

  constructor(
    private readonly service: IntegrationService,
    private readonly jwt: JwtService,
    private readonly access: AgentAccessService,
  ) {}

  @Post('token')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Mint a long-lived JWT that authorises the Chrome extension to push cookies into the caller’s integration store. Admin UI calls this on behalf of the logged-in user. Mirrors /browser/extension/token but with a narrower scope and no agentId.',
    operationId: 'issueIntegrationExtensionToken',
  })
  @ApiOkResponse({ type: IssueIntegrationExtensionTokenResponseDto })
  @UseGuards(JwtAuthGuard)
  // Admin, as every route without `@Roles`. Not opened to a User with the
  // rest of the extension (CLEAN-243): the runtime resolves an integration
  // profile across every account (`findAccountByProfile`), so a User's
  // `instagram:main` would be the one any agent signs in with.
  async issueToken(
    @Body() dto: IssueIntegrationExtensionTokenDto,
    @Req() req: Request & { user: IAuthTokenPayload },
  ): Promise<IssueIntegrationExtensionTokenResponseDto> {
    const ttlDays = Math.max(1, Math.min(365, dto.ttlDays ?? 30));
    const token = this.jwt.sign(
      {
        sub: req.user.sub,
        scope: 'integration:cookies',
        typ: 'ext-integration',
      } satisfies Omit<IIntegrationExtensionTokenPayload, 'iat' | 'exp'>,
      { expiresIn: `${ttlDays} days` },
    );
    const decoded = this.jwt.decode<IIntegrationExtensionTokenPayload>(token);
    return { token, exp: decoded?.exp ?? 0 };
  }

  @Public()
  @Post('import-state')
  @ApiOperation({
    summary:
      'Receive cookies harvested from the user’s own Chrome and stash them in the per-user browser-state store, creating the IntegrationAccount on the fly if it doesn’t exist. Authentication: Bearer <ext-token> minted via /integrations/extension/token.',
    operationId: 'importIntegrationExtensionState',
  })
  @ApiOkResponse({ type: ExtensionImportStateResponseDto })
  async importState(
    @Body() dto: ExtensionImportStateDto,
    @Headers('authorization') auth?: string,
  ): Promise<ExtensionImportStateResponseDto> {
    const token = this.parseBearer(auth);
    const payload = this.verifyExtensionToken(token);
    // The token lives up to a year; what it was minted with was true on that
    // day only. Asked again on every use, as the browser import does: an
    // account that is gone, disabled, or no longer may mint the token
    // imports nothing (CLEAN-243).
    const owner = await this.access.liveAccount(payload.sub);
    if (!owner || !hasAtLeastRole(owner.role, UserRoleTypes.Admin)) {
      this.logger.warn(
        `Integration extension token refused: sub=${payload.sub} may no longer import`,
      );
      throw new UnauthorizedException('Invalid extension token');
    }

    const account = await this.service.connectAndImport(
      payload.sub,
      dto.service,
      dto.accountKey,
      dto.cookies,
      dto.origins as never,
      dto.userAgent,
    );

    return {
      ok: true,
      accountId: account.id,
      service: account.service,
      accountKey: account.accountKey,
      cookies: dto.cookies.length,
    };
  }

  @Public()
  @Get('download')
  @ApiOperation({
    summary:
      'Download the Ranch Cookies Chrome extension as a zip — load it unpacked in chrome://extensions/. Path source: EXTENSION_DIR env var, falls back to ranch-repo-root/extension/.',
    operationId: 'downloadIntegrationExtension',
  })
  async download(@Res() res: Response): Promise<void> {
    const dir =
      process.env.EXTENSION_DIR ??
      path.resolve(process.cwd(), '..', 'extension');

    if (!existsSync(path.join(dir, 'manifest.json'))) {
      throw new NotFoundException(
        `Extension files not found at ${dir}. Set EXTENSION_DIR to the folder that contains manifest.json (typically ranch/extension/).`,
      );
    }

    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', (err) => {
      this.logger.error(`archive failed: ${err.message}`);
      captureBackgroundError(err, 'integration.extension-archive');
      // Already wrote headers — best we can do is end the response.
      if (!res.headersSent) res.status(500);
      res.end();
    });
    await sendDownload(res, {
      contentType: 'application/zip',
      filename: 'ranch-cookies-extension.zip',
      body: async (out) => {
        archive.pipe(out);
        // The `false` collapses the source dir into the zip root so users
        // can load the unzipped folder directly without an extra nested
        // directory step.
        archive.directory(dir, false);
        await archive.finalize();
      },
    });
  }

  private parseBearer(header: string | undefined): string {
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Bearer token required');
    }
    return header.slice('Bearer '.length).trim();
  }

  private verifyExtensionToken(
    token: string,
  ): IIntegrationExtensionTokenPayload {
    let payload: IIntegrationExtensionTokenPayload;
    try {
      payload = this.jwt.verify<IIntegrationExtensionTokenPayload>(token);
    } catch (err) {
      this.logger.warn(`Extension token rejected: ${(err as Error).message}`);
      throw new UnauthorizedException('Invalid extension token');
    }
    // Its own `typ`, or none on a token from before RANCH-8.
    if (
      payload.scope !== 'integration:cookies' ||
      (payload.typ !== undefined && payload.typ !== 'ext-integration')
    ) {
      throw new UnauthorizedException(
        'Token scope mismatch — expected integration:cookies',
      );
    }
    if (!payload.sub) {
      throw new UnauthorizedException('Token missing required sub claim');
    }
    return payload;
  }
}
