import { findSeoPage } from '../domain/seoPages';

/**
 * The tab title and the document language follow the visitor's language once
 * the app is up. The server wrote both in English (`server/plugins/seoHead.ts`),
 * which is what a crawler reads; a person who reads Russian gets the Russian
 * title here, and it changes with the route and with the language switcher.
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
      title: () => i18n.t(findSeoPage(route.value.path)?.titleKey ?? 'app_name'),
    });
  },
});
