import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registerSlices } from './registerSlices';
import { LANGUAGE_CODES, localePrefix } from './slices/setup/i18n/locales';
import { clientRouteRules } from './slices/setup/i18n/domain/routes';

// In Docker builds RANCH_VERSION is set via --build-arg. In local `ranch dev`
// it isn't, so fall back to the root package.json version.
function rootRanchVersion(): string {
  if (process.env.RANCH_VERSION) return process.env.RANCH_VERSION;
  try {
    const pkg = JSON.parse(
      readFileSync(resolve(__dirname, '..', 'package.json'), 'utf8'),
    ) as { version?: string };
    return pkg.version ?? 'dev';
  } catch {
    return 'dev';
  }
}

export default defineNuxtConfig({
  devtools: { enabled: false },
  extends: [...registerSlices()],
  // The public pages (landing, install guide) and the sign-in pages arrive as
  // complete documents, so a crawler and a link preview read them without
  // running scripts (RANCH-46). The console behind the sign-in and the share
  // page stay rendered in the browser, by `routeRules` below: their server
  // does not see the session, and nothing behind the sign-in is indexed.
  ssr: true,
  future: {
    compatibilityVersion: 4,
  },
  runtimeConfig: {
    public: {
      ranchVersion: rootRanchVersion(),
      // Which error-tracking project this console reports to (CLEAN-218).
      // The destination itself is `sentryDsn`, in the `setup/sentry` slice.
      sentryProject: 'app',
      // Prod (k8s) sets NUXT_PUBLIC_API_URL, which Nuxt's runtimeConfig env
      // override picks up automatically. Local `ranch dev` only sets plain
      // API_URL (see app/.env) — without this fallback, apiUrl stays ''
      // and the axios client resolves requests against its own origin
      // instead of the api.
      apiUrl: process.env.API_URL || '',
      // Where this console is published, when that is not the host it is
      // reached on — share links carry it. Normally left empty: the share
      // slice falls back to the address bar, which is right almost
      // everywhere. Set NUXT_PUBLIC_APP_URL for an install that answers on
      // more than one hostname (CLEAN-110). Same variable the admin console
      // reads, so one value configures both (CLEAN-111).
      appUrl: process.env.APP_URL || '',
      // Which approved RANCH logo the landing shows: `orbit` (the copper
      // R-bubble lockup, the default) or `agent-hub` (the SVG arch mark). Set
      // NUXT_PUBLIC_BRAND_VARIANT; `?brand=agent-hub` previews the other one.
      brandVariant: process.env.NUXT_PUBLIC_BRAND_VARIANT || 'orbit',
    },
  },
  app: {
    head: {
      // The console, the landing and the gate are all dark. The console is
      // rendered in the browser: the shell the server sends is painted before
      // any of our JavaScript runs, and without the class it was painted in
      // the light theme, white, and then flipped to dark when the layout
      // mounted.
      // The class puts the dark tokens in force from the first byte; the
      // inline background covers the moment before the stylesheets arrive.
      htmlAttrs: {
        class: 'dark',
        style: 'background-color:#0c0910;color-scheme:dark',
      },
      meta: [
        { name: 'color-scheme', content: 'dark' },
        { name: 'theme-color', content: '#0c0910' },
      ],
      // The icons, the manifest and the rest of what a crawler reads live in
      // the `seo` slice.
    },
  },
  routeRules: {
    // The console and the share page, in every language, render in the
    // browser; which pages those are is the route manifest's call.
    ...clientRouteRules(LANGUAGE_CODES.map(localePrefix)),
    // The consent page of the browser sign-in (RANCH-123) is never shown
    // inside another site's frame: a page that could draw over it would get
    // a person to press "Allow" without seeing what they allow. A pattern
    // of its own, so that it adds to the page's rule above and replaces none.
    ...Object.fromEntries(
      LANGUAGE_CODES.map(localePrefix).map((prefix) => [
        `${prefix}/connect/**`,
        {
          headers: {
            'Content-Security-Policy': "frame-ancestors 'none'",
            'X-Frame-Options': 'DENY',
          },
        },
      ]),
    ),
    '/**': {
      headers: {
        'Cache-Control': 'no-cache',
        // HTTPS only, for a year, from the first visit on (RANCH-75). A
        // browser ignores the header over plain http, so an install without
        // TLS is not locked out. No includeSubDomains: an install does not
        // speak for the other hosts of its domain.
        'Strict-Transport-Security': 'max-age=31536000',
      },
    },
    '/_nuxt/**': {
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
    },
    // The landing's images, video and fonts, the icons and the link preview
    // (RANCH-75). Their names carry no hash, so not `immutable`: a day before
    // the browser asks again, and a week more of serving the copy it has
    // while it asks. A file that changes in place reaches everyone within a
    // day; one that must reach them at once gets a new name.
    ...Object.fromEntries(
      [
        '/landing/**',
        '/fonts/**',
        '/favicon.ico',
        '/favicon-48.png',
        '/favicon-96.png',
        '/apple-touch-icon.png',
        '/icon-192.png',
        '/icon-512.png',
        '/icon-maskable-512.png',
        '/logo-512.png',
        '/og-image.jpg',
      ].map((path) => [
        path,
        { headers: { 'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800' } },
      ]),
    ),
  },
  vite: {
    define: {
      __VUE_I18N_FULL_INSTALL__: true,
      __VUE_I18N_LEGACY_API__: false,
      __INTLIFY_PROD_DEVTOOLS__: false,
    },
  },
  modules: ['@nuxt/image'],
  compatibilityDate: '2026-08-14',
});
