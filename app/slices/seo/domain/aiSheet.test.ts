import { describe, expect, test } from 'bun:test';
import { AGENT_GUIDE_URL, installCommand, localAddresses } from '../../common/utils/installSetup';
import { buildAiSheet, buildLlmsTxt } from './aiSheet';
import { buildSeoHead, createTranslator } from './seoHead';

const SITE = 'https://ranch.example.com';

describe('aiSheet', () => {
  test('an install with no published address has neither document', () => {
    expect(buildAiSheet('')).toBe(null);
    expect(buildLlmsTxt('')).toBe(null);
    expect(buildAiSheet('not an address')).toBe(null);
  });

  test('the install steps are the ones the install guide shows', () => {
    const sheet = buildAiSheet(SITE)!;
    expect(sheet.includes(installCommand('bun'))).toBe(true);
    expect(sheet.includes(installCommand('npm'))).toBe(true);
    for (const address of localAddresses()) {
      expect(sheet.includes(address.url)).toBe(true);
    }
    expect(sheet.includes(AGENT_GUIDE_URL)).toBe(true);
  });

  test('the page names the home page as canonical and the index as its source', () => {
    const sheet = buildAiSheet(`${SITE}/`)!;
    expect(sheet.startsWith('---\n')).toBe(true);
    expect(sheet.includes(`canonical: "${SITE}/"`)).toBe(true);
    expect(sheet.includes(`source-index: "${SITE}/llms.txt"`)).toBe(true);
  });

  test('the index follows llmstxt.org: a title, a summary, then sections of links', () => {
    const lines = buildLlmsTxt(SITE)!.split('\n');
    expect(lines[0]).toBe('# Ranch');
    expect(lines[2]!.startsWith('> ')).toBe(true);
    expect(lines.includes('## Docs')).toBe(true);
    expect(lines.includes(`- [Ranch for AI assistants](${SITE}/ai.md): what Ranch is, when to use it, how to install it, how an agent can act on it`)).toBe(true);
  });

  test('every link in both documents is absolute', () => {
    for (const text of [buildAiSheet(SITE)!, buildLlmsTxt(SITE)!]) {
      for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) {
        expect(/^https:\/\//.test(href!)).toBe(true);
      }
    }
  });

  test('only the home page names the Markdown version in its head', () => {
    const t = createTranslator({});
    const isMarkdown = (link: Record<string, string>) => link.type === 'text/markdown';
    expect(buildSeoHead({ path: '/', siteUrl: SITE, t }).link.some(isMarkdown)).toBe(true);
    expect(buildSeoHead({ path: '/install', siteUrl: SITE, t }).link.some(isMarkdown)).toBe(false);
    expect(buildSeoHead({ path: '/', siteUrl: '', t }).link.some(isMarkdown)).toBe(false);
  });
});
