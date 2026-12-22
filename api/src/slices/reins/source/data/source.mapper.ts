import { Injectable } from '@nestjs/common';
import type { Source as PrismaSource, Prisma } from '@prisma/client';
import {
  ISourceData,
  ISourceUsage,
  ICreateSourceData,
  SourceIndexStatusTypes,
  SourceIndexStateTypes,
  SourceTypes,
  SourceTextStateTypes,
} from '../domain/source.types';

const SOURCE_TYPES: readonly SourceTypes[] = ['file', 'url', 'text'];

const INDEX_STATES: readonly SourceIndexStateTypes[] = [
  'queued',
  'processing',
  'indexed',
  'failed',
];

function isSourceType(value: string): value is SourceTypes {
  return (SOURCE_TYPES as readonly string[]).includes(value);
}

function parseSourceType(value: string): SourceTypes {
  return isSourceType(value) ? value : 'text';
}

/**
 * `indexedAt` is the only proof that LightRAG finished the document, and it
 * wins over any leftover error from an earlier run. `lightragDocId` is
 * deliberately NOT consulted: it is written as soon as ingest is accepted so a
 * later run can resume the wait instead of re-uploading, which means a row can
 * hold an id while the pipeline is still chewing. Treating that id as proof is
 * what showed a base as fully indexed while its graph was still being built.
 */
export function deriveIndexStatus(record: {
  indexedAt: Date | null;
  indexError: string | null;
  indexRetryAt: Date | null;
}): SourceIndexStatusTypes {
  if (record.indexedAt !== null) return 'indexed';
  if (record.indexError === null) return 'pending';
  // A scheduled retry is the reconciler's promise to try again; only a
  // failure nobody will touch reads as failed.
  return record.indexRetryAt !== null ? 'retrying' : 'failed';
}

const TEXT_STATES: readonly SourceTextStateTypes[] = [
  'none',
  'pending',
  'ready',
  'failed',
];

function parseTextState(value: string): SourceTextStateTypes {
  return (TEXT_STATES as readonly string[]).includes(value)
    ? (value as SourceTextStateTypes)
    : 'none';
}

function parseIndexState(value: string): SourceIndexStateTypes {
  return (INDEX_STATES as readonly string[]).includes(value)
    ? (value as SourceIndexStateTypes)
    : 'queued';
}

@Injectable()
export class SourceMapper {
  toEntity(record: PrismaSource, usage?: ISourceUsage): ISourceData {
    const indexStatus = deriveIndexStatus(record);
    return {
      id: record.id,
      knowledgeId: record.knowledgeId,
      // Counted by the page query (CLEAN-138); a row read on its own has none.
      cited: usage?.cited ?? 0,
      likes: usage?.likes ?? 0,
      dislikes: usage?.dislikes ?? 0,
      lightragDocId: record.lightragDocId ?? null,
      type: parseSourceType(record.type),
      name: record.name,
      url: record.url ?? null,
      announcedBy: record.announcedBy ?? null,
      mimeType: record.mimeType ?? null,
      content: record.content ?? null,
      sizeBytes: record.sizeBytes ?? null,
      indexed: indexStatus === 'indexed',
      indexStatus,
      indexState: parseIndexState(record.indexState),
      indexError: record.indexError ?? null,
      indexedAt: record.indexedAt ?? null,
      indexAttempts: record.indexAttempts,
      indexRetryAt: record.indexRetryAt ?? null,
      textState: parseTextState(record.textState),
      textUrl: record.textUrl ?? null,
      textError: record.textError ?? null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  toCreate(data: ICreateSourceData): Prisma.SourceUncheckedCreateInput {
    return {
      id: `source-${crypto.randomUUID()}`,
      knowledgeId: data.knowledgeId,
      type: data.type,
      name: data.name,
      url: data.url ?? null,
      announcedBy: data.announcedBy ?? null,
      mimeType: data.mimeType ?? null,
      content: data.content ?? null,
      sizeBytes: data.sizeBytes ?? null,
    };
  }
}
