import { Marked } from 'marked';

export interface IArticleHeading {
  id: string;
  text: string;
}

export interface IRenderedArticle {
  html: string;
  /** The sections, for the list of contents. */
  headings: IArticleHeading[];
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** `CPU requests: from 2 CPU` becomes `cpu-requests-from-2-cpu`, in any alphabet. */
const headingId = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');

/**
 * An article's Markdown as HTML. The input is a file of this repository, read
 * in review like code, so its HTML is not sanitized: never hand this function
 * a text that came from outside.
 */
export function renderArticle(markdown: string): IRenderedArticle {
  const headings: IArticleHeading[] = [];
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        if (depth !== 2) return `<h${depth}>${inner}</h${depth}>\n`;
        const plain = text.replace(/[`*]/g, '');
        const base = headingId(plain);
        const same = headings.filter((h) => h.id === base || h.id.startsWith(`${base}--`)).length;
        const id = same ? `${base}--${same + 1}` : base;
        headings.push({ id, text: plain });
        return `<h2 id="${id}">${inner}</h2>\n`;
      },
      // Focusable, because a long line scrolls and a keyboard has to reach it.
      code({ text, lang }) {
        return `<pre tabindex="0" data-lang="${escapeHtml(lang ?? '')}"><code>${escapeHtml(text)}</code></pre>\n`;
      },
      link({ href, tokens }) {
        const outside = /^https?:/.test(href) ? ' target="_blank" rel="noopener"' : '';
        return `<a href="${escapeHtml(href)}"${outside}>${this.parser.parseInline(tokens)}</a>`;
      },
    },
  });
  return { html: marked.parse(markdown, { async: false }), headings };
}
