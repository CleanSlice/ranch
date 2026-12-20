// Signing out in one tab signs the other tabs of the browser out (RANCH-79,
// A31). The tabs share one session cookie, so after a sign-out in one of
// them the others hold a page of somebody who has left: it stayed on screen
// until its next request failed. The tab that signs out now says so through
// localStorage, and the others drop what they hold at once.
//
// The store runs here as it is; what Nuxt would import for it is put in
// place first. Twin of admin's `auth.signOut.test.ts`.

import { describe, expect, test } from 'bun:test';
import { createPinia, defineStore, setActivePinia } from 'pinia';
import { computed, markRaw, ref } from 'vue';

const USER = {
  id: 'user-ada',
  name: 'Ada',
  email: 'ada@example.com',
  role: 'Owner',
  status: 'active',
};

const calls = { logout: 0, refresh: 0 };
const service = {
  login: async () => ({ accessToken: 'token-1', user: USER, expiresIn: 900 }),
  register: async () => ({ accessToken: 'token-1', user: USER, expiresIn: 900 }),
  refresh: async () => {
    calls.refresh += 1;
    return { accessToken: 'token-2', user: USER, expiresIn: 900 };
  },
  logout: async () => {
    calls.logout += 1;
  },
  me: async () => USER,
};

/** The browser's storage, and every write made to it, in order. */
const stored = new Map<string, string>();
const writes: string[] = [];
const localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => {
    writes.push(`set ${key}`);
    stored.set(key, value);
  },
  removeItem: (key: string) => {
    writes.push(`remove ${key}`);
    stored.delete(key);
  },
};

// What Nuxt imports for the store by itself, the service among it: the
// store asks the Nuxt application for `$authService`.
Object.assign(globalThis, {
  defineStore,
  ref,
  computed,
  markRaw,
  localStorage,
  useNuxtApp: () => ({ $authService: service }),
  useMaintenanceStore: () => ({ check: async () => undefined }),
});

// Other test files put a stand-in in this module's place for the whole run
// (`mock.module` is never undone), so the store itself is asked for under a
// name no stand-in holds.
const theStoreItself = './auth.ts?the-store-itself';
const { useAuthStore } = (await import(theStoreItself)) as typeof import('./auth');
const { SIGN_OUT_SIGNAL_KEY, isSignOutSignal } = await import(
  '../utils/signOutSignal'
);

/** A tab signed in as Ada. */
async function signedIn() {
  stored.clear();
  setActivePinia(createPinia());
  const store = useAuthStore();
  await store.login('ada@example.com', 'a-password');
  writes.length = 0;
  calls.logout = 0;
  calls.refresh = 0;
  return store;
}

describe('the tab the person signs out in', () => {
  test('tells the other tabs, after it has dropped its own session', async () => {
    const store = await signedIn();

    await store.logout();

    expect(writes).toEqual([
      'remove ranch.session',
      `set ${SIGN_OUT_SIGNAL_KEY}`,
      `remove ${SIGN_OUT_SIGNAL_KEY}`,
    ]);
    expect(calls.logout).toBe(1);
  });

  test('leaves nothing of the announcement in storage', async () => {
    const store = await signedIn();

    await store.logout();

    expect([...stored.keys()]).toEqual([]);
  });

  test('does not announce a session that merely ended: the other tabs find that out for themselves', async () => {
    const store = await signedIn();

    store.endSession('TOKEN_INVALID');

    expect(writes).toEqual(['remove ranch.session']);
  });
});

describe('what the other tabs take for a sign-out', () => {
  test('the announcement, and nothing else written to storage', () => {
    const at = String(Date.now());

    expect(isSignOutSignal({ key: SIGN_OUT_SIGNAL_KEY, newValue: at })).toBe(
      true,
    );
    // Its own removal, a moment later.
    expect(isSignOutSignal({ key: SIGN_OUT_SIGNAL_KEY, newValue: null })).toBe(
      false,
    );
    // The session note going away: a renewal failed in that tab. Not a
    // sign-out; this tab asks for itself on its next request.
    expect(isSignOutSignal({ key: 'ranch.session', newValue: null })).toBe(
      false,
    );
    expect(isSignOutSignal({ key: 'ranch.session', newValue: '1' })).toBe(
      false,
    );
    // The whole storage cleared.
    expect(isSignOutSignal({ key: null, newValue: null })).toBe(false);
  });
});

describe('a tab told that the person signed out elsewhere', () => {
  test('holds no token and no person from that moment, and shows no "session ended"', async () => {
    const store = await signedIn();

    expect(store.signedOutElsewhere()).toBe(true);

    expect(store.accessToken).toBe(null);
    expect(store.user).toBe(null);
    expect(store.isAuthenticated).toBe(false);
    expect(store.sessionEnded).toBe(false);
  });

  test('ends nothing on the server: the other tab did, and may have signed in again since', async () => {
    const store = await signedIn();

    store.signedOutElsewhere();

    expect(calls.logout).toBe(0);
  });

  test('leaves the session note alone: it belongs to whoever is signed in now, and announces nothing itself', async () => {
    const store = await signedIn();
    stored.set('ranch.session', '1');

    store.signedOutElsewhere();

    expect(writes).toEqual([]);
    expect(stored.get('ranch.session')).toBe('1');
  });

  test('closes the "session ended" dialog of a tab that was showing it', async () => {
    const store = await signedIn();
    store.endSession('TOKEN_INVALID');

    expect(store.signedOutElsewhere()).toBe(true);

    expect(store.user).toBe(null);
    expect(store.sessionEnded).toBe(false);
    expect(store.sessionEndedCode).toBe(null);
  });

  test('throws away a renewal that was on its way, so it cannot sign the tab back in', async () => {
    const store = await signedIn();

    const renewal = store.refresh();
    store.signedOutElsewhere();

    expect(await renewal).toBe(false);
    expect(store.accessToken).toBe(null);
    expect(store.user).toBe(null);
  });

  test('has nothing to do in a tab where nobody is signed in', () => {
    stored.clear();
    writes.length = 0;
    setActivePinia(createPinia());
    const store = useAuthStore();

    expect(store.signedOutElsewhere()).toBe(false);
    expect(writes).toEqual([]);
  });
});
