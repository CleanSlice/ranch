<script setup lang="ts">
import { IconAlertTriangle, IconCheck, IconCircle, IconLoader2 } from '@tabler/icons-vue';
import {
  RANCHER_START_EXPECTED_MS,
  creationStages,
  type CreationStageId,
} from '#rancher/utils/creationStages';

// Step 3 of first-run setup (RANCH-31): one button. It used to be two cards,
// "Generate template" and "Deploy admin agent", which asked the person
// nothing and were two places to fail. The server does both in one call
// (`POST /rancher/agent`), and this shows where it has got to, by facts:
// the template has its files, the agent exists and its pod is ready, its
// runtime is on the hub. A stage that fails says why, in the server's words,
// and the retry is the same call: what exists is skipped.
const emit = defineEmits<{ ready: [] }>();

const { t } = useI18n();
const rancherStore = useRancherStore();
const agentStore = useAgentStore();
const agentStatusStore = useAgentStatusStore();
const llmStore = useLlmStore();

const { status, creating, createError, createPressedAt } = storeToRefs(rancherStore);

if (import.meta.client) {
  onMounted(() => {
    agentStatusStore.connect();
    void llmStore.fetchAll();
  });
  onBeforeUnmount(() => agentStatusStore.disconnect());
}

// Said only when there is a choice to be surprised by.
const usableModels = computed(
  () => llmStore.items.filter((c) => c.status === 'active' && c.supportsChat).length,
);
const modelLine = computed(() => {
  const llm = status.value?.rancherLlm;
  if (!llm || usableModels.value < 2) return '';
  return `${llm.provider} · ${llm.model}${llm.label ? ` (${llm.label})` : ''}`;
});

// A clock only while a run started in this visit is being watched; the
// stages themselves never read it.
const now = ref(Date.now());
if (import.meta.client) {
  let tick: ReturnType<typeof setInterval> | null = null;
  watch(
    createPressedAt,
    (pressed) => {
      if (pressed !== null && !tick) {
        now.value = Date.now();
        tick = setInterval(() => (now.value = Date.now()), 1000);
      } else if (pressed === null && tick) {
        clearInterval(tick);
        tick = null;
      }
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    if (tick) clearInterval(tick);
  });
}

const creation = computed(() => {
  const s = status.value;
  const admin = s?.admin ?? null;
  // The store row is the live one (the status stream patches it); the status
  // answer is what a poll last said.
  const row = admin ? agentStore.byId(admin.id) : undefined;
  const pod = admin ? agentStatusStore.statuses[admin.id] : undefined;
  return creationStages({
    templateReady: !!s?.template && s.templateSeeded,
    hasAdmin: !!s?.hasAdmin,
    inFlight: creating.value,
    error: createError.value,
    agentStatus: row?.status ?? admin?.status ?? null,
    agentStatusReason: row?.statusReason ?? admin?.statusReason ?? null,
    podReady: !!pod && pod.phase === 'Running' && pod.ready,
    online: admin ? agentStatusStore.bridleConnected[admin.id] === true : false,
    elapsedMs: createPressedAt.value === null ? null : now.value - createPressedAt.value,
    expectedMs: RANCHER_START_EXPECTED_MS,
  });
});

// The lines replace the button once there is a run to show: one the person
// started here, or one that left something behind (a template, an agent).
const showStages = computed(
  () =>
    creating.value ||
    createPressedAt.value !== null ||
    !!createError.value ||
    !!status.value?.hasAdmin,
);

const stageLabel: Record<CreationStageId, string> = {
  template: 'rancher.setup.rancher.stageTemplate',
  starting: 'rancher.setup.rancher.stageStarting',
  ready: 'rancher.setup.rancher.stageReady',
};

watch(
  () => creation.value.ready,
  (ready) => {
    if (ready) emit('ready');
  },
  { immediate: true },
);

function onCreate() {
  void rancherStore.createRancher();
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <p v-if="modelLine" class="text-sm text-muted-foreground" data-rancher-model>
      {{ t('rancher.setup.rancher.model', { model: modelLine }) }}
    </p>

    <div v-if="!showStages">
      <Button data-action="create-rancher" @click="onCreate">
        {{ t('rancher.setup.rancher.create') }}
      </Button>
    </div>

    <ol v-else class="flex flex-col gap-3" data-rancher-stages>
      <li
        v-for="stage in creation.stages"
        :key="stage.id"
        class="flex items-start gap-3"
        :data-stage="stage.id"
        :data-stage-state="stage.state"
      >
        <span class="mt-0.5 flex size-5 shrink-0 items-center justify-center" aria-hidden="true">
          <IconCheck v-if="stage.state === 'done'" class="size-4 text-primary" />
          <IconLoader2 v-else-if="stage.state === 'running'" class="size-4 animate-spin text-primary" />
          <IconAlertTriangle v-else-if="stage.state === 'failed'" class="size-4 text-destructive" />
          <IconCircle v-else class="size-3 text-muted-foreground/50" />
        </span>
        <div class="min-w-0 flex-1">
          <p
            class="text-sm"
            :class="
              stage.state === 'waiting'
                ? 'text-muted-foreground'
                : stage.state === 'failed'
                  ? 'font-medium text-destructive'
                  : stage.state === 'running'
                    ? 'font-medium'
                    : ''
            "
          >
            {{ t(stageLabel[stage.id]) }}
          </p>
          <template v-if="stage.state === 'failed'">
            <!-- The server's own words, as received. -->
            <p class="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]" data-stage-reason>
              {{ stage.reason || t('rancher.setup.rancher.failedNoReason') }}
            </p>
            <Button
              v-if="stage.id === 'template' || !status?.hasAdmin"
              class="mt-2"
              size="sm"
              variant="outline"
              :disabled="creating"
              data-action="retry-rancher"
              @click="onCreate"
            >
              {{ t('rancher.setup.rancher.retry') }}
            </Button>
            <NuxtLink
              v-else-if="status?.admin"
              :to="`/agents/${status.admin.id}`"
              class="mt-2 inline-block text-xs underline underline-offset-2"
            >
              Open the agent
            </NuxtLink>
          </template>
        </div>
      </li>
    </ol>

    <p
      v-if="creation.overdue"
      class="rounded-md border border-dashed bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
      data-stage-overdue
    >
      {{ t('rancher.setup.rancher.overdue') }}
    </p>
  </div>
</template>
