import { Readable, Writable } from 'stream';
import type { Response } from 'express';
import {
  INLINE_SAFE_TYPES,
  contentDisposition,
  contentTypeForBrowser,
  isInlineSafeType,
  sanitizeFilename,
  sendDownload,
  sendStoredContent,
} from './browserContent';

/**
 * The one rule for bytes sent to a browser (RANCH-79). Stored or uploaded
 * bytes are whatever somebody put there: shown under their own type they
 * would run as a page of this origin. So a type is sent as itself only when
 * it is on a short list a browser shows harmlessly, everything else is a
 * download, the type is never worked out from a name or from the bytes, and
 * every answer tells the browser not to guess, to sandbox and not to keep it.
 */

class FakeResponse extends Writable {
  headers: Record<string, string> = {};
  chunks: Buffer[] = [];
  headersSent = false;

  _write(chunk: Buffer | string, _enc: string, cb: () => void) {
    this.headersSent = true;
    this.chunks.push(Buffer.from(chunk));
    cb();
  }

  setHeader(name: string, value: string | number) {
    this.headers[name] = String(value);
    return this;
  }

  get body(): string {
    return Buffer.concat(this.chunks).toString('utf8');
  }
}

function fake(): FakeResponse & Response {
  return new FakeResponse() as unknown as FakeResponse & Response;
}

const POLICY = "sandbox; default-src 'none'";

function expectGuarded(headers: Record<string, string>) {
  expect(headers['X-Content-Type-Options']).toBe('nosniff');
  expect(headers['Content-Security-Policy']).toBe(POLICY);
  expect(headers['Cache-Control']).toBe('private, no-store');
}

describe('the list of types a browser may show', () => {
  it('is these eight and nothing else', () => {
    expect([...INLINE_SAFE_TYPES].sort()).toEqual([
      'application/pdf',
      'image/gif',
      'image/jpeg',
      'image/png',
      'image/webp',
      'text/csv',
      'text/markdown',
      'text/plain',
    ]);
  });

  it('reads a type whatever its case and parameters', () => {
    expect(isInlineSafeType('IMAGE/PNG')).toBe(true);
    expect(isInlineSafeType('text/plain; charset=windows-1251')).toBe(true);
    expect(isInlineSafeType(' Text/HTML ; charset=utf-8')).toBe(false);
  });

  it('holds no type a browser runs or renders as a document', () => {
    for (const type of [
      'text/html',
      'application/xhtml+xml',
      'image/svg+xml',
      'application/xml',
      'text/xml',
      'text/javascript',
      'application/json',
      'application/zip',
      '',
      null,
      undefined,
    ]) {
      expect(isInlineSafeType(type)).toBe(false);
    }
  });
});

describe('sendStoredContent', () => {
  it('sends a type off the list as a download, even when asked to show it', async () => {
    for (const storedType of [
      'text/html',
      'text/html; charset=utf-8',
      'image/svg+xml',
      'application/xhtml+xml',
      'application/json',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]) {
      const res = fake();
      await sendStoredContent(res, {
        body: Buffer.from('<script>alert(1)</script>'),
        storedType,
        filename: 'page.html',
        wantInline: true,
      });
      expect(res.headers['Content-Type']).toBe('application/octet-stream');
      expect(res.headers['Content-Disposition']).toMatch(/^attachment; /);
      expectGuarded(res.headers);
    }
  });

  it('shows a type on the list under its own type when asked to', async () => {
    const res = fake();
    await sendStoredContent(res, {
      body: Buffer.from('%PDF'),
      storedType: 'application/pdf',
      filename: 'handbook.pdf',
      wantInline: true,
    });
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(res.headers['Content-Disposition']).toMatch(/^inline; /);
    expectGuarded(res.headers);
  });

  it('downloads a type on the list unless asked to show it', async () => {
    const res = fake();
    await sendStoredContent(res, {
      body: Buffer.from('x'),
      storedType: 'image/png',
      filename: 'photo.png',
    });
    expect(res.headers['Content-Type']).toBe('image/png');
    expect(res.headers['Content-Disposition']).toMatch(/^attachment; /);
    expectGuarded(res.headers);
  });

  it('says text is UTF-8 when the stored type names no charset', async () => {
    const res = fake();
    await sendStoredContent(res, {
      body: 'привет',
      storedType: 'text/markdown',
      filename: 'note.md',
      wantInline: true,
    });
    expect(res.headers['Content-Type']).toBe('text/markdown; charset=utf-8');
  });

  it('never guesses a type: without a stored one the bytes are a download, whatever the name', async () => {
    for (const filename of ['page.html', 'photo.png', 'handbook.pdf']) {
      for (const storedType of [null, undefined, '']) {
        const res = fake();
        await sendStoredContent(res, {
          body: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
          storedType,
          filename,
          wantInline: true,
        });
        expect(res.headers['Content-Type']).toBe('application/octet-stream');
        expect(res.headers['Content-Disposition']).toMatch(/^attachment; /);
        expectGuarded(res.headers);
      }
    }
  });

  it('writes a buffer with its length', async () => {
    const res = fake();
    await sendStoredContent(res, {
      body: Buffer.from('hello'),
      storedType: 'text/plain',
      filename: 'a.txt',
    });
    expect(res.headers['Content-Length']).toBe('5');
    expect(res.body).toBe('hello');
  });

  it('streams a body and says its length when the caller knows it', async () => {
    const res = fake();
    await sendStoredContent(res, {
      body: Readable.from([Buffer.from('ab'), Buffer.from('cd')]),
      storedType: 'text/plain',
      filename: 'a.txt',
      contentLength: 4,
    });
    expect(res.headers['Content-Length']).toBe('4');
    expect(res.body).toBe('abcd');
  });

  it('cuts the answer short when the stream fails after the first bytes', async () => {
    const res = fake();
    async function* failing() {
      yield Buffer.from('ab');
      throw new Error('storage went away');
    }
    await expect(
      sendStoredContent(res, {
        body: Readable.from(failing()),
        storedType: 'text/plain',
        filename: 'a.txt',
      }),
    ).resolves.toBeUndefined();
    expect(res.body).toBe('ab');
    expect(res.destroyed).toBe(true);
  });

  it('fails the request when the stream fails before the first byte', async () => {
    const res = fake();
    // eslint-disable-next-line require-yield
    async function* failing(): AsyncGenerator<Buffer> {
      throw new Error('storage went away');
    }
    await expect(
      sendStoredContent(res, {
        body: Readable.from(failing()),
        storedType: 'text/plain',
        filename: 'a.txt',
      }),
    ).rejects.toThrow('storage went away');
  });

  it('lets the reader see the file name from another origin', async () => {
    const res = fake();
    await sendStoredContent(res, {
      body: Buffer.from('x'),
      storedType: 'text/plain',
      filename: 'a.txt',
    });
    expect(res.headers['Access-Control-Expose-Headers']).toBe(
      'Content-Disposition',
    );
  });
});

