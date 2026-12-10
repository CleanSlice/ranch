import { fileURLToPath } from 'url';
import { dirname } from 'path';

import { LOCALES } from '../setup/i18n/locales';

const currentDir = dirname(fileURLToPath(import.meta.url));

// What search engines and link previews see: the head of the public pages,
// `noindex` for the rest, robots.txt, the sitemap and the icon set.
//
// The console is an SPA, and a crawler that previews a link runs no
// JavaScript. So the head is written by the server into the page it sends
// (`server/plugins/seoHead.ts`), not by a component. It is written per
// request and not prerendered at build time, because the same page carries
// the runtime settings (the API address, the error-tracking destination):
// a page baked at build would freeze them.
export default defineNuxtConfig({
  alias: {
    '#seo': currentDir,
  },
  runtimeConfig: {
    // The install's Search Console ownership code: the `content` of the
    // `google-site-verification` tag that Search Console hands out. Written
    // into the public pages of a published install, and nowhere when empty.
    // Set at run time only, with NUXT_GOOGLE_SITE_VERIFICATION, and never
    // from the build environment: a code baked into the image would be served
    // by every install that pulls it, and its holder could claim their
    // addresses. Read by the server only.
    googleSiteVerification: '',
    // The same for Bing Webmaster Tools: the `content` of its `msvalidate.01`
    // tag. Run time only, NUXT_BING_SITE_VERIFICATION, for the same reason.
    bingSiteVerification: '',
    public: {
      // The address this install is published under, for example
      // https://ranch.example.com. Empty, the default, means the install is
      // not advertised: every page is `noindex` and robots.txt keeps crawlers
      // out. Set NUXT_PUBLIC_SITE_URL on the one install that is the public
      // site; a private install runs the same landing and must not be indexed
      // next to it. `SITE_URL` is read for a local run only: the image is
      // built without it, because other installs pull that image as it is.
      siteUrl: process.env.SITE_URL || '',
    },
  },
  app: {
    head: {
      link: [
        // The orbit mark as an .ico (owner's file, CLEAN-215), 16 to 256 px.
        // The PNGs are the mark on the dark tile: search results want a
        // square of 48 px or a multiple of it.
        { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
        { rel: 'icon', type: 'image/png', sizes: '96x96', href: '/favicon-96.png' },
        { rel: 'icon', type: 'image/png', sizes: '48x48', href: '/favicon-48.png' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        { rel: 'manifest', href: '/site.webmanifest' },
      ],
    },
  },
  modules: ['@nuxtjs/i18n'],
  i18n: {
    langDir: 'locales',
    locales: LOCALES,
  },
});
