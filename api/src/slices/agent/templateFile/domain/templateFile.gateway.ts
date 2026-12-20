import {
  ITemplateFileContent,
  ITemplateFileNode,
  ITemplateFileUpload,
} from './templateFile.types';

export abstract class ITemplateFileGateway {
  abstract list(templateId: string): Promise<ITemplateFileNode[]>;
  abstract read(
    templateId: string,
    path: string,
  ): Promise<ITemplateFileContent>;
  abstract save(
    templateId: string,
    path: string,
    content: string,
  ): Promise<void>;
  abstract uploadMany(
    templateId: string,
    files: ITemplateFileUpload[],
  ): Promise<void>;
  /**
   * Throws what `uploadMany` would refuse these files for, and touches
   * nothing. For a caller that wipes before it uploads: it asks first, so a
   * refused set leaves the template as it was (RANCH-79).
   */
  abstract checkUploads(files: ITemplateFileUpload[]): void;
  abstract wipe(templateId: string): Promise<void>;
}
