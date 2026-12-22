import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Product analytics (RANCH-56, spec 047) is off until an install sets its own
 * destination at run time. That only holds while nothing in this repository,
 * and so nothing in the published image, names one: a fork or a second
 * install that pulls the image would otherwise report its users to us.
 *
 * Three guards: no analytics project key is committed; no manifest gives the
 * analytics host a literal value; the embed code the landing writes for other
 * people's sites carries no analytics at all.
 */
const root = resolve(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

const TEXT = /\.(ts|tsx|js|mjs|cjs|vue|json|ya?ml|md|mdc|sh|env|example|template|toml|tf|txt)$|(^|\/)(Dockerfile|Makefile)$/;

/**
 * What git tracks and what is about to be added, which is what can reach the
 * image. Walking the disk instead reads every dependency and build output and
 * takes longer than a test may.
 */
function files(): string[] {
  const res = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return res.stdout.split('\n').filter(Boolean);
}

let cache: Array<{ path: string; text: string }> | null = null;

function textFiles(): Array<{ path: string; text: string }> {
  if (cache) return cache;
  const out: Array<{ path: string; text: string }> = [];
  for (const path of files()) {
    const name = path.split('/').pop() ?? '';
    // Local, gitignored files hold real values by design.
    if (name === '.env' || (name.startsWith('.env.') && !name.endsWith('.example'))) continue;
    if (!TEXT.test(path)) continue;
    try {
      out.push({ path, text: read(path) });
    } catch {
      // Unreadable or deleted in the working tree: nothing to check.
    }
  }
  cache = out;
  return out;
}

describe('analytics destinations', () => {
  test('no project key is committed', () => {
    // A project ingest key is `phc_` and a long random tail. A placeholder
    // says `example` so a test or a doc can show the shape.
    const KEY = /phc_[A-Za-z0-9_-]{8,}/g;
    const offenders: string[] = [];
    for (const { path, text } of textFiles()) {
      for (const match of text.match(KEY) ?? []) {
        if (!match.includes('example')) offenders.push(`${path}: ${match.slice(0, 8)}…`);
      }
    }
    expect(offenders).toEqual([]);
    // This test reads every file of the repository first (the others reuse
    // it); on a cold disk cache that took over bun's default 5 s once.
  }, 30_000);

  test('no manifest gives the analytics host a value', () => {
    const offenders: string[] = [];
    for (const { path, text } of textFiles()) {
      if (!/\.ya?ml$/.test(path)) continue;
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        if (!line.includes('NUXT_PUBLIC_ANALYTICS_')) return;
        // The value comes from a secret (`valueFrom`), never written out.
        const next = lines.slice(i + 1, i + 3).join('\n');
        if (/^\s*value:/m.test(next) || /value:\s*\S/.test(line)) offenders.push(`${path}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  test('the embed code for other sites carries no analytics', () => {
    const snippet = read('app/slices/common/utils/embedSnippet.ts').toLowerCase();
    expect(snippet.includes('posthog')).toBe(false);
    expect(snippet.includes('analytics')).toBe(false);
  });
});
