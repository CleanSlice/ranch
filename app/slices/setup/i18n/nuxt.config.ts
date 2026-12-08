import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineNuxtConfig({
  alias: {
    // The language of an address, the route manifest and the address rules
    // (`domain/`), for the slices that need them: auth, seo.
    '#locale': currentDir,
  },
  modules: ['@nuxtjs/i18n'],
  i18n: {
    vueI18n: resolve(currentDir, 'i18n/i18n.config.ts'),
    // The language is in the address (RANCH-46): English, the default, has no
    // prefix, so every address that existed before stays its English address;
    // Russian lives under `/ru`. The same scheme as the team's other public
    // site. `/en/…`, trailing slashes, case and unknown paths are settled by
    // `server/middleware/address.ts` before the module sees the request.
    strategy: 'prefix_except_default',
    defaultLocale: 'en',
    // Only the bare root looks at the visitor: a remembered choice (the
    // cookie the switcher writes), or failing that the browser's language,
    // sends them to `/ru`. Every other address names its language and wins.
    // A crawler sends neither, so it always gets the English landing.
    detectBrowserLanguage: {
      useCookie: true,
      cookieKey: 'i18n_redirected',
      redirectOn: 'root',
    },
  },
});
