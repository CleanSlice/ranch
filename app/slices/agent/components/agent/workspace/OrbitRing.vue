<script setup lang="ts">
/**
 * What an agent is doing, on its node of the orbit map (CLEAN-285).
 *
 * The same indicator the agent's row and header read, drawn as a ring around
 * the node: dashed while the agent has not taken the message, dotted while it
 * works through steps, solid while it writes, a steady mark for a reply the
 * person has not seen. A node with nothing to report gets no ring, so an
 * idle map looks as it always did and a working agent stands out on it.
 *
 * One component per node on purpose: each asks for its own agent's indicator
 * and re-renders alone when that agent's state changes; the map does not.
 *
 * Decoration (`aria-hidden`): the words are in the row, the header and the
 * node's own label.
 */
const props = defineProps<{
  agentId: string;
  /**
   * Whether this node may breathe. The map lets a few nodes move at once
   * and shows the rest steadily: a person can follow only so many.
   */
  mayMove: boolean;
}>();

const { indicator, turn } = useAgentIndicator(() => props.agentId);

// The receipt of a finished turn belongs to the header; on the map a node
// that is done has nothing left to say.
const shown = computed(() =>
  indicator.value && indicator.value.kind !== 'done' ? indicator.value : null,
);
const local = computed(() => shown.value?.source === 'local');
</script>

<template>
  <AgentWorkspaceTurnRing
    v-if="shown"
    style="position: absolute; inset: 0"
    :form="shown.form"
    :tone="shown.tone"
    :moves="shown.moves && mayMove"
    :steps-done="local ? turn.stepsDone : 0"
    :step-active="local && turn.stepActive"
    :gap="6"
    :data-orbit-ring="shown.kind"
  >
    <span class="block h-full w-full" />
  </AgentWorkspaceTurnRing>
</template>
