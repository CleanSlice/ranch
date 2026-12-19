import { stripLocale } from '#locale/domain/address';

/**
 * Whether the maintenance screen covers this page (RANCH-84). The landing
 * asks the API nothing, so it stays open during an update: "Home" on the
 * screen is somewhere to go while waiting. The screen and the page behind it
 * (app.vue, which makes it inert) read the same answer.
 */
export function useMaintenanceShown() {
  const maintenance = useMaintenanceStore();
  const route = useRoute();
  return computed(
    () => maintenance.active && stripLocale(route.path).path !== '/',
  );
}
