import { Global, Module } from '@nestjs/common';
import { StartReportController } from './startReport.controller';
import { StartReportService } from './startReport.service';
import { StartReportTool } from './startReport.tool';

/**
 * What a start checks and what it reports (RANCH-79). Global, so that any
 * slice can inject `StartReportService` and add its lines without importing
 * this module.
 */
@Global()
@Module({
  controllers: [StartReportController],
  providers: [
    StartReportService,
    // MCP tool: get_start_report, the Owner's (RANCH-79).
    StartReportTool,
  ],
  exports: [StartReportService],
})
export class StartChecksModule {}