describe('sendDownload', () => {
  it('sends a file the API made under the type the code names, always as a download', async () => {
    const res = fake();
    await sendDownload(res, {
      body: Buffer.from('PK'),
      contentType: 'application/zip',
      filename: 'agent-1.zip',
    });
    expect(res.headers['Content-Type']).toBe('application/zip');
    expect(res.headers['Content-Disposition']).toBe(
      'attachment; filename="agent-1.zip"; filename*=UTF-8\'\'agent-1.zip',
    );
    expect(res.headers['Content-Length']).toBe('2');
    expectGuarded(res.headers);
    expect(res.body).toBe('PK');
  });

  it('sets the headers before a writer puts the first byte out', async () => {
    const res = fake();
    let seen: Record<string, string> = {};
    await sendDownload(res, {
      body: (out) => {
        seen = { ...res.headers };
        out.end('zip bytes');
      },
      contentType: 'application/zip',
      filename: 'sources.zip',
    });
    expect(seen['Content-Type']).toBe('application/zip');
    expectGuarded(seen);
    expect(res.body).toBe('zip bytes');
  });
});

describe('the file name in Content-Disposition', () => {
  it('keeps a plain name as it is', () => {
    expect(contentDisposition('inline', 'Handbook 2026.pdf')).toBe(
      'inline; filename="Handbook 2026.pdf"; filename*=UTF-8\'\'Handbook%202026.pdf',
    );
  });

  it('carries a name outside ASCII in the UTF-8 form', () => {
    const header = contentDisposition('attachment', 'отчёт.pdf');
    expect(header).toContain(
      `filename*=UTF-8''${encodeURIComponent('отчёт.pdf')}`,
    );
    // Printable ASCII only: a header cannot carry anything else.
    expect(header).toMatch(/^[\x20-\x7E]*$/);
  });

  it('lets nothing out of the quoted name', () => {
    const header = contentDisposition(
      'attachment',
      'a"; filename="evil.html\r\nX-Injected: 1',
    );
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.match(/"/g)).toHaveLength(2);
    expect(header.startsWith('attachment; filename="')).toBe(true);
  });

  it('names a file that has no usable name', () => {
    expect(sanitizeFilename('')).toBe('download');
    expect(contentDisposition('attachment', '')).toMatch(
      /^attachment; filename="download"/,
    );
  });

  it('does not fail on a name that cannot be encoded', () => {
    expect(contentDisposition('attachment', 'a\uD800.txt')).toMatch(
      /^attachment; filename="a_.txt"/,
    );
  });

  it('cleans a name to letters, digits, dot, dash and space', () => {
    expect(sanitizeFilename('../../etc/pass wd\n.txt')).toBe(
      '.._.._etc_pass wd_.txt',
    );
    expect(sanitizeFilename('x'.repeat(300))).toHaveLength(120);
  });
});

describe('contentTypeForBrowser', () => {
  it('adds the charset to a text type that has none', () => {
    expect(contentTypeForBrowser('text/plain')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(contentTypeForBrowser('Text/Markdown')).toBe(
      'text/markdown; charset=utf-8',
    );
  });

  it('leaves a stated charset and a binary type alone', () => {
    expect(contentTypeForBrowser('text/plain; charset=windows-1251')).toBe(
      'text/plain; charset=windows-1251',
    );
    expect(contentTypeForBrowser('application/pdf')).toBe('application/pdf');
  });

  it('sends the type that was checked and nothing after it', () => {
    // A browser given a comma list takes the last type in it.
    expect(contentTypeForBrowser('application/pdf;x=y, text/html')).toBe(
      'application/pdf',
    );
    expect(contentTypeForBrowser('text/plain; charset=utf-8, text/html')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(contentTypeForBrowser('IMAGE/PNG; foo=bar')).toBe('image/png');
  });
});
