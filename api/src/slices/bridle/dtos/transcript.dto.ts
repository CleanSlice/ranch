import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SourceEntryDto } from '#/chat/dtos/sourceEntry.dto';
import { FileChangeProposalDto } from '#/agent/file/dtos/fileChangeProposal.dto';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class TranscriptAttachmentDto {
  @ApiProperty({ example: '0b53c9a4-7f4e-4bb1-a6b1-6a1f2f9c8f21' })
  id: string;

  @ApiProperty({ example: 'screenshot.png' })
  name: string;

  @ApiProperty({ example: 'image/png' })
  mimeType: string;

  @ApiProperty({ example: 48213 })
  size: number;

  @ApiProperty({ enum: ['image', 'text', 'binary'], example: 'image' })
  kind: 'image' | 'text' | 'binary';
}

export class TranscriptMessageDto {
  @ApiProperty({ example: 'c94dbcf2-64f1-4e84-9723-c94e2d815f61' })
  id: string;

  @ApiProperty({ enum: ['user', 'assistant'], example: 'assistant' })
  role: 'user' | 'assistant';

  @ApiProperty({
    example: 'Hello, how can I help?',
    description:
      'For user messages: what the person typed. Attachment contents the API ' +
      'inlined for the model are not included — see `agentText`.',
  })
  text: string;

  @ApiProperty({
    example: 1777562539964,
    description: 'Unix epoch milliseconds.',
  })
  ts: number;

  @ApiPropertyOptional({
    type: [TranscriptAttachmentDto],
    description:
      'Stored-attachment references for files sent with this message. ' +
      'Fetch the bytes via GET /api/agent/{agentId}/attachment/{id}.',
  })
  attachments?: TranscriptAttachmentDto[];

  @ApiPropertyOptional({
    description:
      'User messages with attachments only: the full text the model received ' +
      '(typed text plus the inlined attachment blocks). For inspection; not ' +
      'meant to be rendered as the bubble.',
  })
  agentText?: string;

  @ApiPropertyOptional({
    example: true,
    description:
      'Assistant bubbles only: the model went on to call tools in the same ' +
      'response, so this is narration between steps, not the answer. Render ' +
      'it inside the thinking timeline, not as a reply.',
  })
  interim?: boolean;

  @ApiPropertyOptional({
    example: true,
    description:
      'User messages only (RANCH-105): the prompt of a scheduled job, which ' +
      'the agent sent itself. Show it as scheduled, not as the person.',
  })
  scheduled?: boolean;

  @ApiPropertyOptional({
    type: [SourceEntryDto],
    description:
      'Assistant messages that cited sources (CLEAN-138): the list under the bubble, in citation order. Absent when the answer drew on nothing.',
  })
  sources?: SourceEntryDto[];
}

export class TranscriptQueryDto {
  @ApiPropertyOptional({
    example: 'admin',
    description: 'Session channel — defaults to "admin" for the admin app.',
  })
  @IsOptional()
  @IsString()
  channel?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 200,
    default: 50,
    description:
      'Max messages to return in this page (newest first by file order).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({
    description:
      'Opaque cursor returned by the previous page. Omit for the latest page.',
  })
  @IsOptional()
  @IsString()
  cursor?: string;
}

export class ArchiveTranscriptResponseDto {
  @ApiPropertyOptional({
    example:
      'data/sessions/bridle:admin.2026-10-02T09-14-03-512Z.archived.jsonl',
    description:
      'Where the closed conversation was set aside. Absent when there was ' +
      'nothing to close — the conversation is reset either way.',
  })
  archivedPath?: string;
}

export class TranscriptResponseDto {
  @ApiProperty({ type: [TranscriptMessageDto] })
  messages: TranscriptMessageDto[];

  @ApiProperty({
    example: 'admin',
    description: 'Channel the transcript was loaded from.',
  })
  channel: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Pass back as `cursor` to fetch the previous page. `null` when no older messages.',
  })
  nextCursor!: string | null;

  @ApiProperty({ example: false })
  hasMore!: boolean;

  @ApiProperty({
    type: [FileChangeProposalDto],
    description:
      'File change proposals raised in this chat inside the page’s window, plus every pending one (CLEAN-112). The client places them by `createdAt`.',
  })
  proposals!: FileChangeProposalDto[];
}
