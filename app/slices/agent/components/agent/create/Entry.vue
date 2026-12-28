<script setup lang="ts">
import type { INewAgentEntry } from '#agent/utils/agentCreate';

/**
 * The New agent button (RANCH-64, FR-006) wherever the agents are listed:
 * the rail, the map's footer and the empty agents page. It follows the offer
 * (`newAgentEntry`): a link with room, an unavailable button that says why
 * at the limit, nothing at a quota of 0. The caller does not draw it for
 * `hidden`.
 */
const props = defineProps<{
  entry: INewAgentEntry;
  /** The button's own look, which differs from place to place. */
  buttonClass: string;
  /** The words: "New agent" in the workspace, "Create your first agent" on
   *  the empty page. */
  labelKey: string;
  iconSize?: number;
  /** The folded agents column (RANCH-137): the icon, the words kept for a
   *  screen reader and the tooltip. */
  iconOnly?: boolean;
}>();

const format = useFormat();
const disabled = computed(() => props.entry.state === 'disabled');
// The rail on a phone and the map may both draw one: each its own id.
const reasonId = useId();
</script>

<template>
  <NuxtLinkLocale
    v-if="!disabled"
    to="/agents/create"
    :class="buttonClass"
    data-new-agent="enabled"
    :title="iconOnly ? $t(labelKey) : undefined"
  >
    <Icon name="plus" :size="iconSize ?? 13" />
    <span :class="iconOnly && 'sr-only'">{{ $t(labelKey) }}</span>
  </NuxtLinkLocale>
  <div v-else class="flex flex-col items-center gap-1.5" data-new-agent="disabled">
    <button
      type="button"
      :class="[buttonClass, 'cursor-not-allowed opacity-50 hover:opacity-50']"
      aria-disabled="true"
      :aria-describedby="reasonId"
      :title="iconOnly ? $t(labelKey) : undefined"
    >
      <Icon name="plus" :size="iconSize ?? 13" />
      <span :class="iconOnly && 'sr-only'">{{ $t(labelKey) }}</span>
    </button>
    <span :id="reasonId" class="text-center text-[11px] text-muted-foreground" :class="iconOnly && 'sr-only'">
      {{
        $t(
          'create.entry_full',
          { owned: format.number(entry.owned), quota: format.number(entry.quota) },
          entry.quota,
        )
      }}
    </span>
  </div>
</template>
