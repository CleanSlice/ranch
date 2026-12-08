import { fileURLToPath } from "url";
import { dirname } from "path";

import { LOCALES } from "../i18n/locales";

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineNuxtConfig({
  alias: {
    "#error": currentDir,
  },
  // The words of the error page (`app/error.vue`): a missing page is a 404
  // with a page of its own since RANCH-46, in the language of its address.
  modules: ["@nuxtjs/i18n"],
  i18n: {
    langDir: "locales",
    locales: LOCALES,
  },
});
