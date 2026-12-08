/**
 * Fails when an internal address in `app` can lose the language.
 *
 *   bun run route:check    no network, no API key, CI-safe
 *
 * Since RANCH-46 the `app` console's language is in its address: English
 * without a prefix, Russian under `/ru`. A link written as a bare path
 * (`navigateTo('/agents')`, `<NuxtLink to="/agents">`) drops a Russian reader
 * into English. Every internal address goes through the locale helpers
 * instead: `useLocalePath()` in script, `<NuxtLinkLocale>` in templates. This
 * checks where an address is written as a literal, never what it means: "is
 * this link localized" would need understanding; "is a literal path handed
 * straight to the router" is a lookup.
 *
 * Exceptions live in scripts/route-check.allow.json, each with a reason. No
 * inline "ignore next line": an excuse written next to the code it excuses
 * gets copied along with the code.
 *
 * The contract is specs/046-app-ssr-locale-routes/contracts/route-check.md.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse as parseTemplate } from '@vue/compiler-dom';
import { parse as parseSfc } from '@vue/compiler-sfc';

import { withoutComments } from './locale-check';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWLIST_FILE = 'scripts/route-check.allow.json';

export type Rule = 'R1' | 'R2' | 'R3' | 'R4' | 'allowlist';

export type Finding = {
  rule: Rule;
  /** Repo-relative, forward slashes. */
  file: string;
  /** 1-based; 0 when the finding is about a file as a whole. */
  line: number;
  /** The offending text, trimmed. */
  found: string;
  /** One sentence: what to use instead. */
  fix: string;
};

export type AllowEntry = {
  file: string;
  rule: Rule;
  /** Excuse only a finding whose text is exactly this; omit to excuse the file. */
  match?: string;
  reason: string;
};

export type Result = {
  findings: Finding[];
  /** Files actually read; a pass over zero files is how a wrong path looks. */
  files: number;
  /** Roots that do not exist. */
  missing: string[];
};

// ------------------------------------------------------------------- scope

const SLICES = 'app/slices';
const ROOT_FILES = ['app/app.vue', 'app/error.vue'];
const SKIPPED_DIRS = new Set(['node_modules', '.nuxt', '.output', 'dist']);

/**
 * `app` sources that link: not tests, not the generated SDK, and not server
 * code, which answers addresses rather than linking to them.
 */
