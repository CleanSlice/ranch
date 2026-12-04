// Where an Owner lands after signing in to an install that is not set up yet
// (RANCH-31).
//
// Sign-in used to end on the Agents page whatever the install needed, and
// that page said "No agents yet". The three things a first agent needs were
// behind a menu entry that looked like every other one.
//
// This is deliberately narrow. It only acts on the one navigation the login
// page makes when nothing else was asked for: from `/login` to the default
// landing. A page that was asked for before signing in travels as
// `?redirect=` and is honoured by the login page, so it never arrives here as
// `/agents`. Anybody who is not the Owner cannot finish setup and lands as
// before, without a request being made for them. Setup never blocks: this
// does not run when the Owner opens Agents later, by hand or from the menu.
import { isOwnerRole } from '#agent/utils/agentAccess';

const DEFAULT_LANDING = '/agents';

export default defineNuxtRouteMiddleware(async (to, from) => {
  if (!import.meta.client) return;
  if (from.path !== '/login' || to.path !== DEFAULT_LANDING) return;
  if (from.query.redirect) return;

  const authStore = useAuthStore();
  if (!authStore.isAuthenticated || !isOwnerRole(authStore.user?.role)) return;

  const rancherStore = useRancherStore();
  try {
    const status = await rancherStore.ensureStatus();
    // An answer that says setup is unfinished; no answer changes nothing.
    if (status && !rancherStore.finished) return navigateTo('/rancher');
  } catch {
    // The status could not be read: land where sign-in always landed.
  }
});
