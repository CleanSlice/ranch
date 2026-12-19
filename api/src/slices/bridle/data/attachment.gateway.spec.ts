import { BadRequestException } from '@nestjs/common';
import { ALLOWED_MIME_TYPES } from '../domain/attachment.constants';
import { BridleAttachmentGateway } from './attachment.gateway';

/** Ids of the shape an upload gives out. */
const NO_SUCH_ID = '3c1e7f0e-2b6a-4d57-9a41-7f0c5d2e8b11';
const LEGACY_ID = '9a7b2c44-0f1d-4e63-b2a8-1c5e6d7f8a90';

/** Minimal S3Repository stub — records what was asked of it. */
function makeS3Stub() {
  const objects = new Map<
    string,
    { body: Buffer; contentType: string; metadata: Record<string, string> }
  >();

  return {
    objects,
    upload: jest.fn(async (input: any) => {
      objects.set(input.key, {
        body: input.body,
        contentType: input.contentType,
        metadata: input.metadata ?? {},
      });
      return { bucket: input.bucket, key: input.key, uri: 's3://x' };
    }),
    downloadWithMetadata: jest.fn(async ({ key }: { key: string }) => {
      const found = objects.get(key);
      if (!found) {
        throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
      }
      return found;
    }),
  };
}

function makeSettingsStub(bucket: string | null) {
  return {
    findByKey: jest.fn(async () => (bucket ? { value: bucket } : null)),
  };
}

function makeGateway(bucket: string | null = 'ranch-bucket') {
  const s3 = makeS3Stub();
  const settings = makeSettingsStub(bucket);
  const gateway = new BridleAttachmentGateway(s3 as any, settings as any);
  return { gateway, s3, settings };
}

describe('BridleAttachmentGateway — key derivation', () => {
  it('keys objects under the agent prefix so agent deletion cleans them up', () => {
    const key = BridleAttachmentGateway.keyFor('agent-7', 'abc-123');
    expect(key).toBe('agents/agent-7/data/attachments/abc-123');
  });

  it('never lets the uploaded filename reach the key', async () => {
    const { gateway, s3 } = makeGateway();

    await gateway.store({
      agentId: 'agent-1',
      name: '../../etc/passwd\n.txt',
      mimeType: 'text/plain',
      body: Buffer.from('x'),
    });

    const key = s3.upload.mock.calls[0][0].key as string;
    expect(key).not.toContain('passwd');
    expect(key).not.toContain('..');
    expect(key).not.toContain('\n');
    expect(key).toMatch(/^agents\/agent-1\/data\/attachments\/[0-9a-f-]{36}$/);
  });

  it('stores the original name as percent-encoded metadata', async () => {
    // S3 user metadata must be US-ASCII; filenames are anything but.
    const { gateway, s3 } = makeGateway();

    await gateway.store({
      agentId: 'agent-1',
      name: 'отчёт.pdf',
      mimeType: 'application/pdf',
      body: Buffer.from('%PDF'),
    });

    const metadata = s3.upload.mock.calls[0][0].metadata as Record<
      string,
      string
    >;
    expect(metadata.name).toBe(encodeURIComponent('отчёт.pdf'));
    // Printable ASCII only: S3 metadata headers cannot carry anything else,
    // which is the whole reason the name is percent-encoded going in.
    // Written as a printable range rather than starting at \x00 — a control
    // character in a regex trips eslint's no-control-regex, and CI runs it.
    expect(metadata.name).toMatch(/^[\x20-\x7E]*$/);
  });
});

