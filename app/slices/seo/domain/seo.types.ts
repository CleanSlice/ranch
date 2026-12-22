/** A page that search engines and link previews are meant to see. */
export interface ISeoPage {
  path: string;
  titleKey: string;
  descriptionKey: string;
  /** Which structured data the page carries. */
  schema: 'product' | 'breadcrumb';
  /** The page's name in a breadcrumb trail; absent on the home page. */
  crumbKey?: string;
}

export type SeoAttrs = Record<string, string>;

/** What a page puts in its `<head>`, before it is written as HTML. */
export interface ISeoHead {
  title?: string;
  meta: SeoAttrs[];
  link: SeoAttrs[];
  jsonLd: Record<string, unknown>[];
}

export type SeoTranslate = (key: string) => string;

export interface ISeoHeadInput {
  /** The request path; a query string and a trailing slash are ignored. */
  path: string;
  /** The address this install is published under; empty when it is not. */
  siteUrl: string;
  /** The install's Search Console ownership code; empty when it has none. */
  googleSiteVerification?: string;
  /** The install's Bing Webmaster Tools ownership code; empty when it has none. */
  bingSiteVerification?: string;
  t: SeoTranslate;
}
