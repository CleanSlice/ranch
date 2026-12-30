<script setup lang="ts">
import type { LaunchView } from '#agent/utils/launchSteps';

/**
 * Follows one agent's launch and draws nothing. It is mounted once the agent
 * exists: `useAgentLaunch` belongs to an id, and the launch screen is up
 * before there is one.
 */
const props = defineProps<{ agentId: string }>();
const emit = defineEmits<{ view: [view: LaunchView] }>();

const agentStore = useAgentStore();
const agent = computed(() => agentStore.byId(props.agentId));
const { launch, transitioning } = useAgentLaunch(props.agentId, agent, ref(false));

watch(
  () => launch.value?.view,
  (view) => view && emit('view', view),
  { immediate: true },
);

// Beside the status stream, as the chat does it: the stream may be cut.
let timer: ReturnType<typeof setInterval> | undefined;
watch(
  transitioning,
  (active) => {
    clearInterval(timer);
    if (active) timer = setInterval(() => void agentStore.fetchById(props.agentId), 3000);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <span hidden />
</template>
