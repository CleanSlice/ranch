<script setup lang="ts">
import { MenuGroupTypes, useMenuStore } from '#common/stores/menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '#theme/components/ui/sidebar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '#theme/components/ui/dropdown-menu';
import { Button } from '#theme/components/ui/button';
import {
  IconTractor,
  IconTemplate,
  IconBellRinging,
  IconUsers,
  IconBrain,
  IconSparkles,
  IconSettings,
  IconLogout,
  IconDatabase,
  IconShield,
  IconPlug,
  IconUserCircle,
  IconExternalLink,
  IconBrowser,
} from '@tabler/icons-vue';
import { Bot, FlaskConical, KeyRound, MessageSquare, TrendingUp } from 'lucide-vue-next';

const authStore = useAuthStore();
const update = useRanchUpdate();
const upgradeDialogOpen = ref(false);
// The update badge is chrome, not content: it waits for the page to go quiet
// rather than joining the opening rush (CLEAN-233). `check` reads its own
// one-hour cache, so this is usually no request at all.
onMounted(() => {
  if (typeof window === 'undefined') return;
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => void update.check(), { timeout: 5000 });
    return;
  }
  window.setTimeout(() => void update.check(), 2000);
});

async function onLogout() {
  authStore.logout();
  await navigateTo('/login');
}

const menu = useMenuStore();

const iconMap: Record<string, unknown> = {
  Bot,
  BellRinging: IconBellRinging,
  LayoutTemplate: IconTemplate,
  Template: IconTemplate,
  Users: IconUsers,
  Brain: IconBrain,
  Sparkles: IconSparkles,
  Settings: IconSettings,
  Database: IconDatabase,
  Shield: IconShield,
  Plug: IconPlug,
  FlaskConical,
  KeyRound,
  MessageSquare,
  Browser: IconBrowser,
  TrendingUp,
};

const groups = [
  { key: MenuGroupTypes.Main, label: 'Workspace' },
  { key: MenuGroupTypes.Admin, label: 'Admin' },
];

// The assistant entry: "Rancher" in the list and the brand link above it both
// lead to the Ranch admin agent. An account whose access lists do not include
// that agent is answered 404 by `GET /agents/admin/current` (CLEAN-231), and
// then neither is offered: the entry is left out and the brand goes to the
// agents. Asked once when the layout appears and once more when another
// account signs in in place; the store keeps the answer, so nothing here
// asks a second time and gets a second 404. Until the answer is in, and when
// the request fails for any other reason, the entry is shown, as it was
// before this was asked.
const ASSISTANT_MENU_ID = 'rancher';
const agentStore = useAgentStore();
const assistantHidden = computed(() => agentStore.adminReach === 'hidden');
const homeLink = computed(() => (assistantHidden.value ? '/agents' : '/rancher'));

onMounted(() => {
  watch(
    () => authStore.user?.id ?? null,
    (id) => {
      if (id) void agentStore.ensureAdminReach();
    },
    { immediate: true },
  );
});

const itemsByGroup = (group: MenuGroupTypes) =>
  menu.getSidebar.filter(
    (item) =>
      item.group === group &&
      !(assistantHidden.value && item.id === ASSISTANT_MENU_ID),
  );
</script>

