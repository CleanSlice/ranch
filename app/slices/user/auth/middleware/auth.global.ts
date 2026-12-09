import { matchRoute, stripLocale } from '../../../setup/i18n/domain';
import { restoresSession } from '#auth/domain/sessionRoutes';

/**
 * Who may open which page, in every language. The route manifest
 * (`setup/i18n/domain/routes.ts`) says it once per page:
 *   - `public`: the landing, the install guide, the sign-in pages;
 *   - `signed-in`: agents, chats, templates, the profile (CLEAN-217);
 *   - `visitor`: the share page, where the session is not restored
 *     (CLEAN-239).
 * The language prefix is taken off first (`/ru/agents` is `/agents`,
 * RANCH-46), and every redirect keeps the language the person is in.
 *
 * The auth plugin awaits init() before navigation kicks in, so isHydrated is
 * already true when this runs — except when the app was entered on the share
 * page, where the session is deliberately not restored. init() is a no-op
 * once hydrated, so calling it here only does work on the first navigation
 * from the share page to a console route.
 */
const AUTH_PAGES = new Set(['/login', '/register']);

export default defineNuxtRouteMiddleware(async (to) => {
  if (!import.meta.client) return;

  const authStore = useAuthStore();
  const localePath = useLocalePath();
  if (restoresSession(to.path)) await authStore.init();

  const { path } = stripLocale(to.path);
  const isProtected = matchRoute(path)?.access === 'signed-in';

  if (isProtected && !authStore.isAuthenticated) {
    return navigateTo({
      path: localePath('/login'),
      query: { redirect: to.fullPath },
    });
  }

  if (AUTH_PAGES.has(path) && authStore.isAuthenticated) {
    return navigateTo(localePath('/agents'));
  }
});
