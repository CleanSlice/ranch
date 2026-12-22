import { fileURLToPath } from 'url';
import { dirname } from 'path';

import { LOCALES } from '../setup/i18n/locales';

const currentDir = dirname(fileURLToPath(import.meta.url));

// Product analytics (RANCH-56, spec 047). Off on every install that has not
// set both values below; the decision is in this slice's ADR.md and the
// operator's side in docs/operations/analytics.md.
export default defineNuxtConfig({
  alias: {
    '#analytics': currentDir,
  },
  imports: {
    dirs: [`${currentDir}/composables`],
  },
  modules: ['@nuxtjs/i18n'],
  i18n: {
    langDir: 'locales',
    locales: LOCALES,
  },
  runtimeConfig: {
    public: {
      // Where events go and the analytics project's ingest key. Both are
      // public by necessity (the browser is what sends) and can only write
      // events, never read them. Empty means off. Set at run time with
      // NUXT_PUBLIC_ANALYTICS_HOST / NUXT_PUBLIC_ANALYTICS_KEY on the install's
      // own deployment, never baked into the image: other installs pull it as
      // it is (see app/slices/seo/ADR.md for why that matters).
      analyticsHost: process.env.NUXT_PUBLIC_ANALYTICS_HOST ?? '',
      analyticsKey: process.env.NUXT_PUBLIC_ANALYTICS_KEY ?? '',
    },
  },
});
