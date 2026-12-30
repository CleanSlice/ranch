<script setup lang="ts">
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from 'reka-ui';
import type { IAgentData } from '#agent/domain';
import { agentMenuItems, type AgentMenuAction } from '#agent/utils/agentMenu';
import { agentStatusMeta } from '#agent/utils/agentStatus';

/**
 * The menu of one agent on the orbit (RANCH-69): a right click on its node,
 * a long press on a touch screen, or the menu key / Shift+F10 when the node
 * has focus. It offers what the agent's sheet would (`agentMenuItems`) and
 * does none of it: the choice goes up as `act`, and the workspace runs it,
 * so the sheet, the rail and the map move on the same store record.
 *
 * The default slot is the node, one element that takes focus; the menu is
 * drawn at the end of <body>, so the map's clipping never cuts it.
 */
const props = defineProps<{ agent: IAgentData }>();
const emit = defineEmits<{ act: [action: AgentMenuAction] }>();

const authStore = useAuthStore();
const items = computed(() => agentMenuItems(authStore.role, props.agent));
// The menu says which agent and how it stands (RANCH-137): status and resources.
const status = computed(() => agentStatusMeta(props.agent.status));

const ICONS: Record<AgentMenuAction, string> = {
  open: 'message-square',
  pin: 'pin',
  unpin: 'pin-off',
  start: 'play',
  stop: 'square',
  restart: 'rotate-cw',
  identity: 'sparkles',
  connections: 'send',
  delete: 'trash-2',
};

// Copy decided in script travels as a key (docs/i18n.md).
const LABELS: Record<AgentMenuAction, string> = {
  open: 'orbit.menu_open',
  pin: 'sheet.pin',
  unpin: 'sheet.unpin',
  start: 'sheet.start',
  stop: 'sheet.stop',
  restart: 'chat.restart',
  identity: 'orbit.menu_identity',
  connections: 'orbit.menu_connections',
  delete: 'orbit.menu_delete',
};

const itemClass =
  'flex min-h-[38px] w-full cursor-pointer select-none items-center gap-[11px] rounded-[10px] px-[11px] text-left text-sm outline-none';
</script>

<template>
  <ContextMenuRoot>
    <ContextMenuTrigger as-child>
      <slot />
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent
        :collision-padding="8"
        class="z-50 w-56 rounded-2xl border border-white/16 bg-[#2a2031] p-1.5 text-foreground shadow-[0_20px_50px_rgba(0,0,0,0.55)]"
        data-orbit-menu
        :data-agent-id="agent.id"
      >
        <div class="px-[11px] pb-2 pt-[9px]">
          <strong class="block truncate text-sm font-semibold text-foreground">{{ agent.name }}</strong>
          <span class="block truncate text-xs text-muted-foreground" data-orbit-menu-facts>
            {{
              $t('orbit.menu_facts', {
                status: status.labelKey ? $t(status.labelKey) : agent.status,
                cpu: agent.resources.cpu,
                memory: agent.resources.memory,
              })
            }}
          </span>
        </div>
        <template v-for="action in items" :key="action">
          <ContextMenuSeparator v-if="action === 'delete'" class="mx-2 my-[5px] h-px bg-white/[0.09]" />
          <ContextMenuItem
            :class="[
              itemClass,
              action === 'open'
                ? 'mb-1 bg-primary font-semibold text-primary-foreground data-[highlighted]:bg-[#ffb887]'
                : action === 'delete'
                  ? 'text-[#f58f85] data-[highlighted]:bg-[rgba(232,104,92,0.14)]'
                  : 'data-[highlighted]:bg-white/[0.07]',
            ]"
            :data-orbit-menu-item="action"
            @select="emit('act', action)"
          >
            <Icon :name="ICONS[action]" :size="16" />
            {{ $t(LABELS[action]) }}
          </ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
