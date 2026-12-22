// Compression of what the console sends (RANCH-75).
//
// Files are compressed once, at build time: Nitro writes a `.br` and a `.gz`
// next to every script, stylesheet and other text file it serves from `/_nuxt`
// and `public/`, and answers with the one the browser asks for. Images, video
// and fonts are skipped, they are compressed already.
//
// Pages are rendered per request, so they are compressed per request, by
// `server/plugins/compression.ts`.
//
// The same slice, file for file, in `admin` and `app`.
export default defineNuxtConfig({
  nitro: {
    compressPublicAssets: { gzip: true, brotli: true },
  },
});
