/**
 * Fails when a console page waits for something before it is shown (RANCH-40).
 *
 *   bun scripts/async-data-check.ts    no network, CI-safe
 *
 * Both consoles are client-rendered. A component with an `await` at the top
 * level of its `<script setup>` is not put on screen until that promise has
 * resolved: the previous page stays there, and two awaits in a row wait for
 * the sum of both. The admin console took 3 to 5 seconds per page change that
 * way, with every data request awaited.
 *
 * The rule is in docs/state.md, "The first frame": a request is made with
 * `{ lazy: true }` and is never awaited; the page draws from the store. This
 * checks the part of it that can be read off the source, and reads it off the
 * syntax tree, not the text: any top-level `await` in a `<script setup>`. An
 * awaited `useAsyncData` is the usual one, but `await Promise.all([...])`,
 * `await load()` and `await someComposable.ready` hold the page back just the
 * same, and all four were found in admin. An `await` inside a function is not
 * one: it runs when the function is called, not while the page is set up.
 *
 * One thing is let through: `await navigateTo(...)`, which is how a page that
 * only redirects is written. It waits for the next page, not for data.
 *
 * Exceptions live in scripts/async-data-check.allow.json, each with a reason
 * and the task that removes it. An entry for a file that no longer waits for
 * anything is itself a failure, so the list cannot go stale.
 *
 * `scripts/async-data-check.test.ts` runs it over the real tree, which is how
 * `bun run test:scripts` (and so CI) enforces it. The contract is
 * specs/045-admin-fast-navigation/contracts/transition-check.md.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse as parseSfc } from '@vue/compiler-sfc';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWLIST_PATH = join(ROOT, 'scripts', 'async-data-check.allow.json');

export type Finding = {
  /** Repo-relative, forward slashes. */
  file: string;
  /** 1-based; 0 when the finding is about the allow list. */
  line: number;
  /** The offending text, trimmed. */
  found: string;
  /** One sentence: what to do instead. */
  fix: string;
};

export type AllowEntry = {
  file: string;
  reason: string;
  /** The task that removes the entry, e.g. RANCH-42. */
  task: string;
};

export type Result = {
  findings: Finding[];
  /** Files actually read. A pass over zero files is how a wrong path looks. */
  files: number;
  /** Roots that do not exist. */
  missing: string[];
};

const ROOTS = ['admin/slices', 'app/slices'];

const FIX =
  "Do not wait in setup: make the request with useAsyncData(key, fn, { lazy: true }) and draw from the store (docs/state.md, 'The first frame').";

// ------------------------------------------------------------------- scope

export function isChecked(path: string): boolean {
  const file = path.replace(/\\/g, '/');
  return ROOTS.some((root) => file.startsWith(`${root}/`)) && file.endsWith('.vue');
}

// ---------------------------------------------------------------- the rule

/** `await navigateTo(...)`: a redirect, which waits for a page and not for data. */
function isRedirect(node: ts.AwaitExpression): boolean {
  const awaited = node.expression;
  return (
    ts.isCallExpression(awaited) &&
    ts.isIdentifier(awaited.expression) &&
    awaited.expression.text === 'navigateTo'
  );
}

export function checkSource(file: string, content: string): Finding[] {
  const path = file.replace(/\\/g, '/');
  const setup = parseSfc(content, { filename: path }).descriptor.scriptSetup;
  if (!setup) return [];

  const source = ts.createSourceFile('setup.ts', setup.content, ts.ScriptTarget.Latest, true);
  // The block starts on the line of its opening tag; the tree counts from 0.
  const lineOf = (node: ts.Node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + setup.loc.start.line;

  const lines = new Set<number>();
  const visit = (node: ts.Node): void => {
    // Whatever is inside a function runs when it is called, not during setup.
    if (ts.isFunctionLike(node)) return;
    if (ts.isAwaitExpression(node) && !isRedirect(node)) lines.add(lineOf(node));
    if (ts.isForOfStatement(node) && node.awaitModifier) lines.add(lineOf(node));
    ts.forEachChild(node, visit);
  };
  visit(source);

  const text = content.split('\n');
  return [...lines]
    .sort((a, b) => a - b)
    .map((line) => ({ file: path, line, found: (text[line - 1] ?? '').trim(), fix: FIX }));
}

// ---------------------------------------------------------- the allow list

export function applyAllowlist(findings: Finding[], allow: AllowEntry[]): Finding[] {
  const excused = new Set(allow.map((entry) => entry.file));
  return findings.filter((finding) => !excused.has(finding.file));
}

/** Faults of the list itself: an entry that says too little, or excuses nothing. */
export function checkAllowlist(
  allow: AllowEntry[],
  findings: Finding[],
  exists: (file: string) => boolean,
): Finding[] {
  const waiting = new Set(findings.map((finding) => finding.file));
  const faults: Finding[] = [];
  const fault = (file: string, found: string, fix: string) =>
    faults.push({ file: file || 'scripts/async-data-check.allow.json', line: 0, found, fix });

  for (const entry of allow) {
    if (!entry.file || !entry.reason?.trim() || !entry.task?.trim()) {
      fault(
        entry.file,
        'allow-list entry without a file, a reason or a task',
        'Give every entry all three: the file, why it is allowed to wait, and the task that removes it.',
      );
      continue;
    }
    if (!exists(entry.file)) {
      fault(entry.file, 'allow-list entry for a file that does not exist', 'Remove the entry.');
      continue;
    }
    if (!waiting.has(entry.file)) {
      fault(
        entry.file,
        'allow-list entry for a file that waits for nothing',
        'Remove the entry: the debt it records is paid.',
      );
    }
  }
  return faults;
}

// -------------------------------------------------------------------- run

function walk(root: string, dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(root, full, out);
      continue;
    }
    const rel = full.slice(root.length + 1).replace(/\\/g, '/');
    if (isChecked(rel)) out.push(rel);
  }
}

export function run(root: string, allow: AllowEntry[]): Result {
  const files: string[] = [];
  const missing: string[] = [];
  for (const scope of ROOTS) {
    const dir = join(root, scope);
    if (!existsSync(dir)) {
      missing.push(scope);
      continue;
    }
    walk(root, dir, files);
  }

  const all: Finding[] = [];
  for (const file of files) {
    all.push(...checkSource(file, readFileSync(join(root, file), 'utf8')));
  }

  const findings = [
    ...applyAllowlist(all, allow),
    ...checkAllowlist(allow, all, (file) => existsSync(join(root, file))),
  ];
  return { findings, files: files.length, missing };
}

export function exitCode(result: Result): 0 | 1 | 2 {
  if (result.files === 0 || result.missing.length > 0) return 2;
  return result.findings.length > 0 ? 1 : 0;
}

export function render(result: Result): string {
  const out: string[] = [];
  for (const scope of result.missing) out.push(`missing: ${scope}`);
  for (const finding of result.findings) {
    out.push(`${finding.file}${finding.line ? `:${finding.line}` : ''}`);
    out.push(`  ${finding.found}`);
    out.push(`  -> ${finding.fix}`);
  }
  out.push(
    `async-data-check: ${result.files} files, ${result.findings.length} finding${
      result.findings.length === 1 ? '' : 's'
    }`,
  );
  return out.join('\n');
}

if (import.meta.main) {
  const allow = existsSync(ALLOWLIST_PATH)
    ? (JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8')) as AllowEntry[])
    : [];
  const result = run(ROOT, allow);
  console.log(render(result));
  process.exit(exitCode(result));
}
