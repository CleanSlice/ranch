<script setup lang="ts">
import { launchStepNumber, pendingLaunch } from '#agent/utils/firstLaunch';
import type { LaunchView } from '#agent/utils/launchSteps';
import type { IRefusalSaid } from '#agentChannel/utils/messengerCopy';
import { MESSENGER_COPY } from '#agentChannel/utils/messengerCopy';
import { MESSENGERS } from '#agentChannel/utils/messengers';

/** What became of the bot the person connected on the way here. */
export interface IBotNews {
  state: 'connecting' | 'connected' | 'connected_admin' | 'waiting' | 'failed';
  said?: IRefusalSaid;
}

/** The first agent going up: the launch the console already follows, in this page's look. */
const props = defineProps<{
  /** Null until the API has made the agent. */
  agentId: string | null;
  name: string;
  ini: string;
  bot: IBotNews | null;
  aboutFailed: boolean;
}>();
const emit = defineEmits<{ open: [] }>();

const shareStore = useShareStore();
const { copied, failed: copyFailed, copy } = useCopyText();

const view = shallowRef<LaunchView>(pendingLaunch());
// The agent restarts once to take a bot. That is not this launch any more.
function onView(next: LaunchView) {
  if (view.value.outcome !== 'ready') view.value = next;
}

const outcome = computed(() => view.value.outcome);
const ready = computed(() => outcome.value === 'ready');
// A launch that stopped has nothing to wait for: the agent's page says what to do.
const stopped = computed(() => outcome.value === 'failed' || outcome.value === 'stopped');
const passed = computed(() => view.value.steps.filter((s) => s.state === 'done').length);

const titleKey = computed(() =>
  ready.value
    ? 'launch.first_ready_title'
    : stopped.value
      ? 'launch.first_failed_title'
      : 'launch.first_title',
);

const messenger = MESSENGERS[0];
const names = { name: messenger.name, provider: MESSENGER_COPY[messenger.type].provider };

const link = computed(() => (props.agentId ? shareStore.linkFor(props.agentId)?.url ?? null : null));
const shareFailed = ref(false);
async function share() {
  if (!props.agentId || shareStore.pending) return;
  if (link.value) return void copy(link.value);
  shareFailed.value = !(await shareStore.share(props.agentId))?.url;
}
</script>

<template>
  <div>
    <OnboardingLaunchTrack v-if="agentId" :agent-id="agentId" @view="onView" />
    <h1 tabindex="-1" aria-live="polite">{{ $t(titleKey, { name }) }}</h1>
    <div class="ob-cols">
      <OnboardingStage :label="$t('launch.orbit_label')" :ini="ini" :name="name" :lit="ready" :progress="passed" />
      <aside>
        <div class="ob-stepof">
          {{ ready ? $t('onboarding.launch.all_done') : $t('launch.step_of', launchStepNumber(view)) }}
        </div>
        <ol class="ob-lsteps" :aria-label="$t('launch.steps_label')">
          <li v-for="s in view.steps" :key="s.id" :class="`is-${s.state}`">
            <span class="ob-ldot">
              <Icon v-if="s.state === 'done'" name="check" :size="13" :stroke-width="2.8" />
              <Icon v-else-if="s.state === 'failed'" name="x" :size="13" :stroke-width="2.8" />
            </span>
            {{ $t(`launch.step_${s.id}_${s.state === 'done' ? 'done' : 'doing'}`) }}
          </li>
        </ol>

        <!-- The reason is the server's own words. -->
        <p v-if="stopped" role="alert" class="ob-error ob-error--field">
          {{ view.steps.find((s) => s.state === 'failed')?.reason || $t('launch.no_reason') }}
        </p>
        <p v-else-if="!ready" class="ob-note ob-gap">{{ $t('onboarding.launch.leave_note') }}</p>

        <div role="status">
          <p v-if="aboutFailed" class="ob-note ob-gap">{{ $t('onboarding.launch.about_failed') }}</p>
          <template v-if="bot && (ready || bot.state === 'failed')">
            <p v-if="bot.state !== 'failed'" class="ob-note ob-gap">{{ $t(`onboarding.launch.bot_${bot.state}`, names) }}</p>
            <p v-else class="ob-error ob-error--field ob-gap">
              {{ bot.said?.key ? $t(bot.said.key, names) : bot.said?.message }}
              {{ $t('onboarding.launch.bot_retry_note') }}
            </p>
          </template>
        </div>

        <section v-if="ready" class="ob-share">
          <p class="ob-note">{{ $t('onboarding.launch.share_note') }}</p>
          <button type="button" class="ob-ghost ob-ghost--line" :aria-disabled="shareStore.pending" @click="share">
            <Icon name="link" :size="16" />
            <span role="status">{{ $t(`onboarding.launch.share_${!link ? 'create' : copied ? 'copied' : 'copy'}`) }}</span>
          </button>
          <p v-if="shareFailed && !link" role="alert" class="ob-error ob-error--field">{{ $t('onboarding.launch.share_failed') }}</p>
          <p v-else-if="copyFailed && link" role="alert" class="ob-error ob-error--field">{{ $t('onboarding.launch.copy_failed', { url: link }) }}</p>
        </section>
      </aside>
    </div>
    <div class="ob-actions">
      <button type="button" class="ob-primary" :aria-disabled="!ready && !stopped" @click="(ready || stopped) && emit('open')">
        {{ $t(ready ? 'launch.open_chat' : stopped ? 'onboarding.launch.open_agent' : 'onboarding.launch.launching') }}
      </button>
    </div>
  </div>
</template>
