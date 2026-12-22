import { isSignOutSignal } from '#auth/utils/signOutSignal';

export default defineNuxtPlugin({
  name: 'auth-init',
  parallel: false,
  // `auth-di` must provide $authService before hydrate() → refresh() runs
  // here; `api-base-url` must have set `withCredentials` so the session
  // cookie travels with that first call.
  dependsOn: ['api-base-url', 'auth-di'],
  async setup(nuxtApp) {
    const authStore = useAuthStore();
    await authStore.hydrate();

    // A tab hidden past the renewal timer wakes up with a stale token:
    // renew on return (no-op when the token is still comfortably valid).
    if (import.meta.client) {
      // The API is back after an update (RANCH-84). Someone who was working
      // keeps the page: the token is renewed and the page's data asked for
      // again. A page that was opened during the update never learnt whose
      // it is, so it loads again from the start.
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

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void authStore.ensureFresh();
      });

      // The person signed out in another tab of this browser (RANCH-79). The
      // tabs share one session cookie, so this one is signed out as well, at
      // once, and goes where the sign-out button would have taken it. A tab
      // where nobody is signed in (the login page) has nothing to do.
      window.addEventListener('storage', (event) => {
        if (!isSignOutSignal(event)) return;
        if (!authStore.signedOutElsewhere()) return;
        void nuxtApp.runWithContext(() => navigateTo('/login'));
      });
    }
  },
});
