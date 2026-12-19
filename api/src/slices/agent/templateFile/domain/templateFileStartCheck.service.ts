import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { ITemplateGateway } from '#/agent/template/domain';
import { isStoredTemplateId } from '#/agent/template/domain/templateId';
import { isSecretStorePath } from '#/agent/file/domain/secretStorePaths';
import { ITemplateFileGateway } from './templateFile.gateway';

/**
 * How many files of one template the report names before it counts the
 * rest: a line per file is what a person acts on, and a template that holds
 * a whole browser profile there must not fill the report.
 */
export const SECRET_STORE_FILES_NAMED = 20;

/**
 * Template files already stored on a secret-store path, said at start
 * (RANCH-79).
 *
 * Since this change nothing is written to a template under the paths that
 * are an agent's secret stores, and the copy into an agent skips them. A
 * template stored before it may still hold such files. They are named to
 * the Owner, by template and path, and left where they are: deleting a
 * stored file at start is not this check's to decide, and the copy no
 * longer carries it anywhere.
 *
 * Paths are listed, no file is read. The pass is not awaited by the start:
 * it asks the storage once per template, and a start does not wait on
 * storage. What it finds arrives as late lines of the report. Storage that
 * cannot be listed is one warning and the end of the pass.
 */
@Injectable()
export class TemplateFileStartCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(TemplateFileStartCheck.name);
  private pass: Promise<void> | null = null;

  constructor(
    private readonly templates: ITemplateGateway,
    private readonly files: ITemplateFileGateway,
    private readonly report: StartReportService,
  ) {}

  onApplicationBootstrap(): void {
    void this.run();
  }

  /** The pass of this start: made once, and never rejects. */
  run(): Promise<void> {
    this.pass ??= this.reportSecretStoreFiles().catch((err: Error) => {
      this.logger.warn(
        `Template files could not be checked at start: ${err.message}`,
      );
    });
    return this.pass;
  }

  private async reportSecretStoreFiles(): Promise<void> {
    for (const template of await this.templates.findAll()) {
      // No key is built from such an id; the template slice reports the row.
      if (!isStoredTemplateId(template.id)) continue;
      let paths: string[];
      try {
        paths = (await this.files.list(template.id)).map((node) => node.path);
      } catch (err) {
        this.logger.warn(
          `Template files could not be listed at start, so none was checked for secret-store paths: ${(err as Error).message}`,
        );
        return;
      }
      const found = paths.filter((path) => isSecretStorePath(path));
      const label = `${template.name} (${template.id})`;
      for (const path of found.slice(0, SECRET_STORE_FILES_NAMED)) {
        this.report.add('template_file_on_secret_store', `${label}: ${path}`);
      }
      if (found.length > SECRET_STORE_FILES_NAMED) {
        this.report.add(
          'template_file_on_secret_store',
          `${label}: and ${found.length - SECRET_STORE_FILES_NAMED} more files`,
        );
      }
    }
  }
}
