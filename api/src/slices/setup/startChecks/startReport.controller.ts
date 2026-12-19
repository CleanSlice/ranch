import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '#/user/auth/guards';
import { UserRoleTypes } from '#/user/user/domain';
import { StartReportDto } from './dtos';
import { StartReportService } from './startReport.service';

@ApiTags('start-report')
@ApiBearerAuth()
@Controller('start-report')
export class StartReportController {
  constructor(private readonly report: StartReportService) {}

  // Owner only: the report says how the installation is configured (which
  // setting is weak, which stored thing no longer passes a rule), and what to
  // do about it is the Owner's decision.
  @Get()
  @Roles(UserRoleTypes.Owner)
  @ApiOperation({
    summary:
      'What the running API found at its start that the Owner should know and that did not stop it. Owner only. Each line is a kind and a name, never a value.',
  })
  @ApiOkResponse({ type: StartReportDto })
  read(): StartReportDto {
    return this.report.read();
  }
}
