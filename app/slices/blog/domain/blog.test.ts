import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LANGUAGE_CODES } from '../../setup/i18n/locales';
import messages from '../i18n/locales/en.json';
import { BLOG_ARTICLES, articleCover } from './articles';
import { renderArticle } from './render';

const SLICE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (slug: string, language: string) =>
  readFileSync(`${SLICE}/content/${slug}.${language}.md`, 'utf8');

describe('the articles', () => {
  test('each has a text per language, and no file is left without an entry', () => {
    const expected = BLOG_ARTICLES.flatMap((a) => LANGUAGE_CODES.map((l) => `${a.slug}.${l}.md`));
    expect(readdirSync(`${SLICE}/content`).sort()).toEqual(expected.sort());
  });

  test('each has a picture, a named topic and no title inside the text', () => {
    for (const article of BLOG_ARTICLES) {
      expect(existsSync(resolve(SLICE, '../../public', `.${articleCover(article.slug)}`))).toBe(true);
      expect(article.topicKey.replace('blog.', '') in messages.blog).toBe(true);
      for (const language of LANGUAGE_CODES) {
        expect(renderArticle(read(article.slug, language)).html.includes('<h1')).toBe(false);
      }
    }
  });

  test('the newest is first', () => {
    const dates = BLOG_ARTICLES.map((a) => a.publishedAt);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  test('the languages have the same sections and the same code', () => {
    for (const { slug } of BLOG_ARTICLES) {
      const [first, ...others] = LANGUAGE_CODES.map((l) => renderArticle(read(slug, l)));
      const blocks = (html: string) => html.split('<pre').length;
      for (const other of others) {
        expect(other.headings.length).toBe(first!.headings.length);
        expect(blocks(other.html)).toBe(blocks(first!.html));
      }
    }
  });
});

describe('renderArticle', () => {
  test('gives every section its own anchor, in any alphabet', () => {
    const { html, headings } = renderArticle('## Два шага: `удалить`\n\n## Same\n\n## Same\n');
    expect(headings).toEqual([
      { id: 'два-шага-удалить', text: 'Два шага: удалить' },
      { id: 'same', text: 'Same' },
      { id: 'same--2', text: 'Same' },
    ]);
    for (const { id } of headings) expect(html.includes(`<h2 id="${id}">`)).toBe(true);
  });

  test('code is shown as written, and outside links open in a new tab', () => {
    const { html } = renderArticle('```ts\na < b && "c"\n```\n\n[x](https://e.com) [y](/install)');
    expect(html.includes('<code>a &lt; b &amp;&amp; &quot;c&quot;</code>')).toBe(true);
    expect(html.includes('<a href="https://e.com" target="_blank" rel="noopener">x</a>')).toBe(true);
    expect(html.includes('<a href="/install">y</a>')).toBe(true);
  });
});
