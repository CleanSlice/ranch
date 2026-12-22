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

const ICONS: Record<AgentMenuAction, string> = {
  open: 'message-square',
  pin: 'pin',
  unpin: 'pin-off',
  start: 'play',
  stop: 'square',
  restart: 'rotate-cw',
  identity: 'sparkles',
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
  delete: 'orbit.menu_delete',
};

const itemClass =
  'flex w-full cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none data-[highlighted]:bg-muted';
</script>

<template>
  <ContextMenuRoot>
    <ContextMenuTrigger as-child>
      <slot />
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent
        :collision-padding="8"
        class="z-50 min-w-44 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        data-orbit-menu
        :data-agent-id="agent.id"
      >
        <div class="truncate px-2 pb-1 pt-0.5 text-xs font-medium text-muted-foreground">
          {{ agent.name }}
        </div>
        <template v-for="action in items" :key="action">
          <ContextMenuSeparator v-if="action === 'delete'" class="my-1 h-px bg-border" />
          <ContextMenuItem
            :class="[itemClass, action === 'delete' && 'text-destructive']"
            :data-orbit-menu-item="action"
            @select="emit('act', action)"
          >
            <Icon :name="ICONS[action]" :size="14" />
            {{ $t(LABELS[action]) }}
          </ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
