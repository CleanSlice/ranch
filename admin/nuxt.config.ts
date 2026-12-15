import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registerSlices } from './registerSlices';

// In Docker builds RANCH_VERSION is set via --build-arg. In local `ranch dev`
// it isn't, so fall back to the root package.json version so the sidebar
// shows the real number instead of the literal "dev".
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
  ssr: false,
  future: {
    compatibilityVersion: 4,
  },
  runtimeConfig: {
    public: {
      ranchVersion: rootRanchVersion(),
      // Which error-tracking project this console reports to (CLEAN-218).
      // The destination itself is `sentryDsn`, in the `setup/sentry` slice.
      sentryProject: 'admin',
      // Prod (k8s) sets NUXT_PUBLIC_API_URL, which Nuxt's runtimeConfig env
      // override picks up automatically. Local `ranch dev` only sets plain
      // API_URL (see admin/.env) — without this fallback, apiUrl stays ''
      // and the axios client resolves requests against its own origin
      // instead of the api.
      apiUrl: process.env.API_URL || '',
      // Where the `app` console lives — share links open its `/share` page.
      // Normally left empty: the share slice works it out from admin's own
      // address (`admin.<domain>` → `<domain>`, localhost → the app's dev
      // port). Set NUXT_PUBLIC_APP_URL only for an install that puts the app
      // somewhere else.
      appUrl: process.env.APP_URL || '',
    },
  },
  app: {
    head: {
      // The admin console is English-only. Without this a browser set to
      // another language offers to translate the page.
      htmlAttrs: { lang: 'en', translate: 'no' },
      // The admin console has no public page: all of it sits behind the
      // login, so none of it belongs in search, on any install (RANCH-37).
      // In the static head, not set by a component: this is an SPA, and a
      // crawler reads the HTML the server sends. No setting, unlike the app
      // console, where the landing is indexable once the install is told its
      // public address (docs/operations/seo.md).
      meta: [{ name: 'robots', content: 'noindex, nofollow' }],
      link: [{ rel: 'icon', type: 'image/png', href: '/favicon.png' }],
    },
  },
  routeRules: {
    // The same answer as a header, for what is not an HTML page.
    '/**': {
      headers: {
        'Cache-Control': 'no-cache',
        'X-Robots-Tag': 'noindex, nofollow',
        // HTTPS only, for a year (RANCH-75); ignored over plain http. The
        // same rule as the app console's.
        'Strict-Transport-Security': 'max-age=31536000',
      },
    },
    '/_nuxt/**': {
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
    },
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
