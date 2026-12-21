import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { JwtAuthGuard, Roles, RolesGuard } from '#/user/auth/guards';
import { UserRoleTypes } from '#/user/user/domain';
import { GrowthService } from './domain/growth.service';
import { growthCsv } from './domain/growthCsv';
import {
  GrowthActivityDto,
  GrowthActivityInputDto,
  GrowthActivityPatchDto,
  GrowthCollectDto,
  GrowthGoalDto,
  GrowthPageDto,
  GrowthQueryDto,
  GrowthTrackerRowDto,
  GrowthWeekPatchDto,
} from './dtos';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

const byOf = (req: AuthedRequest): string | null => req.user?.sub ?? null;

/**
 * The Growth page (RANCH-89; spec 051, contracts/api.md): the stars goal, its
 * weekly plan, what the three sources collected and what was done to grow.
 * For the Owner and Admins only; a User gets 403.
 */
@ApiTags('growth')
@ApiBearerAuth()
@Controller('growth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
@ApiUnauthorizedResponse({ description: 'No valid token.' })
@ApiForbiddenResponse({ description: 'The caller is a User.' })
export class GrowthController {
  constructor(private readonly growth: GrowthService) {}

  @ApiOperation({
    operationId: 'getGrowth',
    description:
      'The whole Growth page in one answer. `period` (week or goal, default goal) ' +
      'scopes `figures`, `funnel` and `siteSources`. `null` means not collected ' +
      'or not connected, never zero. `goal: null` until a goal is set.',
  })
  @ApiOkResponse({ type: GrowthPageDto })
  @Get()
  get(@Query() query: GrowthQueryDto): Promise<GrowthPageDto> {
    return this.growth.page(query.period ?? 'goal');
  }

  @ApiOperation({
    operationId: 'putGrowthGoal',
    description: 'Sets the stars goal; answers the page.',
  })
  @ApiOkResponse({ type: GrowthPageDto })
  @ApiBadRequestResponse({
    description: 'End not after start, target below 1, or an unknown zone.',
  })
  @Put('goal')
  async putGoal(
    @Body() body: GrowthGoalDto,
    @Req() req: AuthedRequest,
  ): Promise<GrowthPageDto> {
    await this.growth.putGoal(
      {
        startDate: body.startDate,
        endDate: body.endDate,
        target: body.target,
        timeZone: body.timeZone,
      },
      byOf(req),
    );
    return this.growth.page('goal');
  }

  @ApiOperation({
    operationId: 'patchGrowthWeek',
    description:
      "Sets a week's cumulative plan or its note; answers the week's tracker row.",
  })
  @ApiOkResponse({ type: GrowthTrackerRowDto })
  @ApiBadRequestResponse({
    description:
      'Not a Monday inside the goal, a bad plan or an over-long note.',
  })
  @Patch('weeks/:monday')
  patchWeek(
    @Param('monday') monday: string,
    @Body() body: GrowthWeekPatchDto,
    @Req() req: AuthedRequest,
  ): Promise<GrowthTrackerRowDto> {
    return this.growth.patchWeek(
      monday,
      { plan: body.plan, note: body.note },
      byOf(req),
    );
  }

  @ApiOperation({
    operationId: 'createGrowthActivity',
    description: 'Logs something done to grow.',
  })
  @ApiOkResponse({ type: GrowthActivityDto })
  @ApiBadRequestResponse({ description: 'A bad date, channel, link or note.' })
  @Post('activities')
  @HttpCode(200)
  addActivity(
    @Body() body: GrowthActivityInputDto,
    @Req() req: AuthedRequest,
  ): Promise<GrowthActivityDto> {
    return this.growth.addActivity(body, byOf(req));
  }

  @ApiOperation({
    operationId: 'updateGrowthActivity',
    description: 'Changes a logged activity.',
  })
  @ApiOkResponse({ type: GrowthActivityDto })
  @ApiBadRequestResponse({ description: 'A bad date, channel, link or note.' })
  @ApiNotFoundResponse({ description: 'No such activity.' })
  @Patch('activities/:id')
  updateActivity(
    @Param('id') id: string,
    @Body() body: GrowthActivityPatchDto,
  ): Promise<GrowthActivityDto> {
    return this.growth.updateActivity(id, body);
  }

  @ApiOperation({
    operationId: 'deleteGrowthActivity',
    description: 'Removes a logged activity.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such activity.' })
  @Delete('activities/:id')
  @HttpCode(204)
  removeActivity(@Param('id') id: string): Promise<void> {
    return this.growth.removeActivity(id);
  }

  @ApiOperation({
    operationId: 'collectGrowth',
    description:
      'Starts collecting every connected source and answers at once. Poll ' +
      '`GET /growth` while `collecting` is true.',
  })
  @ApiAcceptedResponse({ type: GrowthCollectDto })
  @ApiConflictResponse({ description: 'A collection is already running.' })
  @Post('collect')
  @HttpCode(202)
  collect(): GrowthCollectDto {
    if (!this.growth.collect())
      throw new ConflictException({ collecting: true });
    return { collecting: true };
  }

  @ApiOperation({
    operationId: 'exportGrowthCsv',
    description: 'The weekly tracker as CSV, one row per week of the goal.',
  })
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description: 'text/csv; charset=utf-8',
    schema: { type: 'string' },
  })
  @Get('export.csv')
  async exportCsv(@Res({ passthrough: true }) res: Response): Promise<string> {
    const { rows, name } = await this.growth.csv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    return growthCsv(rows);
  }
}
