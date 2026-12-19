import { Readable, Writable } from 'stream';
import type { Response } from 'express';
import { SourceController } from './source.controller';
import type { SourceService } from './domain/source.service';
import type { ISourceContent } from './domain/source.types';

/**
 * A knowledge source is whatever somebody uploaded, under the type their
 * browser named (RANCH-79). The content route sends it by the one rule of
 * `#/setup/browserContent`: an HTML or SVG document is a download the
 * browser will not interpret, whatever disposition the caller asked for.
 */

class FakeResponse extends Writable {
  headers: Record<string, string> = {};
  chunks: Buffer[] = [];

  _write(chunk: Buffer | string, _enc: string, cb: () => void) {
    this.chunks.push(Buffer.from(chunk));
    cb();
  }

  setHeader(name: string, value: string | number) {
    this.headers[name] = String(value);
    return this;
  }
}

function controllerOver(content: Partial<ISourceContent>) {
  const bytes = Buffer.from('<script>alert(document.domain)</script>');
  const service = {
    readContent: jest.fn(async () => ({
      filename: 'source',
      contentType: 'application/octet-stream',
      contentLength: bytes.length,
      body: Readable.from([bytes]),
      ...content,
    })),
  } as unknown as SourceService;
  return { controller: new SourceController(service), bytes };
}

async function answer(
  content: Partial<ISourceContent>,
  disposition?: 'inline' | 'attachment',
) {
  const { controller, bytes } = controllerOver(content);
  const res = new FakeResponse();
  await controller.content(
    'kb-1',
    'src-1',
    { disposition },
    res as unknown as Response,
  );
  return { headers: res.headers, body: Buffer.concat(res.chunks), bytes };
}

function expectGuarded(headers: Record<string, string>) {
  expect(headers['X-Content-Type-Options']).toBe('nosniff');
  expect(headers['Content-Security-Policy']).toBe(
    "sandbox; default-src 'none'",
  );
  expect(headers['Cache-Control']).toBe('private, no-store');
}

describe('GET knowledges/:knowledgeId/sources/:sourceId/content', () => {
  it('answers an HTML source as a download, even when asked to show it', async () => {
    for (const disposition of ['inline', undefined] as const) {
      const { headers, body, bytes } = await answer(
        { filename: 'page.html', contentType: 'text/html' },
        disposition,
      );
      expect(headers['Content-Type']).toBe('application/octet-stream');
      expect(headers['Content-Disposition']).toMatch(/^attachment; /);
      expectGuarded(headers);
      // The bytes are not touched: the file downloads as it was uploaded.
      expect(Buffer.compare(body, bytes)).toBe(0);
    }
  });

  it('answers an SVG source as a download', async () => {
    const { headers } = await answer(
      { filename: 'logo.svg', contentType: 'image/svg+xml' },
      'inline',
    );
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(headers['Content-Disposition']).toMatch(/^attachment; /);
    expectGuarded(headers);
  });

  it('shows a PDF under its own type when asked to, and downloads it otherwise', async () => {
    const shown = await answer(
      { filename: 'handbook.pdf', contentType: 'application/pdf' },
      'inline',
    );
    expect(shown.headers['Content-Type']).toBe('application/pdf');
    expect(shown.headers['Content-Disposition']).toMatch(/^inline; /);
    expectGuarded(shown.headers);

    const saved = await answer(
      { filename: 'handbook.pdf', contentType: 'application/pdf' },
      'attachment',
    );
    expect(saved.headers['Content-Type']).toBe('application/pdf');
    expect(saved.headers['Content-Disposition']).toMatch(/^attachment; /);
    expectGuarded(saved.headers);
  });

  it('shows a text source as UTF-8 text', async () => {
    const { headers } = await answer(
      { filename: 'note.txt', contentType: 'text/plain; charset=utf-8' },
      'inline',
    );
    expect(headers['Content-Type']).toBe('text/plain; charset=utf-8');
    expect(headers['Content-Disposition']).toMatch(/^inline; /);
    expectGuarded(headers);
  });

  it('keeps the document name and its length for the reader', async () => {
    const { headers, bytes } = await answer(
      { filename: 'Правила.pdf', contentType: 'application/pdf' },
      'attachment',
    );
    expect(headers['Content-Disposition']).toContain(
      `filename*=UTF-8''${encodeURIComponent('Правила.pdf')}`,
    );
    expect(headers['Content-Length']).toBe(String(bytes.length));
    expect(headers['Access-Control-Expose-Headers']).toBe(
      'Content-Disposition',
    );
  });
});
