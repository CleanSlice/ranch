import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { ITemplateGateway } from './template.gateway';
import { isTemplateId } from './templateId';

/**
 * What a start says about the templates it finds (RANCH-79).
 *
 * A template id is one path segment since this change, and the rule is
 * asked wherever a storage key is built, so a row stored before it under an
 * id like `support/skills` can no longer list, write or copy its files. Such
 * a row is named in the start report and left as it is: renaming it would
 * move an agent's template from under it, and the Owner decides whether to
 * install it again under a plain id or to delete it.
 *
 * Nothing here stops a start: a table that cannot be read is a warning.
 */
@Injectable()
export class TemplateStartCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(TemplateStartCheck.name);

  constructor(
    private readonly templates: ITemplateGateway,
    private readonly report: StartReportService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.reportIdsOfSeveralSegments();
    } catch (err) {
      this.logger.warn(
        `The templates could not be checked at start: ${(err as Error).message}`,
      );
    }
  }

  private async reportIdsOfSeveralSegments(): Promise<void> {
    for (const template of await this.templates.findAll()) {
      if (isTemplateId(template.id)) continue;
      this.report.add(
        'template_id_not_one_segment',
        `${template.name} (${template.id})`,
      );
    }
  }
}
