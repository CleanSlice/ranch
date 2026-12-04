import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STORAGE_FIELDS, isBundledStorage } from './storageFields';

const bundled = (name: string): string =>
  STORAGE_FIELDS.find((field) => field.name === name)?.bundled ?? '';

describe('STORAGE_FIELDS', () => {
  test('the six storage settings, in the order the page shows them', () => {
    expect(STORAGE_FIELDS.map((field) => field.name)).toEqual([
      's3_bucket',
      's3_endpoint',
      's3_endpoint_agent',
      'aws_region',
      'aws_access_key_id',
      'aws_secret_access_key',
    ]);
    expect(STORAGE_FIELDS.every((field) => field.group === 'integrations')).toBe(true);
  });

  test('the two keys are secrets, the rest are not', () => {
    expect(
      STORAGE_FIELDS.filter((field) => field.secret).map((field) => field.name),
    ).toEqual(['aws_access_key_id', 'aws_secret_access_key']);
  });

  test('the bundled values are the ones the local stack starts with', () => {
    const compose = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../../api/docker-compose.yml',
      ),
      'utf8',
    );
    expect(compose.includes(`MINIO_ROOT_USER: ${bundled('aws_access_key_id')}`)).toBe(true);
    expect(compose.includes(`MINIO_ROOT_PASSWORD: ${bundled('aws_secret_access_key')}`)).toBe(true);
    expect(compose.includes(`mc mb local/${bundled('s3_bucket')} `)).toBe(true);
    // The agent-side endpoint is the container's name on the k3d network.
    const host = new URL(bundled('s3_endpoint_agent')).hostname;
    expect(compose.includes(host)).toBe(true);
    expect(compose.includes("- '9000:9000'")).toBe(true);
    expect(new URL(bundled('s3_endpoint')).port).toBe('9000');
  });
});

describe('isBundledStorage', () => {
  const stored = {
    'integrations.s3_bucket': 'ranch-agent-data',
    'integrations.s3_endpoint': 'http://localhost:9000',
    'integrations.s3_endpoint_agent': 'http://cleanslice-ranch-minio-1:9000',
    'integrations.aws_region': 'us-east-1',
  };

  test('true when the four plain values are the bundled ones', () => {
    expect(isBundledStorage(stored)).toBe(true);
  });

  test('false for another bucket, and for nothing stored', () => {
    expect(isBundledStorage({ ...stored, 'integrations.s3_bucket': 'mine' })).toBe(false);
    expect(isBundledStorage({})).toBe(false);
  });
});
