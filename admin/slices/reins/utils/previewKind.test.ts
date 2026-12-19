import { describe, expect, test } from 'bun:test';
import { SOURCE_TEXT_TYPES, previewKind } from './previewKind';

describe('how the preview sheet shows a knowledge source', () => {
  test('a PDF goes into the frame', () => {
    expect(previewKind('application/pdf')).toBe('frame');
    expect(previewKind('Application/PDF; qs=1')).toBe('frame');
  });

  test('a raster image is drawn', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      expect(previewKind(type)).toBe('image');
    }
  });

  test('plain text, Markdown and CSV are shown as text', () => {
    expect(previewKind('text/plain; charset=utf-8')).toBe('text');
    expect(previewKind('text/markdown')).toBe('text');
    expect(previewKind('text/csv')).toBe('text');
  });

  test('an HTML page or an SVG is never framed or drawn, whatever type arrives', () => {
    for (const type of [
      'text/html',
      'text/html; charset=utf-8',
      'application/xhtml+xml',
      'image/svg+xml',
    ]) {
      // Alone, and as the type recorded on the row.
      expect(previewKind(type)).toBe('none');
      expect(previewKind(type, type)).toBe('text');
      expect(previewKind('application/octet-stream', type)).toBe('text');
    }
  });

  test('the recorded type never makes a frame or an image', () => {
    // The API answers a type it does not show as plain bytes; what the row
    // says can only make them readable text.
    expect(previewKind('application/octet-stream', 'application/pdf')).toBe('none');
    expect(previewKind('application/octet-stream', 'image/png')).toBe('none');
    for (const recorded of SOURCE_TEXT_TYPES) {
      expect(previewKind('application/octet-stream', recorded)).toBe('text');
    }
  });

  test('JSON and XML stay readable', () => {
    expect(previewKind('application/octet-stream', 'application/json')).toBe('text');
    expect(previewKind('application/octet-stream', 'application/xml')).toBe('text');
  });

  test('everything else has no preview', () => {
    for (const type of [
      'application/octet-stream',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/zip',
      '',
      null,
      undefined,
    ]) {
      expect(previewKind(type)).toBe('none');
      expect(previewKind(type, type)).toBe('none');
    }
  });
});