<template>
  <Sidebar collapsible="icon" variant="inset">
    <SidebarHeader>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton as-child size="lg">
            <NuxtLink :to="homeLink" data-assistant-home>
              <div
                class="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground"
              >
                <IconTractor class="size-4 p-0" />
              </div>
              <div class="flex flex-col">
                <span class="font-semibold text-sm">Ranch</span>
                <span class="text-xs text-muted-foreground">Admin</span>
              </div>
            </NuxtLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarHeader>

    <SidebarContent>
      <SidebarGroup v-for="group in groups" :key="group.key">
        <SidebarGroupLabel>{{ group.label }}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem
              v-for="item in itemsByGroup(group.key)"
              :key="item.id"
            >
              <!-- An item may carry a mark from the slice that owns it
                   (RANCH-31: "Finish setup · 1 of 3"). Collapsed to icons,
                   the mark is a dot on the icon and its text is in the
                   tooltip. -->
              <SidebarMenuButton
                as-child
                :is-active="item.active"
                :tooltip="
                  item.badge
                    ? `${item.titleOverride ?? item.title} · ${item.badge}`
                    : (item.titleOverride ?? item.title)
                "
              >
                <NuxtLink
                  :to="{ name: item.link }"
                  :data-menu-item="item.id"
                  :data-menu-badge="item.badge || undefined"
                >
                  <span class="relative flex shrink-0">
                    <component
                      :is="iconMap[item.icon]"
                      v-if="iconMap[item.icon]"
                      class="size-4"
                    />
                    <span
                      v-if="item.badge"
                      class="absolute -right-1 -top-1 hidden size-2 rounded-full bg-primary ring-2 ring-sidebar group-data-[collapsible=icon]:block"
                      aria-hidden="true"
                    />
                  </span>
                  <span class="truncate">{{ item.titleOverride ?? item.title }}</span>
                  <span
                    v-if="item.badge"
                    class="ml-auto shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-primary tabular-nums group-data-[collapsible=icon]:hidden"
                  >
                    {{ item.badge }}
                  </span>
                </NuxtLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </SidebarContent>

    <SidebarFooter>
      <SidebarMenu>
        <SidebarMenuItem v-if="authStore.user">
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <SidebarMenuButton size="lg" class="cursor-pointer" :tooltip="authStore.user.name ?? authStore.user.email">
                <div class="flex aspect-square size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground text-xs font-semibold">
                  {{ (authStore.user.name ?? '?').charAt(0).toUpperCase() }}
                </div>
                <div class="flex flex-col">
                  <span class="truncate text-sm font-medium">{{ authStore.user.name }}</span>
                  <span class="truncate text-xs text-muted-foreground max-w-42.5">{{ authStore.user.email }}</span>
                </div>
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="right"
              align="end"
              class="min-w-56 rounded-lg"
            >
              <DropdownMenuLabel class="p-0 font-normal">
                <div class="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                  <div class="flex aspect-square size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground text-xs font-semibold">
                    {{ (authStore.user.name ?? '?').charAt(0).toUpperCase() }}
                  </div>
                  <div class="grid flex-1 text-left text-sm leading-tight">
                    <span class="truncate font-medium">{{ authStore.user.name }}</span>
                    <span class="truncate text-xs text-muted-foreground">{{ authStore.user.email }}</span>
                  </div>
                </div>
              </DropdownMenuLabel>
              <DropdownMenuItem as-child class="cursor-pointer">
                <NuxtLink :to="`/users/${authStore.user.id}`">
                  <IconUserCircle />
                  Account
                </NuxtLink>
              </DropdownMenuItem>
              <DropdownMenuItem class="cursor-pointer" @select="onLogout">
                <IconLogout />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
      <div class="flex items-center justify-between gap-2 px-3 pb-1 pt-2 text-[11px] text-muted-foreground group-has-data-[collapsible=icon]/sidebar-wrapper:hidden">
        <span class="truncate">Ranch v{{ update.state.value.current }}</span>
        <Button
          v-if="update.state.value.hasUpdate && update.state.value.latest && update.state.value.releaseUrl"
          size="sm"
          variant="default"
          class="h-6 gap-1 px-2 text-[11px] font-medium"
          :title="`Update to v${update.state.value.latest}`"
          @click="upgradeDialogOpen = true"
        >
          Update v{{ update.state.value.latest }}
          <IconExternalLink class="size-3" />
        </Button>
      </div>
    </SidebarFooter>
    <SidebarRail />
  </Sidebar>

  <UpdateDialog
    v-if="update.state.value.latest && update.state.value.releaseUrl"
    v-model:open="upgradeDialogOpen"
    :current-version="update.state.value.current"
    :latest-version="update.state.value.latest"
    :release-url="update.state.value.releaseUrl"
  />
</template>
