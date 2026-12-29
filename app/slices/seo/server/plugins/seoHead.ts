import blogEn from '../../../blog/i18n/locales/en.json';
import blogRu from '../../../blog/i18n/locales/ru.json';
import commonEn from '../../../common/i18n/locales/en.json';
import commonRu from '../../../common/i18n/locales/ru.json';
import seoEn from '../../i18n/locales/en.json';
import seoRu from '../../i18n/locales/ru.json';
import type { LanguageCode } from '../../../setup/i18n/locales';
import { stripLocale } from '../../../setup/i18n/domain/address';
import { buildSeoHead, createTranslator, renderSeoHead } from '../../domain/seoHead';
import type { SeoTranslate } from '../../domain/seo.types';

// One translator per shipped language: the address names the language
// (`/ru/install` is Russian, RANCH-46), and what a crawler reads is in it.
const TRANSLATORS: Record<LanguageCode, SeoTranslate> = {
  en: createTranslator({ ...commonEn, ...blogEn, ...seoEn }),
  ru: createTranslator({ ...commonRu, ...blogRu, ...seoRu }),
};

/**
 * Writes the page's head into the HTML the server sends, for every route:
 * the public pages get their title, description, canonical, language versions,
 * link preview and structured data, everything else gets `noindex`.
 *
 * The one writer of these tags. The server-rendered pages (landing, install,
 * sign-in) already carry `lang` and maybe a title from the app's own head;
 * the client-rendered console's shell carries neither. So `lang` and the
 * title are written only where the page has none, and never twice.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:html', (html, { event }) => {
    const config = useRuntimeConfig(event);
    const { language } = stripLocale(event.path);
    const head = buildSeoHead({
      path: event.path,
      siteUrl: String(config.public.siteUrl ?? ''),
      googleSiteVerification: String(config.googleSiteVerification ?? ''),
      bingSiteVerification: String(config.bingSiteVerification ?? ''),
      t: TRANSLATORS[language],
    });

    if (!html.htmlAttrs.some((attrs) => /(^|\s)lang=/.test(attrs))) {
      html.htmlAttrs.push(`lang="${language}"`);
    }
    if (html.head.some((part) => part.includes('<title'))) {
      head.title = undefined;
    }
    html.head.push(renderSeoHead(head));
  });
});
