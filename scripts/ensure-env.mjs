#!/usr/bin/env node
// A fresh clone has no `.env`: the file is gitignored, and until RANCH-30
// nothing created it. Without it the API has no DATABASE_URL and listens on
// 3000, which is the console's port, and both consoles have no API address.
//
// Each package's `predev` runs this from its own directory. It copies
// `.env.example` to `.env` once and never touches a `.env` that exists: the
// example holds local defaults only, and a person's own values win.
import { copyFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * @param {string} dir a package directory
 * @returns {'kept' | 'created' | 'no-example'}
 */
export function ensureEnv(dir) {
  const target = join(dir, '.env');
  if (existsSync(target)) return 'kept';
  const example = join(dir, '.env.example');
  if (!existsSync(example)) return 'no-example';
  copyFileSync(example, target);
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
