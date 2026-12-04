import { defineStore } from 'pinia';

export enum MenuGroupTypes {
  Main = 'main',
  Admin = 'admin',
}

export type IMenuData = {
  id: string;
  group: MenuGroupTypes;
  title: string;
  link: string;
  active: boolean;
  icon: string;
  sortOrder: number;
  /**
   * A short mark beside the title, set by the slice that owns the item when
   * it has something to say about it ("1 of 3"). The menu draws it and does
   * not know what it means.
   */
  badge?: string;
  /** Shown in place of `title` while set; the item keeps its id and link. */
  titleOverride?: string;
};

export const useMenuStore = defineStore('menu', {
  state: () => ({
    sidebar: [] as IMenuData[],
  }),

  getters: {
    getSidebar: (state) => {
      const route = useRoute();
      return [...state.sidebar]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((item) => ({
          ...item,
          active: route?.name?.toString() === item.link,
        }));
    },
  },

  actions: {
    addSidebar(item: IMenuData) {
      const exists = this.sidebar.some(
        (existing) => existing.id === item.id && existing.group === item.group,
      );
      if (!exists) {
        this.sidebar.push(item);
      }
    },

    /**
     * Sets or clears the mark and the title override of one item. `undefined`
     * clears. An item that was never added is left alone: the slice that
     * owns it registers it first.
     */
    patchSidebar(
      id: string,
      group: MenuGroupTypes,
      patch: { badge?: string; titleOverride?: string },
    ) {
      const item = this.sidebar.find(
        (existing) => existing.id === id && existing.group === group,
      );
      if (!item) return;
      item.badge = patch.badge;
      item.titleOverride = patch.titleOverride;
    },
  },
});
