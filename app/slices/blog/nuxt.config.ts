import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

import { LOCALES } from '../setup/i18n/locales';

const currentDir = dirname(fileURLToPath(import.meta.url));

// The blog of the public site (RANCH-140): `/blog` and `/blog/<slug>`.
export default defineNuxtConfig({
  alias: {
    '#blog': currentDir,
  },
  // The articles are Markdown files the server renders. They stay out of the
  // browser's bundle, and so does the parser.
  nitro: {
    serverAssets: [{ baseName: 'blog', dir: resolve(currentDir, 'content') }],
  },
  modules: ['@nuxtjs/i18n'],
  i18n: {
    langDir: 'locales',
    locales: LOCALES,
  },
});
