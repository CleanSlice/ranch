import type { InternalAxiosRequestConfig } from 'axios';
import { stripLocale } from '../../i18n/domain/address';
import { client } from '../data/repositories/api/client.gen';
import { RANCH_CONSOLE, RANCH_CONSOLE_HEADER } from '../console';

/**
 * A request config the response interceptor may have already re-issued once
 * after a refresh (CLEAN-72). The mark lives on the config so the retried
 * attempt, which carries the same object, is never retried a second time.
 */
interface IRetriableRequestConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

/** The API did not answer, or the edge answered for it (RANCH-84). */
function isApiLost(error: unknown, status: number | undefined): boolean {
  const e = error as { response?: unknown; code?: string } | null;
  if (e?.code === 'ERR_CANCELED') return false;
  if (!e?.response) return true;
  return status === 502 || status === 503 || status === 504;
}

const SHARE_TOKEN_HEADER = 'X-Share-Token';
const AUTH_HEADER = 'Authorization';

// Axios normalises request headers into an `AxiosHeaders` (case-insensitive
// `has` / `set`); a plain object is tolerated so a hand-built config never
// throws here.
function hasHeader(
  headers: InternalAxiosRequestConfig['headers'] | undefined,
  name: string,
): boolean {
  if (!headers) return false;
  if (typeof headers.has === 'function') return headers.has(name);
  const target = name.toLowerCase();
  return Object.entries(headers as Record<string, unknown>).some(
    ([key, value]) => key.toLowerCase() === target && value != null,
  );
}

function setHeader(
  headers: InternalAxiosRequestConfig['headers'],
  name: string,
  value: string,
): void {
  if (typeof headers.set === 'function') headers.set(name, value);
  else (headers as Record<string, unknown>)[name] = value;
}

export default defineNuxtPlugin({
  name: 'api-base-url',
  setup() {
    const runtime = useRuntimeConfig();
    const apiUrl = runtime.public.apiUrl;
    // `withCredentials` is what carries the httpOnly session cookie to
    // `/auth/refresh` and `/auth/logout` (CLEAN-72). Set on the SDK config
    // (spread into every generated call) and on the axios defaults (direct
    // `client.instance` calls such as the attachment upload).
    client.setConfig({
      ...(apiUrl ? { baseURL: apiUrl } : {}),
      withCredentials: true,
    });
    client.instance.defaults.withCredentials = true;
    // Which of the two session cookies on the API host is ours (CLEAN-236).
    client.instance.defaults.headers.common[RANCH_CONSOLE_HEADER] =
      RANCH_CONSOLE;

    // The Ranch Cookies extension reads these off an open console tab: the
    // API to sign in through, and which console's session to renew there
    // (CLEAN-243). The twin of the admin's, with its own console name.
    useHead({
      meta: [
        { name: 'ranch-api-url', content: apiUrl },
        { name: 'ranch-console', content: RANCH_CONSOLE },
      ],
    });

    // The interceptors belong to the browser (RANCH-46). Since the public
    // pages render on the server, this plugin also runs there, once per
    // request, while `client.instance` is one object for the whole server
    // process: interceptors added there would pile up with every page view
    // and read a store outside any request. The server-rendered pages ask the
    // API nothing, so the server needs none.
    if (!import.meta.client) return;

    const nuxtApp = useNuxtApp();
    const getMaintenanceStore = () => useMaintenanceStore(nuxtApp.$pinia);
    getMaintenanceStore().configure(apiUrl);

    // Request: attach the in-memory bearer on every attempt, so a retried
    // request reads the renewed token rather than a captured one. Share-link
    // requests carry `X-Share-Token` with an explicit `Authorization: null`
    // (`#bridle/data/bridle.gateway.ts`); on the API a valid JWT wins over the
    // share headers, so those are left untouched — an owner opening their own
    // link must chat as a visitor.
    client.instance.interceptors.request.use((config) => {
      // On every request, share-link ones included: a header that is only
      // sometimes there is a sign-in that only sometimes renews.
      setHeader(config.headers, RANCH_CONSOLE_HEADER, RANCH_CONSOLE);
      if (hasHeader(config.headers, SHARE_TOKEN_HEADER)) return config;
      const token = useAuthStore().accessToken;
      if (token) setHeader(config.headers, AUTH_HEADER, `Bearer ${token}`);
      return config;
    });

    // Response: a 401 outside the auth flow is either a token that can be
    // renewed (`TOKEN_EXPIRED`, or `TOKEN_INVALID` after a secret rotation —
    // refresh once, retry once, otherwise the session-ended dialog) or a
    // request that never carried one (`TOKEN_MISSING` — logged out). Auth-flow
    // endpoints (/auth/login, /auth/register, /auth/refresh, /auth/me) are
    // excluded: a login 401 is a credential error shown inline on the form,
    // and a refresh 401 is the store's own verdict on the session.
    client.instance.interceptors.response.use(
      (response) => response,
      async (error) => {
        const status = error?.response?.status;
        const url = String(error?.config?.url ?? '');
        const code: unknown = error?.response?.data?.code;
        const config = error?.config as IRetriableRequestConfig | undefined;
        // No answer at all, or a gateway error: ask the edge whether the API
        // is being updated (RANCH-84). Only its marker on `/health` puts the
        // screen up, so the API's own 502/503 and a dropped network do not.
        if (isApiLost(error, status)) void getMaintenanceStore().check();
        // `/share` is a public page with no session of its own: its endpoints
        // answer 403/404, and a stale console token in the same browser must
        // not bounce a visitor to the login form (CLEAN-66). Read lazily, so
        // the router is only touched on the 401s that were already going to
        // consult it two lines below. Both spellings are matched: Nuxt's
        // `trailingSlash` config (and a link pasted as `/share/?token=…`)
        // decides which one the router reports, and a visitor must not be
        // redirected to /login because of a slash. In every language: the
        // Russian share page is `/ru/share` (RANCH-46).
        const onSharePage = () => {
          const { path } = stripLocale(nuxtApp.$router.currentRoute.value.path);
          return path === '/share' || path === '/share/';
        };
        if (
          !import.meta.client ||
          status !== 401 ||
          url.includes('/auth/') ||
          onSharePage() ||
          !config ||
          config._retried === true
        ) {
          return Promise.reject(error);
        }

        if (code === 'TOKEN_EXPIRED' || code === 'TOKEN_INVALID') {
          const ok = await nuxtApp.runWithContext(() => useAuthStore().refresh());
          const token = useAuthStore().accessToken;
          if (ok && token) {
            config._retried = true;
            setHeader(config.headers, AUTH_HEADER, `Bearer ${token}`);
            return client.instance.request(config);
          }
          useAuthStore().endSession(code);
          return Promise.reject(error);
        }

        // `TOKEN_MISSING` (or a 401 with no code): nothing to renew. Only a
        // person who is signed in has a session to end; for an anonymous
        // visitor (the landing page, /login itself) the 401 is the call's own
        // answer, and logging them out of nothing just bounced the landing
        // page to /login in a loop once every route needed a token.
        if (!useAuthStore().user) return Promise.reject(error);
        await nuxtApp.runWithContext(() => {
          void useAuthStore().logout();
          const { path } = stripLocale(nuxtApp.$router.currentRoute.value.path);
          if (path !== '/login') {
            return navigateTo(useLocalePath()('/login'));
          }
        });
        return Promise.reject(error);
      },
    );
  },
});
