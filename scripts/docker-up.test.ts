import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * A registry that refuses an image is explained by the image it refused
 * (RANCH-118): the start blamed browser-pool and asked for a GitHub token
 * when it was the storage image that no longer existed.
 */
const POOL = 'ghcr.io/cleanslice/browser-pool:latest';
const STORAGE = 'example/storage:1';
const CLIENT = 'example/storage-client:1';
const dir = mkdtempSync(path.join(tmpdir(), 'docker-up-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Runs docker-up.sh against a `docker` whose registry refuses `refused`. */
function start(refused: string[]): { code: number | null; said: string; calls: string } {
  const calls = path.join(dir, 'calls').replaceAll('\\', '/');
  writeFileSync(calls, '');
  rmSync(`${calls}.built`, { force: true });
  writeFileSync(
    path.join(dir, 'docker'),
    `#!/bin/bash
echo "$*" >> "${calls}"
refused=" ${refused.join(' ')} "
case "$*" in
  "compose config --images") printf '%s\\n' postgres:18 ${STORAGE} ${CLIENT} ${POOL} ;;
  "compose build browserless") touch "${calls}.built" ;;
  "compose up -d")
    if [ "$refused" != "  " ] && [ ! -e "${calls}.built" ]; then
      echo "Error response from daemon: error from registry: denied"
      exit 1
    fi ;;
  "image inspect postgres:18") ;;
  "image inspect "*) exit 1 ;;
  "pull -q "*) case "$refused" in *" $3 "*) exit 1 ;; esac ;;
esac
exit 0
`,
  );
  chmodSync(path.join(dir, 'docker'), 0o755);
  const res = spawnSync('bash', [path.join(import.meta.dir, 'docker-up.sh')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
  });
  return { code: res.status, said: res.stderr, calls: readFileSync(calls, 'utf8') };
}

describe('docker-up.sh', () => {
  test('a refused public image is named, and browser-pool is not blamed', () => {
    const { code, said, calls } = start([STORAGE]);

    expect(code).toBe(1);
    expect(said).toContain(`docker pull ${STORAGE}`);
    expect(said).not.toContain('browser-pool');
    expect(said).not.toContain('read:packages');
    expect(calls).not.toContain('compose build');
  });

  test('several refused: every one that cannot be built here is named', () => {
    const { code, said, calls } = start([STORAGE, CLIENT, POOL]);

    expect(code).toBe(1);
    expect(said).toContain(`docker pull ${STORAGE}\n`);
    expect(said).toContain(`docker pull ${CLIENT}\n`);
    expect(calls).not.toContain('compose build');
  });

  test('only browser-pool refused: it is built and the start goes on', () => {
    const { code, said, calls } = start([POOL]);

    expect(code).toBe(0);
    expect(said).toContain('building it locally');
    expect(calls).toContain('compose build browserless');
  });

  test('nothing refused: no image is asked for', () => {
    const { code, calls } = start([]);

    expect(code).toBe(0);
    expect(calls).not.toContain('pull');
  });
});
