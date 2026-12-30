import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { RawResponse } from '#/setup/error/rawResponse.decorator';
import { Public, Roles } from '#/user/auth/guards';
import type { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { UserRoleTypes } from '#/user/user/domain';
import { accessCallerOf } from '#/user/agentAccess/guards';
import { ClientSignInService } from './clientSignIn.service';
import {
  RESOURCE_METADATA_PATH,
  SERVER_METADATA_PATH,
  SIGN_IN_RESOURCE_PATH,
  SIGN_IN_TOKEN_PATH,
  SignInTokenError,
  type ISignInInspection,
} from './clientSignIn.types';
import {
  SignInDecisionDto,
  SignInInspectionDto,
  SignInOutcomeDto,
  SignInRequestDto,
} from './clientSignIn.dto';

const path = (value: string) => value.slice(1);

/** Read by any client from any site: these say nothing that is not public. */
function open(res: Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
}

const toDto = (inspection: ISignInInspection): SignInInspectionDto => ({
  ...inspection,
  terms: [...inspection.terms],
});

/**
 * Browser sign-in for an MCP client (RANCH-123). Three kinds of route:
 * the two documents a client reads to find out where to sign in, the two
 * calls of the consent page, and the exchange of a code for a connection.
 */
@ApiTags('mcp-connections')
@Controller()
export class ClientSignInController {
  constructor(private readonly signIn: ClientSignInService) {}

  // ── What a client reads first ────────────────────────────────

  @Get([
    path(RESOURCE_METADATA_PATH),
    path(`${RESOURCE_METADATA_PATH}${SIGN_IN_RESOURCE_PATH}`),
    path(`${RESOURCE_METADATA_PATH}/mcp/sse`),
  ])
  @Public()
  @RawResponse()
  @ApiExcludeEndpoint()
  async resourceMetadata(@Res({ passthrough: true }) res: Response) {
    open(res);
    const document = await this.signIn.resourceMetadata();
    if (!document) throw new NotFoundException();
    return document;
  }

  @Get(path(SERVER_METADATA_PATH))
  @Public()
  @RawResponse()
  @ApiExcludeEndpoint()
  async serverMetadata(@Res({ passthrough: true }) res: Response) {
    open(res);
    const document = await this.signIn.serverMetadata();
    if (!document) throw new NotFoundException();
    return document;
  }

  // ── The consent page ─────────────────────────────────────────

  @Post('oauth/authorize/inspect')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    operationId: 'inspectClientSignIn',
    summary:
      'What the consent page shows for a client’s sign-in request (RANCH-123): who asks, where the person would be sent back, and whether the request can be answered at all. Open, because the page shows the client before the person signs in; it reads the client’s own description and writes nothing.',
  })
  @ApiOkResponse({ type: SignInInspectionDto })
  async inspect(@Body() dto: SignInRequestDto): Promise<SignInInspectionDto> {
    return toDto(await this.signIn.inspect(dto));
  }

  @Post('oauth/authorize/decide')
  @Roles(UserRoleTypes.User)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    operationId: 'decideClientSignIn',
    summary:
      'The signed-in person’s answer to a client’s sign-in request (RANCH-123). `redirect` carries the address to send the person to: the client, with a code when they allowed it and with the refusal when they did not. `limit` when the account holds as many connections as it may. `refused` when the request cannot be answered, with what the page shows instead.',
  })
  @ApiOkResponse({ type: SignInOutcomeDto })
  async decide(
    @Body() dto: SignInDecisionDto,
    @Req() req: Request & { user?: IAuthTokenPayload },
  ): Promise<SignInOutcomeDto> {
    // A person in their own console session and nobody else: an agent's
    // token must not hand a client the account it is answering.
    const caller = accessCallerOf(req);
    if (
      caller.kind !== 'person' ||
      (req.user?.sub ?? '').startsWith('agent:')
    ) {
      throw new ForbiddenException(
        'Only a signed-in person answers a client’s sign-in request.',
      );
    }
    const sid = typeof req.user?.sid === 'string' ? req.user.sid : undefined;
    const outcome = await this.signIn.decide(
      { userId: caller.userId, sessionId: sid },
      dto.request,
      { allow: dto.allow, days: dto.days },
    );
    if ('limit' in outcome) return { status: 'limit' };
    if ('inspection' in outcome) {
      return { status: 'refused', inspection: toDto(outcome.inspection) };
    }
    return {
      status: 'redirect',
      redirectTo: outcome.redirectTo,
      until: outcome.until,
    };
  }

  // ── The client's side ────────────────────────────────────────

  /**
   * The one route that reads a form body (`refuseFormBodies` lets this path
   * through, and `main.ts` parses a form for it alone): the exchange is
   * form-encoded by its standard and every client sends it so. A page on
   * another site gains nothing by posting here: the answer depends on a
   * code and on the secret half of a pair only the client holds, and the
   * route reads no cookie and no session.
   */
  @Post(path(SIGN_IN_TOKEN_PATH))
  @Public()
  @RawResponse()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async token(
    @Body() body: Record<string, unknown> | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    open(res);
    res.setHeader('Cache-Control', 'no-store');
    try {
      return await this.signIn.exchange(body ?? {});
    } catch (e) {
      if (!(e instanceof SignInTokenError)) throw e;
      res.status(400);
      return { error: e.error, error_description: e.message };
    }
  }
}
