import { formatKubeError, kubeErrorCode, kubeErrorMessage } from './kubeError';

describe('kubeError helpers', () => {
  describe('kubeErrorMessage', () => {
    it('extracts message from a parsed object body', () => {
      expect(
        kubeErrorMessage({ body: { message: 'pods "api" not found' } }),
      ).toBe('pods "api" not found');
      expect(kubeErrorMessage({ body: { code: 404 } })).toBeNull();
      expect(kubeErrorMessage({ body: { message: 404 } })).toBeNull();
    });

    it('extracts message from a raw JSON string body', () => {
      const body = JSON.stringify({
        kind: 'Status',
        status: 'Failure',
        message: 'container "web" not found in pod "app"',
        code: 400,
      });
      expect(kubeErrorMessage({ body })).toBe(
        'container "web" not found in pod "app"',
      );
    });

    it('returns null on invalid JSON or string body without a string message', () => {
      expect(kubeErrorMessage({ body: '{not-valid-json' })).toBeNull();
      expect(kubeErrorMessage({ body: '{"code":500}' })).toBeNull();
      expect(kubeErrorMessage({ body: '{"message":123}' })).toBeNull();
      expect(kubeErrorMessage({ body: 'null' })).toBeNull();
    });

    it('returns null for non-object error inputs or missing body', () => {
      expect(kubeErrorMessage(null)).toBeNull();
      expect(kubeErrorMessage(undefined)).toBeNull();
      expect(kubeErrorMessage('plain error')).toBeNull();
      expect(kubeErrorMessage(500)).toBeNull();
      expect(kubeErrorMessage({})).toBeNull();
    });
  });

  describe('kubeErrorCode', () => {
    it('prefers statusCode, falls back to code, and returns null otherwise', () => {
      expect(kubeErrorCode({ statusCode: 404, code: 500 })).toBe(404);
      expect(kubeErrorCode({ code: 429 })).toBe(429);
      expect(kubeErrorCode({ statusCode: 0, code: 500 })).toBe(0);
      expect(kubeErrorCode({})).toBeNull();
    });

    it('returns null for non-object inputs', () => {
      expect(kubeErrorCode(null)).toBeNull();
      expect(kubeErrorCode(undefined)).toBeNull();
      expect(kubeErrorCode('404')).toBeNull();
    });
  });

  describe('formatKubeError', () => {
    it('formats code and message from object and JSON string bodies', () => {
      expect(
        formatKubeError({
          statusCode: 404,
          body: { message: 'pods "web" not found' },
        }),
      ).toBe('404 pods "web" not found');

      expect(
        formatKubeError({
          code: 400,
          body: JSON.stringify({ message: 'pod is still creating' }),
        }),
      ).toBe('400 pod is still creating');

      expect(
        formatKubeError({
          body: { message: 'forbidden' },
        }),
      ).toBe('forbidden');
    });

    it('keeps only the first line of a multi-line message when body has no message', () => {
      const multiLineDump =
        'HTTP-Code: 400\nMessage: Bad Request\nBody: {"kind":"Status","secret":"nope"}\nHeaders: {"authorization":"secret"}';

      expect(
        formatKubeError({
          statusCode: 400,
          body: '{invalid-json',
          message: multiLineDump,
        }),
      ).toBe('HTTP-Code: 400');

      expect(
        formatKubeError({ message: 'first line\nsecond line\nthird line' }),
      ).toBe('first line');
    });

    it('falls back to a truncated JSON snapshot when no message is available', () => {
      expect(
        formatKubeError({ statusCode: 500, reason: 'InternalError' }),
      ).toBe('{"statusCode":500,"reason":"InternalError"}');
      const formatted = formatKubeError({ detail: 'x'.repeat(250) });
      expect(formatted).toHaveLength(200);
    });

    it('stringifies non-object inputs directly', () => {
      expect(formatKubeError('connection reset')).toBe('connection reset');
      expect(formatKubeError(null)).toBe('null');
      expect(formatKubeError(undefined)).toBe('undefined');
      expect(formatKubeError(503)).toBe('503');
    });
  });
});
