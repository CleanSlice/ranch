import { fileURLToPath } from 'url';
import { dirname } from 'path';

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineNuxtConfig({
  alias: { '#templateAccess': currentDir },
  imports: {
    dirs: [`${currentDir}/stores`],
  },
});
