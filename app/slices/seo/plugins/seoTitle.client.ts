import { stripLocale } from '../../setup/i18n/domain/address';
import { findSeoPage, seoText } from '../domain/seoPages';

/**
 * The tab title and the document language follow the page's language while
 * the person moves around the app and switches language. The server already
 * wrote both for the address it sent (`server/plugins/seoHead.ts`), which is
 * what a crawler reads.
 *
 * In the browser only (RANCH-46): with the public pages rendered on the
 * server, a universal head here would write a second `<title>` and a second
 * `lang` into the page the server sends.
 *
 * Everything else in the head stays as the server wrote it: nobody but a
 * crawler reads a description or a link preview, and a crawler loads each
 * address afresh.
 */
export default defineNuxtPlugin({
  name: 'seo-title',
  dependsOn: ['i18n:plugin'],
  setup(nuxtApp) {
    const i18n = nuxtApp.$i18n;
    const route = nuxtApp.$router.currentRoute;
    useHead({
      htmlAttrs: { lang: () => i18n.locale.value },
      // A page or a layout that sets its own title is registered later and
      // wins; this is the title of the public pages and the fallback.
      title: () => {
        const page = findSeoPage(stripLocale(route.value.path).path);
        const t = (key: string) => i18n.t(key);
        return page ? seoText(page, i18n.locale.value, t).title : t('app_name');
      },
    });
  },
});
