// The storage settings and what a local install's bundled storage is
// (RANCH-31). One list for the Storage settings page and for the storage step
// of setup, so the two cannot name different values.
//
// The bundled values are not placeholders: `api/docker-compose.yml` starts
// MinIO with this root user, attaches it to the k3d network under this
// container name, and its `minio-init` job creates this bucket.
// `storageFields.test.ts` reads that file and fails when they stop matching.
// They are the public defaults of a local MinIO, not a credential of ours.

import { formKey } from './formChanges';

export interface IStorageField {
  group: 'integrations';
  name: string;
  label: string;
  /** Write-only once saved: shown as "set", never read back. */
  secret: boolean;
  /** The value of the storage that `ranch dev` starts on this machine. */
  bundled: string;
}

export const STORAGE_FIELDS: readonly IStorageField[] = [
  {
    group: 'integrations',
    name: 's3_bucket',
    label: 'S3 bucket',
    secret: false,
    bundled: 'ranch-agent-data',
  },
  {
    group: 'integrations',
    name: 's3_endpoint',
    label: 'S3 endpoint — API side (blank for AWS)',
    secret: false,
    bundled: 'http://localhost:9000',
  },
  {
    group: 'integrations',
    name: 's3_endpoint_agent',
    label: 'S3 endpoint — agent pod side (blank to reuse API endpoint)',
    secret: false,
    bundled: 'http://cleanslice-ranch-minio-1:9000',
  },
  {
    group: 'integrations',
    name: 'aws_region',
    label: 'AWS region',
    secret: false,
    bundled: 'us-east-1',
  },
  {
    group: 'integrations',
    name: 'aws_access_key_id',
    label: 'AWS access key ID',
    secret: true,
    bundled: 'minioadmin',
  },
  {
    group: 'integrations',
    name: 'aws_secret_access_key',
    label: 'AWS secret access key',
    secret: true,
    bundled: 'minioadmin',
  },
];

/**
 * Whether what is stored is the bundled storage. Only the plain fields can be
 * compared: the two keys are never read back.
 */
export function isBundledStorage(
  stored: Record<string, string | undefined>,
): boolean {
  return STORAGE_FIELDS.filter((field) => !field.secret).every(
    (field) => (stored[formKey(field.group, field.name)] ?? '') === field.bundled,
  );
}
