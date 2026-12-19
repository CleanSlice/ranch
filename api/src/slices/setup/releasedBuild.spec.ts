import { isLocalInstall } from '#/rancher/domain/localInstall';
import { isReleasedBuild } from './releasedBuild';

describe('isReleasedBuild', () => {
  it('is any baked version, the image default included', () => {
    expect(isReleasedBuild({ RANCH_VERSION: '0.3.171' })).toBe(true);
    // An image built by hand without a version carries `dev`
    // (api/Dockerfile): it is still an image somebody deployed.
    expect(isReleasedBuild({ RANCH_VERSION: 'dev' })).toBe(true);
    expect(isReleasedBuild({ RANCH_VERSION: ' 0.3.171 ' })).toBe(true);
  });

  it('is not a run with no version or a blank one', () => {
    expect(isReleasedBuild({})).toBe(false);
    expect(isReleasedBuild({ RANCH_VERSION: undefined })).toBe(false);
    expect(isReleasedBuild({ RANCH_VERSION: '' })).toBe(false);
    expect(isReleasedBuild({ RANCH_VERSION: '   ' })).toBe(false);
  });

  it('does not read NODE_ENV: production runs with NODE_ENV=dev', () => {
    expect(
      isReleasedBuild({ RANCH_VERSION: '0.3.171', NODE_ENV: 'dev' } as never),
    ).toBe(true);
    expect(isReleasedBuild({ NODE_ENV: 'production' } as never)).toBe(false);
  });

  it('is the exact inverse of isLocalInstall', () => {
    for (const env of [
      {},
      { RANCH_VERSION: '' },
      { RANCH_VERSION: '  ' },
      { RANCH_VERSION: 'dev' },
      { RANCH_VERSION: '0.3.171' },
    ]) {
      expect(isLocalInstall(env)).toBe(!isReleasedBuild(env));
    }
  });
});
