import type { Request, Response } from 'express';
import { FORM_BODY_ROUTE, refuseFormBodies } from './crossSiteWrite';

/**
 * The one route outside the form rule (RANCH-123): an MCP client's exchange
 * of a sign-in code, which is form-encoded by its standard. The exemption
 * is that path with that method and nothing near it.
 */
function posted(method: string, url: string) {
  const req = {
    method,
    url,
    originalUrl: url,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': '12',
    },
  } as unknown as Request;
  const json = jest.fn();
  const res = { status: jest.fn(() => ({ json })) } as unknown as Response;
  const next = jest.fn();
  refuseFormBodies()(req, res, next);
  return {
    passed: next.mock.calls.length === 1,
    refused: json.mock.calls.length === 1,
  };
}

describe('the sign-in exchange is the one form body that is read (RANCH-123)', () => {
  it('lets a form through on the exchange, with or without a query', () => {
    expect(FORM_BODY_ROUTE).toBe('/oauth/token');
    expect(posted('POST', '/oauth/token')).toEqual({
      passed: true,
      refused: false,
    });
    expect(posted('POST', '/oauth/token?x=1').passed).toBe(true);
  });

  it.each([
    ['POST', '/oauth/token/extra'],
    ['POST', '/oauth/authorize/decide'],
    ['POST', '/auth/login'],
    ['PUT', '/oauth/token'],
  ])('still refuses a form on %s %s', (method, url) => {
    expect(posted(method, url)).toEqual({ passed: false, refused: true });
  });
});
