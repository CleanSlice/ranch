import { safeRedirect } from '#auth/utils/safeRedirect';

export default defineNuxtRouteMiddleware((to) => {
  if (to.path === '/setup') return;

  const authStore = useAuthStore();
  const isLoginPage = to.path === '/login';
  const isAccessDeniedPage = to.path === '/access-denied';

  if (!authStore.isAuthenticated) {
    if (isLoginPage) return;
    // The API is being updated: the session may well be alive, it just could
    // not be asked. The maintenance screen owns the page until the API is
    // back, and then the console reloads into the session (RANCH-84).
    if (useMaintenanceStore().active) return;
    // The session ended mid-use: the in-place dialog owns the screen and the
    // page must stay where it is, so a stray programmatic navigation is
    // dropped instead of bouncing to /login.
    if (authStore.sessionEnded) return false;
    // The page that was asked for is kept for after signing in (RANCH-31),
    // as the app console does. Without it sign-in always ended on Agents.
    const asked = safeRedirect(to.fullPath);
    return navigateTo(
      asked ? { path: '/login', query: { redirect: asked } } : '/login',
    );
  }

  if (isLoginPage) {
    if (!authStore.hasAdminAccess) return navigateTo('/access-denied');
    return navigateTo(safeRedirect(to.query.redirect) ?? '/agents');
  }

  if (!authStore.hasAdminAccess && !isAccessDeniedPage) {
    return navigateTo('/access-denied');
  }

  if (authStore.hasAdminAccess && isAccessDeniedPage) {
    return navigateTo('/agents');
  }
});