describe('BridleAttachmentGateway — round trip', () => {
  it('returns bytes, name and type unchanged', async () => {
    const { gateway } = makeGateway();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

    const { id } = await gateway.store({
      agentId: 'agent-1',
      name: 'скрин.png',
      mimeType: 'image/png',
      body: bytes,
    });
    const fetched = await gateway.fetch('agent-1', id);

    expect(fetched).not.toBeNull();
    expect(fetched!.name).toBe('скрин.png');
    expect(fetched!.mimeType).toBe('image/png');
    expect(fetched!.size).toBe(bytes.length);
    expect(Buffer.compare(fetched!.body, bytes)).toBe(0);
  });

  it('returns null for a missing object rather than throwing', async () => {
    // The UI renders this as "no longer available"; a throw here would be a 500.
    const { gateway, s3 } = makeGateway();
    await expect(gateway.fetch('agent-1', NO_SUCH_ID)).resolves.toBeNull();
    expect(s3.downloadWithMetadata).toHaveBeenCalledTimes(1);
  });

  it('reads an object from another agent as missing', async () => {
    const { gateway } = makeGateway();
    const { id } = await gateway.store({
      agentId: 'agent-1',
      name: 'a.txt',
      mimeType: 'text/plain',
      body: Buffer.from('x'),
    });

    await expect(gateway.fetch('agent-2', id)).resolves.toBeNull();
  });

  it('names the missing setting when the bucket is not configured', async () => {
    const { gateway } = makeGateway(null);
    await expect(
      gateway.store({
        agentId: 'agent-1',
        name: 'a.txt',
        mimeType: 'text/plain',
        body: Buffer.from('x'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('BridleAttachmentGateway — ownership metadata', () => {
  it('stores the uploader as percent-encoded ASCII metadata', async () => {
    const { gateway, s3 } = makeGateway();

    await gateway.store({
      agentId: 'agent-1',
      name: 'a.txt',
      mimeType: 'text/plain',
      body: Buffer.from('x'),
      owner: 'share-visitor-7',
    });

    const metadata = s3.upload.mock.calls[0][0].metadata as Record<
      string,
      string
    >;
    expect(metadata.owner).toBe('share-visitor-7');
    // Same US-ASCII constraint the name encoding exists for.
    expect(metadata.owner).toMatch(/^[\x20-\x7E]*$/);
  });

  it('reads the owner back off the object', async () => {
    const { gateway } = makeGateway();
    const { id } = await gateway.store({
      agentId: 'agent-1',
      name: 'a.txt',
      mimeType: 'text/plain',
      body: Buffer.from('x'),
      owner: 'admin',
    });

    const fetched = await gateway.fetch('agent-1', id);
    expect(fetched!.owner).toBe('admin');
  });

  it('writes no owner key when the caller does not know who is uploading', async () => {
    // Keeps a pre-share object and an unattributed one indistinguishable,
    // which is exactly how the download check treats them.
    const { gateway, s3 } = makeGateway();

    await gateway.store({
      agentId: 'agent-1',
      name: 'a.txt',
      mimeType: 'text/plain',
      body: Buffer.from('x'),
    });

    const metadata = s3.upload.mock.calls[0][0].metadata as Record<
      string,
      string
    >;
    expect(metadata).not.toHaveProperty('owner');
  });

  it('reports a legacy object without owner metadata as unowned', async () => {
    const { gateway, s3 } = makeGateway();
    const key = BridleAttachmentGateway.keyFor('agent-1', LEGACY_ID);
    s3.objects.set(key, {
      body: Buffer.from('old'),
      contentType: 'text/plain',
      metadata: { name: 'old.txt', mime: 'text/plain' },
    });

    const fetched = await gateway.fetch('agent-1', LEGACY_ID);
    expect(fetched!.owner).toBeUndefined();
  });
});

/**
 * The prefix is part of the agent's workspace, and a workspace write puts an
 * object there as easily as an upload does (RANCH-79). What tells them apart
 * is what `store()` leaves: an id it generated and the type it recorded.
 * Anything else under the prefix is not an attachment and is not served.
 */
describe('BridleAttachmentGateway — only what an upload stored is served', () => {
  const PLANTED_ID = '5d1f0a52-9a3c-4c1e-8f43-0b7d1c2e9a10';
  const page = Buffer.from('<script>alert(document.domain)</script>');

  it('does not find an id that is not a UUID, and reads nothing for it', async () => {
    const { gateway, s3 } = makeGateway();
    for (const id of [
      'evil.html',
      'legacy-1',
      '../secrets/a1.json',
      `${PLANTED_ID}.html`,
      `${PLANTED_ID}/x`,
      PLANTED_ID.toUpperCase(),
      '',
    ]) {
      // Even with everything an upload writes, a name like this was never
      // an id the upload gave out.
      s3.objects.set(BridleAttachmentGateway.keyFor('agent-1', id), {
        body: page,
        contentType: 'text/plain',
        metadata: { name: 'a.txt', mime: 'text/plain' },
      });
      await expect(gateway.fetch('agent-1', id)).resolves.toBeNull();
    }
    expect(s3.downloadWithMetadata).not.toHaveBeenCalled();
  });

  it('gives back an object without the type an upload records as plain bytes', async () => {
    // What a workspace write leaves: the bytes and a type worked out from
    // the path, no `mime` metadata.
    const { gateway, s3 } = makeGateway();
    s3.objects.set(BridleAttachmentGateway.keyFor('agent-1', PLANTED_ID), {
      body: page,
      contentType: 'text/html',
      metadata: { origin: 'ranch' },
    });

    // Still the person's file (an archive made before RANCH-79 brings
    // attachments in this way), and never under the type the object carries.
    const fetched = await gateway.fetch('agent-1', PLANTED_ID);
    expect(fetched!.mimeType).toBe('application/octet-stream');
    expect(fetched!.body).toEqual(page);
  });

  it('gives back an object whose recorded type no upload accepts as plain bytes', async () => {
    const { gateway, s3 } = makeGateway();
    for (const mime of ['text/html', 'image/svg+xml', 'IMAGE/PNG', '']) {
      s3.objects.set(BridleAttachmentGateway.keyFor('agent-1', PLANTED_ID), {
        body: page,
        contentType: 'image/png',
        metadata: { name: 'a.png', mime },
      });
      const fetched = await gateway.fetch('agent-1', PLANTED_ID);
      expect(fetched!.mimeType).toBe('application/octet-stream');
    }
  });

  it('answers the recorded type, never the one the object carries', async () => {
    const { gateway, s3 } = makeGateway();
    s3.objects.set(BridleAttachmentGateway.keyFor('agent-1', PLANTED_ID), {
      body: Buffer.from('x'),
      contentType: 'text/html',
      metadata: { name: 'a.png', mime: 'image/png' },
    });

    const fetched = await gateway.fetch('agent-1', PLANTED_ID);
    expect(fetched!.mimeType).toBe('image/png');
  });

  it('serves every type an upload accepts', async () => {
    const { gateway } = makeGateway();
    for (const mimeType of ALLOWED_MIME_TYPES) {
      const { id } = await gateway.store({
        agentId: 'agent-1',
        name: 'a',
        mimeType,
        body: Buffer.from('x'),
      });
      const fetched = await gateway.fetch('agent-1', id);
      expect(fetched!.mimeType).toBe(mimeType);
    }
  });
});
