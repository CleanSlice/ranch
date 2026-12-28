<script setup lang="ts">
import type { OwnerFilterTypes } from '#agent/utils/agentOwnership';

/**
 * The agents column (RANCH-137): the console's left edge on every signed-in
 * page. The brand, the list of agents (the rail: search, "All / Mine", the
 * rows with their status lines), and at the foot New agent, Connect a client
 * and the account menu — the header across the top lives here now.
 *
 * Folded to avatars by the person's choice or on a medium screen; on a phone
 * it is not a column but the panel the top bar opens (`panel`).
 */
const props = defineProps<{
  /** The phone panel: full width, never folded, closes on a choice. */
  panel?: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

const localePath = useLocalePath();
const route = useRoute();
const { layout, toggle, wide } = useConsoleLayout();

// The same list, the same 30 s poll and the same request key as the
// workspace and the profile (CLEAN-217): one request for all of them.
const { pending, agents } = useAgentFleet();
const newAgent = useNewAgentEntry();

const activeId = computed(() => {
  const id = route.params.id;
  return typeof id === 'string' && id !== 'create' ? id : '';
});

// "All" or "Mine" (CLEAN-259): view state, transient like the search.
const ownerFilter = ref<OwnerFilterTypes>('all');

const collapsed = computed(() => !props.panel && (layout.value.agents || !wide.value));

function onSelect(id: string) {
  emit('close');
  if (id === activeId.value) return;
  void navigateTo(localePath(`/agents/${id}`));
}

// ⌘K / Ctrl+K: the agent search on screen. A folded column has none, so it
// unfolds first; on a phone the panel opens.
const consoleLayout = useConsoleLayout();
async function onGlobalKeydown(event: KeyboardEvent) {
  if (props.panel) return;
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
  event.preventDefault();
  if (!consoleLayout.desktop.value) {
    consoleLayout.panel.value = 'agents';
  } else if (layout.value.agents) {
    toggle('agents');
  }
  await nextTick();
  const input = [...document.querySelectorAll<HTMLInputElement>('[data-agent-search]')].find(
    (el) => el.offsetParent !== null,
  );
  input?.focus();
  input?.select();
}
onMounted(() => window.addEventListener('keydown', onGlobalKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKeydown));
</script>

<template>
  <nav
    :aria-label="$t('console.nav_label')"
    class="console-nav flex h-full min-h-0 flex-col"
    :class="panel ? 'w-full p-3' : collapsed ? 'w-[68px] px-2 py-3' : 'w-[260px] p-3'"
    data-console-nav
    :data-collapsed="collapsed ? '' : undefined"
  >
    <div class="flex h-11 shrink-0 items-center gap-2" :class="collapsed ? 'justify-center' : 'pl-2 pr-0.5'">
      <NuxtLinkLocale
        v-if="!collapsed"
        to="/agents"
        class="flex flex-1 items-center"
        :aria-label="$t('app_name')"
        @click="emit('close')"
      >
        <LandingBrandLogo variant="full" :size="24" :label="null" />
      </NuxtLinkLocale>
      <!-- Folded by the width, there is no fold button: the mark stands there. -->
      <NuxtLinkLocale
        v-else-if="!wide"
        to="/agents"
        class="grid h-9 w-9 place-items-center"
        :aria-label="$t('app_name')"
      >
        <LandingBrandLogo variant="mark" :size="24" :label="null" />
      </NuxtLinkLocale>
      <button
        v-if="panel"
        type="button"
        class="grid h-9 w-9 place-items-center rounded-[10px] text-muted-foreground transition hover:bg-white/[0.07] hover:text-foreground"
        :aria-label="$t('console.close_panel')"
        @click="emit('close')"
      >
        <Icon name="x" :size="18" />
      </button>
      <button
        v-else-if="wide"
        type="button"
        class="grid h-9 w-9 place-items-center rounded-[10px] text-muted-foreground transition hover:bg-white/[0.07] hover:text-foreground"
        :aria-label="$t(layout.agents ? 'console.expand_nav' : 'console.collapse_nav')"
        :title="$t(layout.agents ? 'console.expand_nav' : 'console.collapse_nav')"
        :aria-expanded="!layout.agents"
        data-nav-toggle
        @click="toggle('agents')"
      >
        <Icon name="panel-left" :size="18" />
      </button>
    </div>

    <div class="mt-2 min-h-0 flex-1">
      <AgentWorkspaceRail
        :agents="agents"
        :active-id="activeId"
        :pending="pending"
        :new-agent="newAgent"
        :collapsed="collapsed"
        bare
        v-model:owner-filter="ownerFilter"
        @select="onSelect"
      />
    </div>

    <div class="flex shrink-0 flex-col gap-0.5 border-t border-white/[0.06] pt-2">
      <AgentCreateEntry
        v-if="newAgent.state !== 'hidden'"
        :entry="newAgent"
        label-key="list.create"
        :icon-only="collapsed"
        :icon-size="17"
        :button-class="`console-nav__link text-primary ${collapsed ? 'justify-center' : ''}`"
      />
      <NuxtLinkLocale
        :to="{ path: '/profile', query: { tab: 'account' }, hash: '#profile-clients' }"
        class="console-nav__link"
        :class="collapsed && 'justify-center'"
        :title="collapsed ? $t('console.connect_client') : undefined"
        data-connect-client
        @click="emit('close')"
      >
        <Icon name="plug" :size="17" aria-hidden="true" />
        <span :class="collapsed && 'sr-only'">{{ $t('console.connect_client') }}</span>
      </NuxtLinkLocale>
      <LayoutAccountMenu class="mt-1" :collapsed="collapsed" />
    </div>
  </nav>
</template>

<style scoped>
.console-nav :deep(.console-nav__link) {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  padding: 0 10px;
  border-radius: 11px;
  font-size: 14px;
  font-weight: 500;
  color: var(--muted-foreground);
  transition: background-color 150ms;
}
.console-nav :deep(.console-nav__link:hover) {
  background: rgba(255, 255, 255, 0.07);
  color: var(--foreground);
}
.console-nav :deep(.console-nav__link.text-primary) {
  color: var(--primary);
}
</style>
