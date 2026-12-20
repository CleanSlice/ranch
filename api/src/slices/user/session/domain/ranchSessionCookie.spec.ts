import {
  isRanchSessionCookie,
  withoutRanchSessionCookies,
} from './ranchSessionCookie';
import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_SURFACES,
  sessionCookieName,
} from './session.types';

/**
 * A hand-over carries a site's sign-in to an agent. Ranch's own sign-in is
 * the person's, not a site's, and never travels (RANCH-79): the extension
 * leaves it out, and the API leaves it out again, whatever was sent.
 */
describe('isRanchSessionCookie', () => {
  it('knows the cookie of every console and the one both shared before', () => {
    for (const surface of SESSION_SURFACES) {
      expect(isRanchSessionCookie(sessionCookieName(surface))).toBe(true);
    }
    expect(isRanchSessionCookie(LEGACY_SESSION_COOKIE_NAME)).toBe(true);
  });

  it('leaves every other name alone, a look-alike included', () => {
    for (const name of [
      'sessionid',
      'ranch_session_token',
      'my_ranch_session',
      'RANCH_SESSION_APP',
      '',
    ]) {
      expect(isRanchSessionCookie(name)).toBe(false);
    }
  });

  it('answers false for a value that is not a name', () => {
    expect(isRanchSessionCookie(undefined)).toBe(false);
    expect(isRanchSessionCookie(42)).toBe(false);
  });
});

describe('withoutRanchSessionCookies', () => {
  const cookie = (name: string, domain = '.example.com') => ({
    name,
    value: `value-of-${name}`,
    domain,
  });

  it('keeps the site’s cookies, drops Ranch’s own and says how many', () => {
    const site = cookie('sessionid');
    const out = withoutRanchSessionCookies([
      site,
      cookie('ranch_session_admin', 'api.ranch.example.com'),
      cookie('ranch_session_app', 'api.ranch.example.com'),
    ]);

    expect(out.kept).toEqual([site]);
    expect(out.leftOut).toBe(2);
  });

  it('drops by name, whatever domain the sender put on it', () => {
    const out = withoutRanchSessionCookies([
      cookie('ranch_session_admin', '.example.com'),
    ]);

    expect(out.kept).toEqual([]);
    expect(out.leftOut).toBe(1);
  });

  it('hands a clean list back as it was', () => {
    const cookies = [cookie('a'), cookie('b')];
    const out = withoutRanchSessionCookies(cookies);

    expect(out.kept).toEqual(cookies);
    expect(out.leftOut).toBe(0);
  });
});