export function isChecked(path: string): boolean {
  if (!path.startsWith('app/')) return false;
  if (!/\.(ts|vue)$/.test(path)) return false;
  if (/\.(test|spec)\.ts$/.test(path)) return false;
  if (path.includes('/setup/api/data/repositories/')) return false;
  if (/\/server\//.test(path)) return false;
  return true;
}

// ------------------------------------------------------------------- rules

const FIX_SCRIPT = "wrap the address in useLocalePath(): navigateTo(localePath('/…'))";
const FIX_LINK = 'use <NuxtLinkLocale to="/…">, or :to="localePath(\'/…\')"';
const FIX_HREF = 'use <NuxtLinkLocale to="/…"> for a page of the console';

/** A string or template literal whose first character is `/`, but not `//`. */
const LITERAL_PATH = String.raw`(['"\x60])\/(?!\/)`;
const LITERAL_TARGET = String.raw`(?:${LITERAL_PATH}|\{[^}]*?\bpath\s*:\s*${LITERAL_PATH})`;
const SCRIPT_RULES: { rule: Rule; pattern: RegExp; fix: string }[] = [
  {
    rule: 'R1',
    pattern: new RegExp(String.raw`\bnavigateTo\(\s*${LITERAL_TARGET}`, 'g'),
    fix: FIX_SCRIPT,
  },
  {
    rule: 'R2',
    pattern: new RegExp(String.raw`\brouter\.(?:push|replace)\(\s*${LITERAL_TARGET}`, 'g'),
    fix: FIX_SCRIPT,
  },
];

function lineAt(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (src[i] === '\n') line++;
  return line;
}

function lineText(src: string, line: number): string {
  const text = (src.split('\n')[line - 1] ?? '').trim();
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

function checkScript(file: string, src: string): Finding[] {
  const code = withoutComments(src);
  const found: Finding[] = [];
  for (const { rule, pattern, fix } of SCRIPT_RULES) {
    for (const match of code.matchAll(pattern)) {
      const line = lineAt(code, match.index ?? 0);
      found.push({ rule, file, line, found: lineText(src, line), fix });
    }
  }
  return found;
}

const ELEMENT = 1;
const ATTRIBUTE = 6;
const DIRECTIVE = 7;

type TemplateNode = {
  type: number;
  tag?: string;
  name?: string;
  value?: { content: string };
  arg?: { content: string };
  exp?: { content: string };
  loc: { start: { line: number }; source: string };
  props?: TemplateNode[];
  children?: TemplateNode[];
};

/** A bound expression that is, or builds on, a literal page address. */
const BOUND_LITERAL = new RegExp(String.raw`^\s*${LITERAL_TARGET}`);

/** An address of a page, not of a file: no extension in its last segment. */
function isPageAddress(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  const path = value.split(/[?#]/)[0] ?? '';
  return !/\.[A-Za-z0-9]+$/.test(path);
}

function checkTemplate(file: string, src: string): Finding[] {
  const { descriptor } = parseSfc(src, { filename: file, sourceMap: false });
  const template = descriptor.template;
  if (!template?.content.trim()) return [];

  // Lines inside the template block count from 1; the block starts further down.
  const firstLine = template.loc.start.line;
  const found: Finding[] = [];
  const finding = (rule: Rule, node: TemplateNode, fix: string) => {
    const text = node.loc.source.replace(/\s+/g, ' ').trim();
    found.push({
      rule,
      file,
      line: firstLine + node.loc.start.line - 1,
      found: text.length > 120 ? `${text.slice(0, 117)}…` : text,
      fix,
    });
  };

  const visit = (node: TemplateNode) => {
    if (node.type === ELEMENT) {
      const tag = node.tag ?? '';
      const isLink = tag === 'NuxtLink' || tag === 'nuxt-link';
      for (const prop of node.props ?? []) {
        const staticValue = prop.type === ATTRIBUTE ? (prop.value?.content ?? '') : null;
        const bound =
          prop.type === DIRECTIVE && prop.name === 'bind' ? (prop.exp?.content ?? '') : null;
        const attr = prop.type === ATTRIBUTE ? prop.name : prop.arg?.content;

        if (isLink && attr === 'to') {
          if (staticValue !== null && staticValue.startsWith('/')) finding('R3', prop, FIX_LINK);
          if (bound !== null && BOUND_LITERAL.test(bound)) finding('R3', prop, FIX_LINK);
        }
        if (tag === 'a' && attr === 'href' && staticValue !== null && isPageAddress(staticValue)) {
          finding('R4', prop, FIX_HREF);
        }
      }
    }
    for (const child of node.children ?? []) visit(child);
  };

  // Read as a syntax tree, not matched as text. A template the parser
  // stumbles on is the build's problem to report, not this check's.
  const ast = parseTemplate(template.content, {
    comments: false,
    onError: () => {},
  }) as unknown as TemplateNode;
  visit(ast);
  return found;
}

/** Every finding in one file, before the allowlist is applied. */
export function checkSource(file: string, content: string): Finding[] {
  const src = content.replace(/\r\n/g, '\n');
  const found = checkScript(file, src);
  if (file.endsWith('.vue')) found.push(...checkTemplate(file, src));
  return found.sort((a, b) => a.line - b.line);
}

// --------------------------------------------------------------- allowlist

/**
 * Drops what the allowlist excuses, and turns the allowlist's own faults into
 * findings: an entry with no reason, and an entry that excuses nothing.
 */
export function applyAllowlist(findings: Finding[], allow: AllowEntry[]): Finding[] {
  const used = new Set<AllowEntry>();
  const valid = allow.filter((entry) => entry.reason?.trim());

  const left = findings.filter((finding) => {
    const entry = valid.find(
      (e) =>
        e.file === finding.file &&
        e.rule === finding.rule &&
        (e.match === undefined || e.match === finding.found),
    );
    if (entry) used.add(entry);
    return !entry;
  });

  for (const entry of allow) {
    const label = entry.match ? `${entry.rule} "${entry.match}"` : entry.rule;
    if (!entry.reason?.trim()) {
      left.push({
        rule: 'allowlist',
        file: entry.file,
        line: 0,
        found: `exception for ${label} has no reason`,
        fix: `say why in ${ALLOWLIST_FILE}, or remove the entry`,
      });
    } else if (!used.has(entry)) {
      left.push({
        rule: 'allowlist',
        file: entry.file,
        line: 0,
        found: `exception for ${label} excuses nothing (${entry.reason.trim()})`,
        fix: `remove the entry from ${ALLOWLIST_FILE}`,
      });
    }
  }
  return left;
}

// --------------------------------------------------------------------- run

function walk(root: string, dir: string, out: string[]): void {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) walk(root, path, out);
    } else if (isChecked(path)) {
      out.push(path);
    }
  }
}

export function run(root: string, allow: AllowEntry[]): Result {
  const slices = join(root, SLICES);
  if (!existsSync(slices) || !statSync(slices).isDirectory()) {
    return { findings: [], files: 0, missing: [SLICES] };
  }

  const files: string[] = [];
  walk(root, SLICES, files);
  for (const path of ROOT_FILES) if (existsSync(join(root, path))) files.push(path);

  const raw = files
    .sort()
    .flatMap((file) => checkSource(file, readFileSync(join(root, file), 'utf8')));
  return { findings: applyAllowlist(raw, allow), files: files.length, missing: [] };
}

export function exitCode(result: Result): 0 | 1 | 2 {
  // A check that could not run is a failure, never a pass.
  if (result.missing.length || result.files === 0) return 2;
  return result.findings.length ? 1 : 0;
}

// ------------------------------------------------------------------ report

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function render(result: Result): string {
  if (result.missing.length) {
    return `route: could not run — not found: ${result.missing.join(', ')}.`;
  }
  if (result.files === 0) return 'route: could not run — no files were read.';
  const checked = `${plural(result.files, 'file')} checked`;
  if (!result.findings.length) return `route: ${checked}, no findings.`;

  const lines = result.findings.flatMap((f) => [
    `${f.line ? `${f.file}:${f.line}` : f.file}  ${f.rule}  ${f.found}`,
    `  ${f.fix}`,
    '',
  ]);
  const inFiles = new Set(result.findings.map((f) => f.file)).size;
  lines.push(
    `route: ${plural(result.findings.length, 'finding')} in ${plural(inFiles, 'file')}. ${checked}.`,
  );
  return lines.join('\n');
}

// -------------------------------------------------------------------- main

if (import.meta.main) {
  let allow: AllowEntry[];
  try {
    allow = JSON.parse(readFileSync(join(ROOT, ALLOWLIST_FILE), 'utf8')) as AllowEntry[];
  } catch (error) {
    console.error(`route: could not run — ${ALLOWLIST_FILE}: ${(error as Error).message}`);
    process.exit(2);
  }

  const result = run(ROOT, allow);
  const code = exitCode(result);
  (code === 0 ? console.log : console.error)(render(result));
  process.exit(code);
}
