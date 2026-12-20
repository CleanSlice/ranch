import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ISourceData,
  SourceIndexStatusTypes,
  SourceIndexStateTypes,
  SourceTextStateTypes,
  SourceTypes,
} from '../domain/source.types';

export const SOURCE_INDEX_STATUSES: readonly SourceIndexStatusTypes[] = [
  'indexed',
  'pending',
  'retrying',
  'failed',
];

export class SourceDto implements Omit<ISourceData, 'textUrl'> {
  @ApiProperty() id: string;
  @ApiProperty() knowledgeId: string;
  @ApiProperty({ enum: ['file', 'url', 'text'] }) type: SourceTypes;
  @ApiProperty() name: string;
  @ApiProperty({ type: String, nullable: true }) url: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Who named the url: the address of the sitemap that listed it, ' +
      '"unknown" for a sitemap row older than this field, null for a url a ' +
      'person typed. A url a sitemap named is fetched without the ' +
      "Owner's internal host list, unless that sitemap is on a listed " +
      'host and the page is on that same host.',
  })
  announcedBy?: string | null;
  @ApiProperty({ type: String, nullable: true }) mimeType: string | null;
  @ApiProperty({ type: String, nullable: true }) content: string | null;
  @ApiProperty({ type: Number, nullable: true }) sizeBytes: number | null;
  @ApiProperty({
    description: 'How many assistant answers cited this source (CLEAN-138).',
  })
  cited: number;
  @ApiProperty({
    description:
      'Current likes on those citations; a withdrawn rating is not counted.',
  })
  likes: number;
  @ApiProperty({ description: 'Current dislikes on those citations.' })
  dislikes: number;
  @ApiProperty({
    description: 'True when indexStatus is "indexed". Kept for older callers.',
  })
  indexed: boolean;
  @ApiProperty({ enum: SOURCE_INDEX_STATUSES })
  indexStatus: SourceIndexStatusTypes;
  @ApiProperty({ enum: ['queued', 'processing', 'indexed', 'failed'] })
  indexState: SourceIndexStateTypes;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Error from the last index run, null once the source indexes.',
  })
  indexError: string | null;
  @ApiProperty({ type: String, nullable: true }) indexedAt: Date | null;
  @ApiProperty({
    description:
      'Failed attempts since the source last indexed or was retried by hand; the reconciler stops retrying after three.',
  })
  indexAttempts: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'When the reconciler will retry a failed source on its own; null once it will not (permanent failure, or the retries are spent).',
  })
  indexRetryAt: Date | null;
  @ApiProperty({
    enum: ['none', 'pending', 'ready', 'failed'],
    description:
      'Text extraction for a PDF without a text layer: none (not a PDF, or it has its own text), pending (probing or OCR running), ready (recognised text is what gets indexed), failed (see textError).',
  })
  textState: SourceTextStateTypes;
  @ApiProperty({ type: String, nullable: true }) textError: string | null;
  @ApiProperty() createdAt: Date;
  @ApiProperty() updatedAt: Date;
}
