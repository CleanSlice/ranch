import { MenuGroupTypes, useMenuStore } from '#common/stores/menu';

export default defineNuxtPlugin(() => {
  const menu = useMenuStore();

  menu.addSidebar({
    id: 'mcpConnection',
    group: MenuGroupTypes.Admin,
    title: 'Connect a client',
    link: 'mcp-connections',
    active: false,
    icon: 'Plug',
    // Right after API Keys (12), before Sessions (13).
    sortOrder: 12.5,
  });
});
