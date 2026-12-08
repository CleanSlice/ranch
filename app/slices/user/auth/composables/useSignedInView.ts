/**
 * Whether a server-rendered page should show its signed-in variant
 * (RANCH-46).
 *
 * The landing and the sign-in pages are rendered on the server, which never
 * sees the session: the session cookie is httpOnly on the API host. So the
 * server always renders the signed-out variant, and the browser's first
 * render has to match it, even though the auth plugin has already restored
 * the session by then. This turns true only once the component is mounted,
 * after hydration, so the two agree and the signed-in buttons swap in a
 * moment later instead of breaking hydration.
 *
 * Pages rendered only in the browser can keep reading
 * `useAuthStore().isAuthenticated` directly.
 */
export function useSignedInView() {
  const authStore = useAuthStore();
  const mounted = ref(false);
  onMounted(() => {
    mounted.value = true;
  });
  return computed(() => mounted.value && authStore.isAuthenticated);
}
