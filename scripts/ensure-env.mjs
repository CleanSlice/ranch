#!/usr/bin/env node
// A fresh clone has no `.env`: the file is gitignored, and until RANCH-30
// nothing created it. Without it the API has no DATABASE_URL and listens on
// 3000, which is the console's port, and both consoles have no API address.
//
// Each package's `predev` runs this from its own directory. It writes `.env`
// from `.env.example` once and never touches a `.env` that exists: the
// example holds local defaults only, and a person's own values win.
//
// One line is not copied (RANCH-79). The example's `JWT_SECRET` is printed in
// a public repository, so the new `.env` gets a generated one instead. The
// local browser pool reads the same file (`api/docker-compose.yml` takes
// `JWT_SECRET` from `api/.env`), so the links the API signs still open.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// An assignment at the start of a line: not a comment, not another name.
const SIGNING_SECRET_LINE = /^JWT_SECRET=.*$/m;

/**
 * @param {string} dir a package directory
 * @returns {'kept' | 'created' | 'no-example'}
 */
export function ensureEnv(dir) {
  const target = join(dir, '.env');
  if (existsSync(target)) return 'kept';
  const example = join(dir, '.env.example');
  if (!existsSync(example)) return 'no-example';
  const text = readFileSync(example, 'utf8');
  // `.` stops before a line break of either kind, so the ending is kept. A
  // function, so nothing in the secret is read as a replacement pattern.
  const secret = randomBytes(32).toString('hex');
  writeFileSync(
    target,
    text.replace(SIGNING_SECRET_LINE, () => `JWT_SECRET=${secret}`),
  );
  return 'created';
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  const dir = process.cwd();
  const outcome = ensureEnv(dir);
  if (outcome === 'created') {
    console.log(`Created ${join(dir, '.env')} from .env.example (local defaults).`);
  } else if (outcome === 'no-example') {
    console.warn(`No .env and no .env.example in ${dir}: starting without one.`);
  }
}
