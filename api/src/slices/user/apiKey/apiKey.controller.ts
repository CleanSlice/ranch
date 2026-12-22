import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { ApiKeyIssueError, IApiKeyGateway, ApiKeyService } from './domain';
import { ApiKeyDto, CreateApiKeyDto, CreatedApiKeyDto } from './dtos';
import { IAuthTokenPayload } from '../auth/domain/auth.types';
import { JwtAuthGuard, Roles, RolesGuard } from '../auth/guards';
import { UserRoleTypes } from '../user/domain';

@ApiTags('api-keys')
@ApiBearerAuth()
@Controller('api-keys')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
export class ApiKeyController {
  constructor(
    private gateway: IApiKeyGateway,
    private service: ApiKeyService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all API keys' })
  findAll(): Promise<ApiKeyDto[]> {
    return this.service.list();
  }

  /**
   * Who is issued a key is `ApiKeyService.issue`'s to say (RANCH-79): the
   * account behind the token as it is today, not the roles the token
   * carries. A refusal is a 403 with the rule's own sentence and code:
   * `KEY_ISSUER_LIMITED` for an account that does not reach every agent,
   * `KEY_SCOPE_OWNER_ONLY` for an administrator scope asked by an Admin.
   */
  @Post()
  @ApiOperation({
    summary:
      'Create a new API key. The plaintext key is returned exactly once — only its hash is persisted.',
  })
  async create(
    @Body() dto: CreateApiKeyDto,
    @Req() req: Request & { user: IAuthTokenPayload },
  ): Promise<CreatedApiKeyDto> {
    try {
      return await this.service.issue(
        { kind: 'person', userId: req.user.sub },
        {
          name: dto.name,
          scopes: dto.scopes,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        },
      );
    } catch (e) {
      if (!(e instanceof ApiKeyIssueError)) throw e;
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: e.code,
        message: e.message,
      });
    }
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke (delete) an API key.' })
  async remove(@Param('id') id: string): Promise<void> {
    const found = await this.gateway.findById(id);
    if (!found) throw new NotFoundException('API key not found');
    await this.service.revoke(id);
  }
}
