#!/usr/bin/env node
// The consoles' tests resolve `#common/...`, `#agent/...` and the other slice
// aliases through `.nuxt/tsconfig.json`, which `nuxt prepare` writes. A fresh
// clone has no `.nuxt`, so `bun test slices` failed there with "Cannot find
// module '#common/utils/format'", and `ranch dev` refused to start (RANCH-30).
// CI never saw it: its typecheck step runs before the tests and prepares Nuxt.
//
// `pretest` in app/ and admin/ runs this from the package directory. When the
// types are there it does nothing, so a normal test run pays nothing for it.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.cwd();

if (!existsSync(join(dir, '.nuxt', 'tsconfig.json'))) {
  console.log('No .nuxt types yet: running `nuxt prepare` once...');
  // `shell: true` so Windows finds the `.cmd` / `.exe` shim of bun.
  const result = spawnSync('bun', ['x', 'nuxt', 'prepare'], {
    cwd: dir,
    stdio: 'inherit',
    shell: true,
  });
  if (result.status !== 0) {
    console.error('`nuxt prepare` failed; the tests that import slice aliases will not resolve.');
    process.exit(result.status ?? 1);
  }
}
