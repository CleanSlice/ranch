import { fileURLToPath } from 'url';
import { dirname } from 'path';

import { LOCALES } from '../i18n/locales';

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineNuxtConfig({
  alias: { '#maintenance': currentDir },
  modules: ['@nuxtjs/i18n'],
  i18n: {
    langDir: 'locales',
    locales: LOCALES,
  },
  imports: {
    dirs: [`${currentDir}/stores`, `${currentDir}/composables`],
  },
});
