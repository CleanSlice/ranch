<script setup lang="ts">
import type { IAgentData } from '#agent/domain';
import { canConnectAgent } from '#agent/utils/agentAccess';
import { templateLabel } from '#agent/utils/agentCreate';

/**
 * An agent's first launch as the prototype of specs/049 draws it (RANCH-64,
 * FR-010): the orbit with the new agent lighting up as it comes online on
 * the left; "Step N of 5", the steps, the summary and the way on to the chat
 * on the right.
 *
 * One source of launch state: the steps, their state and the outcome are
 * `useAgentLaunch`'s (specs/037), each ticked by a reported fact, never by a
 * timer. Only the look is new. A failure says so on the same screen, with
 * the reason as received and the way forward the chat overlay gives: start
 * again.
 */
const props = defineProps<{
  agent: IAgentData;
  /** Every agent the workspace holds; the person's own are drawn around. */
  agents: readonly IAgentData[];
}>();

const emit = defineEmits<{ 'open-chat': []; connect: []; leave: [] }>();

const agentStore = useAgentStore();
const authStore = useAuthStore();
const offerStore = useAgentOfferStore();

// The New agent page put this launch's column on screen already (RANCH-73):
// it is drawn in place, not brought in a second time. Let go once read.
const handover = useLaunchHandover();
const enterSide = handover.value !== props.agent.id;
onMounted(() => {
  if (handover.value === props.agent.id) handover.value = null;
});

const agentRef = computed(() => agentStore.byId(props.agent.id) ?? props.agent);
const restarting = ref(false);
const restartFailed = ref(false);
const { launch, expectLaunch } = useAgentLaunch(props.agent.id, agentRef, restarting);

const view = computed(() => launch.value?.view ?? null);
const outcome = computed(() => view.value?.outcome ?? 'running');

const orbitState = computed(() =>
  outcome.value === 'ready' ? 'ready' : outcome.value === 'failed' ? 'failed' : 'launching',
);

// Connect a messenger, beside Open chat (RANCH-126): offered where the
// agent's runtime said it can take a code from the person who connects it.
// The runtime says so when it first comes online, and a status frame does
// not carry it, so the record is read once more when the launch is done.
const canConnect = computed(() => canConnectAgent(authStore.role, agentRef.value));
watch(outcome, (now) => {
  if (now === 'ready') void agentStore.fetchById(props.agent.id);
});

// Copy decided in script travels as a key (docs/i18n.md).
const titleKey = computed(() =>
  outcome.value === 'ready'
    ? 'launch.first_ready_title'
    : outcome.value === 'failed'
      ? 'launch.first_failed_title'
      : 'launch.first_title',
);

const own = computed(() =>
  props.agents.filter((a) => a.createdByMe && a.id !== props.agent.id),
);

// What the sheet calls it, from the same offer.
onMounted(() => void offerStore.ensureFor(props.agent));
const template = computed(() =>
  templateLabel(agentRef.value, offerStore.offer, offerStore.failed),
);

async function onRestart() {
  if (restarting.value) return;
  expectLaunch(agentRef.value.status);
  restarting.value = true;
  restartFailed.value = false;
  try {
    await agentStore.restart(props.agent.id);
  } catch {
    restartFailed.value = true;
  } finally {
    restarting.value = false;
  }
}
</script>

<template>
  <section
    class="agent-first-launch overflow-y-auto bg-[#0f0b13]"
    :data-first-launch="outcome"
    :aria-label="$t('launch.orbit_label')"
  >
    <div
      class="mx-auto grid min-h-full w-full max-w-[1180px] items-center gap-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-12 lg:px-8"
    >
      <div class="mx-auto w-full max-w-[560px]">
        <AgentCreateOrbitPreview
          :agents="own"
          :resources="agentRef.resources"
          :name="agentRef.name"
          :state="orbitState"
          :label="$t('launch.orbit_label')"
        />
      </div>

      <AgentLaunchSide
        :view="view"
        :name="agentRef.name"
        :title-key="titleKey"
        :template-name="'key' in template ? $t(template.key) : template.text"
        :template-id="agentRef.templateId"
        :resources="agentRef.resources"
        :is-public="agentRef.isPublic"
        :stale="!!launch?.stale"
        :enter="enterSide"
      >
        <p v-if="restartFailed" class="text-xs text-rose-600 dark:text-rose-400" role="alert">
          {{ $t('chat.restart_failed') }}
        </p>

        <div class="flex flex-wrap items-center gap-3">
          <button
            v-if="outcome === 'ready'"
            type="button"
            class="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-95"
            data-first-launch-action="open-chat"
            @click="emit('open-chat')"
          >
            <Icon name="message-circle" :size="15" />
            {{ $t('launch.open_chat') }}
          </button>
          <button
            v-else-if="outcome === 'failed'"
            type="button"
            class="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-95 disabled:opacity-60"
            :disabled="restarting"
            data-first-launch-action="retry"
            @click="onRestart"
          >
            <Icon
              :name="restarting ? 'loader-2' : 'refresh-cw'"
              :size="15"
              :class="restarting ? 'animate-spin' : undefined"
            />
            {{ $t(restarting ? 'chat.restarting' : 'chat.restart') }}
          </button>
          <!-- Open chat stays the main action; this one is drawn as the
               secondary buttons are. -->
          <button
            v-if="outcome === 'ready' && canConnect"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border bg-background px-4 py-2.5 text-sm font-medium transition hover:bg-muted"
            data-first-launch-action="connect"
            @click="emit('connect')"
          >
            <Icon name="send" :size="14" />
            {{ $t('launch.connect_messenger') }}
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border bg-background px-4 py-2.5 text-sm font-medium transition hover:bg-muted"
            data-first-launch-action="leave"
            @click="emit('leave')"
          >
            <Icon name="arrow-left" :size="14" />
            {{ $t('launch.back') }}
          </button>
        </div>

        <p v-if="outcome === 'running'" class="text-xs text-muted-foreground">
          {{ $t('launch.first_note') }}
        </p>
      </AgentLaunchSide>
    </div>
  </section>
</template>
