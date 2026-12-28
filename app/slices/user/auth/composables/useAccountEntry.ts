/**
 * Where a guest of the landing gets an account, and the words for it: sign-up
 * where registration is open, else sign-in (RANCH-117).
 *
 * Sign-in until the answer arrives and when there is none: that page exists on
 * every installation. Asked in the browser, once per page load, whichever of
 * the landing's two places is mounted first. `useState` and not
 * `useAsyncData`: signing out clears the latter, while the landing stays open
 * and becomes a guest's page.
 */
export function useAccountEntry() {
  const open = useState<boolean>('account-entry-open', () => false);
  const asked = useState<boolean>('account-entry-asked', () => false);
  const { refresh } = useRegistrationEnabled();

  onMounted(async () => {
    if (asked.value) return;
    asked.value = true;
    open.value = await refresh();
  });

  return {
    /** Without a language, for `NuxtLinkLocale`. */
    to: computed(() => (open.value ? '/register' : '/login')),
    labelKey: computed(() => (open.value ? 'hero.cta_signup' : 'auth.sign_in')),
  };
}
