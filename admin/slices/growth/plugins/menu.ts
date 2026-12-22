import { MenuGroupTypes, useMenuStore } from '#common/stores/menu';

// Growth comes first in the Admin group (Users is 10). The page needs no
// middleware of its own: the admin console admits the Owner and Admins only.
export default defineNuxtPlugin(() => {
  const menu = useMenuStore();

  menu.addSidebar({
    id: 'growth',
    group: MenuGroupTypes.Admin,
    title: 'Growth',
    link: 'growth',
    active: false,
    icon: 'TrendingUp',
    sortOrder: 5,
  });
});
