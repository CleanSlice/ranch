import { newAgentEntry } from '#agent/utils/agentCreate';

/**
 * How the New agent button is shown on this page (RANCH-64, FR-006): from
 * the offer, which is asked once per account (`agentOffer` store) when a
 * page with the button is first mounted. An Owner or Admin keeps the button
 * as before and asks nothing. The New agent page asks again on every visit,
 * and a create refreshes it, so the button follows the person's count.
 */
export function useNewAgentEntry() {
  const offerStore = useAgentOfferStore();
  const authStore = useAuthStore();
  const operator = computed(() =>
    authStore.hasRole(UserRoleTypes.Owner, UserRoleTypes.Admin),
  );

  onMounted(() => {
    if (!operator.value) void offerStore.ensure();
  });

  return computed(() => newAgentEntry(offerStore.offer, operator.value));
}
