import commonMessages from '../../../common/i18n/locales/en.json';
import seoMessages from '../../i18n/locales/en.json';
import { buildSeoHead, createTranslator, renderSeoHead } from '../../domain/seoHead';

// English, whatever the visitor's language: a crawler sends no language, the
// page has one address for both, and English is the source the rest is
// translated from. The tab title follows the visitor once the app is up
// (`plugins/seoTitle.ts`).
const t = createTranslator({ ...commonMessages, ...seoMessages });

/**
 * Writes the page's head into the HTML the server sends, for every route:
 * the public pages get their title, description, link preview and structured
 * data, everything else gets `noindex`. Runs on the same render that builds
 * the SPA shell, so nothing here waits for the browser.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:html', (html, { event }) => {
    const config = useRuntimeConfig(event);
    const head = buildSeoHead({
      path: event.path,
      siteUrl: String(config.public.siteUrl ?? ''),
      googleSiteVerification: String(config.googleSiteVerification ?? ''),
      t,
    });
    html.htmlAttrs.push('lang="en"');
    html.head.push(renderSeoHead(head));
  });
});
