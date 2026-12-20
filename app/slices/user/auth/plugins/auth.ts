import { restoresSession } from '#auth/domain/sessionRoutes';
import { isSignOutSignal } from '#auth/utils/signOutSignal';

/**
 * Restore the auth session before the first navigation. Runs on the client
 * (the session cookie is only useful in a browser). The middleware waits for
 * `isHydrated` so guarded routes don't redirect prematurely on F5.
 *
 * Not when the app is entered on the share page: a visitor page makes its own
 * requests and no others (CLEAN-239). The route is not resolved yet at plugin
 * time, so the address bar is read. If the person goes on to a console route
 * in the same tab, `auth.global.ts` restores the session then.
 */
export default defineNuxtPlugin({
  name: 'auth-init',
  parallel: false,
  // `auth-di` must provide $authService before init() → refresh() runs here.
  dependsOn: ['api-base-url', 'auth-di'],
  async setup(nuxtApp) {
    if (!import.meta.client) return;
    const authStore = useAuthStore();
    if (restoresSession(window.location.pathname)) await authStore.init();

    // The API is back after an update (RANCH-84). Someone who was working
    // keeps the page: the token is renewed and the page's data asked for
    // again. A page that was opened during the update never learnt whose it
    // is, so it loads again from the start.
    const maintenance = useMaintenanceStore();
    watch(
      () => maintenance.recoveredAt,
      async () => {
        if (!authStore.user) {
          reloadNuxtApp({ force: true });
          return;
        }
        await authStore.ensureFresh();
        await nuxtApp.runWithContext(() => refreshNuxtData());
      },
    );

    // Browsers throttle timers in background tabs, so the proactive refresh
    // can fire late or not at all; catching up when the tab comes back is
    // what keeps a long-open chat from expiring under the person (CLEAN-72).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void authStore.ensureFresh();
    });

    // The person signed out in another tab of this browser (RANCH-79). The
    // tabs share one session cookie, so this one is signed out as well, at
    // once, and goes where the sign-out button would have taken it. A tab
    // where nobody is signed in has nothing to do, and a share page is left
    // where it is: a visitor page belongs to the link, not to the account
    // (CLEAN-239).
    window.addEventListener('storage', (event) => {
      if (!isSignOutSignal(event)) return;
      if (!authStore.signedOutElsewhere()) return;
      if (!restoresSession(window.location.pathname)) return;
      void nuxtApp.runWithContext(() => navigateTo(useLocalePath()('/')));
    });
  },
});
