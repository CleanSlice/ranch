import { MenuGroupTypes, useMenuStore } from '#common/stores/menu';

export default defineNuxtPlugin(() => {
  const menu = useMenuStore();

  menu.addSidebar({
    id: 'rancher',
    group: MenuGroupTypes.Main,
    title: 'Rancher',
    link: 'rancher',
    active: false,
    icon: 'Shield',
    sortOrder: 5,
  });

  // While first-run setup is unfinished the entry says so, with the count,
  // from every page (RANCH-31). The count is the store's: it changes the
  // moment a step is done, with no reload, and the entry is plain "Rancher"
  // again when setup is finished or when nothing is known.
  if (!import.meta.client) return;
  const rancherStore = useRancherStore();
  const authStore = useAuthStore();

  watch(
    () => [rancherStore.status !== null, rancherStore.finished, rancherStore.doneCount] as const,
    ([known, finished, done]) => {
      const unfinished = known && !finished;
      menu.patchSidebar('rancher', MenuGroupTypes.Main, {
        titleOverride: unfinished ? 'Finish setup' : undefined,
        badge: unfinished ? `${done} of ${rancherStore.stepTotal}` : undefined,
      });
    },
    { immediate: true },
  );

  // Asked once per account that can see the entry at all; the status route
  // is for Owner and Admin. A failed request leaves the entry as it was.
  watch(
    () => (authStore.hasAdminAccess ? (authStore.user?.id ?? null) : null),
    (id, before) => {
      if (before && id !== before) rancherStore.resetForAccount();
      if (id) void rancherStore.ensureStatus().catch(() => undefined);
    },
    { immediate: true },
  );
});
