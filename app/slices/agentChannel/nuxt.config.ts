import { fileURLToPath } from 'url';
import { dirname } from 'path';

import { LOCALES } from '../setup/i18n/locales';

const currentDir = dirname(fileURLToPath(import.meta.url));

// A slice of its own, not a folder of `agent` (RANCH-126): `registerSlices`
// stops at the first `nuxt.config.ts`, and `agent` has one.
export default defineNuxtConfig({
  alias: {
    '#agentChannel': currentDir,
  },
  imports: {
    dirs: [`${currentDir}/stores`],
  },
  modules: ['@nuxtjs/i18n'],
  i18n: {
    langDir: 'locales',
    locales: LOCALES,
  },
});
