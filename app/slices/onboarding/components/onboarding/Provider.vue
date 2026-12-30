<script setup lang="ts">
import { until } from '@vueuse/core';
import { CreateMineRefused } from '#agent/domain';
import { canConnectAgent } from '#agent/utils/agentAccess';
import { applyPlan, isStarting } from '#agentChannel/utils/applyPlan';
import { refusalSaid } from '#agentChannel/utils/messengerCopy';
import {
  ASSISTANT_STEPS,
  WIZARD_STEPS,
  assistantReason,
  initials,
  splitName,
  withAbout,
  type AssistantReason,
  type OnboardingStep,
} from '#onboarding/utils/wizard';
import type { IBotNews } from './Launch.vue';

/**
 * The first screens after signing up (RANCH-156): who the person is, what
 * their first agent does, its name, what it is connected to, and its launch.
 * Where no agent can be made (no room on the cluster, or the account may not)
 * the way is shorter and ends at the Ranch assistant.
 *
 * Nothing here is remembered: a reload starts over, and a person who has an
 * agent already is sent to it.
 */
const agentStore = useAgentStore();
const offerStore = useAgentOfferStore();
const authStore = useAuthStore();
const channelStore = useAgentChannelStore();
const localePath = useLocalePath();
const { t } = useI18n();

/* ── What is filled in ─────────────────────────────────────────────────── */

const given = splitName(authStore.user?.name ?? '', authStore.user?.email);
const first = ref(given.first);
const last = ref(given.last);
const about = ref('');
const templateId = ref<string | null>(null);
const name = ref('');
const botToken = ref('');

const templates = computed(() => offerStore.offer?.templates ?? []);
const template = computed(() => templates.value.find((item) => item.id === templateId.value) ?? null);
watch(
  templates,
  (list) => {
    if (!list.some((item) => item.id === templateId.value)) templateId.value = list[0]?.id ?? null;
  },
  { immediate: true },
);

/* ── The way ───────────────────────────────────────────────────────────── */

const step = ref<OnboardingStep>('account');
const furthest = ref(0);
/** Set when the person leaves the first step, or by a refusal later on. */
const denied = ref<AssistantReason | null>(null);
const decided = ref(false);
const reason = computed(
  () => denied.value ?? (decided.value ? null : assistantReason(offerStore.offer)),
);
const steps = computed<readonly OnboardingStep[]>(() => (reason.value ? ASSISTANT_STEPS : WIZARD_STEPS));

const error = ref<{ step: OnboardingStep; key: string } | null>(null);
const errorAt = (at: OnboardingStep) => (error.value?.step === at ? error.value.key : null);

const card = ref<HTMLElement | null>(null);
function go(to: OnboardingStep, errorKey?: string) {
  error.value = errorKey ? { step: to, key: errorKey } : null;
  step.value = to;
  furthest.value = Math.max(furthest.value, steps.value.indexOf(to));
  // The step's heading is read out, and a long step starts at its top.
  void nextTick(() => card.value?.querySelector('h1')?.focus());
}
watch(name, () => {
  if (error.value?.step === 'agent') error.value = null;
});

onMounted(async () => {
  void offerStore.refresh();
  await agentStore.fetchAll();
  if (step.value === 'account' && agentStore.agents.some((agent) => agent.createdByMe)) {
    await navigateTo(localePath('/agents'), { replace: true });
  }
});

const saving = ref(false);
async function leaveAccount() {
  if (saving.value) return;
  saving.value = true;
  error.value = null;
  try {
    const full = `${first.value.trim()} ${last.value.trim()}`;
    if (full !== authStore.user?.name) await authStore.rename(full);
  } catch {
    saving.value = false;
    go('account', 'onboarding.account.save_failed');
    return;
  }
  const offer = await offerStore.refresh();
  saving.value = false;
  if (!offer) return go('account', 'onboarding.account.offer_failed');
  denied.value = assistantReason(offer);
  decided.value = true;
  go(denied.value ? 'assistant' : 'template');
}

/* ── The launch ────────────────────────────────────────────────────────── */

const agentId = ref<string | null>(null);
const creating = ref(false);
const aboutFailed = ref(false);
const bot = ref<IBotNews | null>(null);

function meetAssistant(why: AssistantReason) {
  denied.value = why;
  furthest.value = 0;
  go('assistant');
}

async function launch() {
  if (creating.value || agentId.value || !templateId.value) return;
  creating.value = true;
  // On the click, not on the answer: the create can take seconds.
  go('launch');
  try {
    const created = await agentStore.createMine({ templateId: templateId.value, name: name.value.trim() });
    if (!created) throw new CreateMineRefused('FAILED');
    agentId.value = created.id;
    void offerStore.refresh();
    // Before the agent is up, so that it starts with them. Both go on if the
    // person leaves the page.
    void saveAbout(created.id);
    void connectBot(created.id);
  } catch (err) {
    await onRefused(err instanceof CreateMineRefused ? err.code : 'FAILED');
  } finally {
    creating.value = false;
  }
}

async function onRefused(code: CreateMineRefused['code']) {
  switch (code) {
    case 'NO_ROOM':
      return meetAssistant('no_room');
    case 'QUOTA_REACHED':
      return meetAssistant('quota_reached');
    case 'NAME_TAKEN':
      return go('agent', 'create.name_taken');
    case 'NAME_INVALID':
      return go('agent', 'create.name_invalid');
    case 'TEMPLATE_GONE': {
      const why = assistantReason(await offerStore.refresh());
      return why ? meetAssistant(why) : go('template', 'create.template_gone');
    }
    default:
      return go('connect', 'create.failed');
  }
}

async function saveAbout(id: string) {
  if (!about.value.trim()) return;
  try {
    const file = (await agentStore.loadIdentity(id)).find((f) => f.name === 'USER.md');
    await agentStore.saveIdentity(
      id,
      'USER.md',
      withAbout(file?.content ?? '', about.value),
      file?.updatedAt ?? null,
    );
  } catch {
    aboutFailed.value = true;
  }
}

async function connectBot(id: string) {
  const token = botToken.value;
  if (!token) return;
  botToken.value = '';
  bot.value = { state: 'connecting' };
  const status = () => agentStore.byId(id)?.status;
  const outcome = await applyPlan({
    save: () => channelStore.save(id, { type: 'telegram', config: { botToken: token } }),
    status,
    restart: async () => void (await agentStore.restart(id)),
    settled: async () => void (await until(status).toMatch((now) => !isStarting(now))),
    readState: async () => {
      await channelStore.fetchState(id).catch(() => {});
      return channelStore.stateByAgent[id]?.channels[0]?.state ?? null;
    },
  });
  if (outcome.kind === 'refused') {
    bot.value = { state: 'failed', said: refusalSaid(outcome.error, 'channel.save_failed') };
    return;
  }
  if (outcome.kind !== 'applied' || outcome.state !== 'connected') {
    bot.value = { state: 'waiting' };
    return;
  }
  // The runtime says whether it takes a code from the person who connected
  // it, once it is online: the record is read again.
  const agent = await agentStore.fetchById(id);
  bot.value = {
    state: agent && canConnectAgent(authStore.role, agent) ? 'connected' : 'connected_admin',
  };
}

/* ── Who rides, and where to ───────────────────────────────────────────── */

const assistant = computed(() => agentStore.agents.find((agent) => agent.isAdmin) ?? null);
const me = computed(() => initials(`${first.value} ${last.value}`, t('onboarding.me')));
const ini = computed(() => initials(step.value === 'assistant' ? assistant.value?.name ?? '' : name.value, '+'));

function leave() {
  const to = step.value === 'assistant' ? null : agentId.value;
  return navigateTo(localePath(to ? `/agents/${to}` : '/agents'));
}
function openAssistant() {
  return navigateTo(localePath(assistant.value ? `/agents/${assistant.value.id}` : '/agents'));
}
</script>

<template>
  <div class="ob">
    <div aria-hidden="true" class="ob-sky"><img src="/landing/hero-desktop-1600.webp" alt="" /><i /></div>
    <div class="ob-page">
      <header class="ob-head">
        <span />
        <span class="ob-brand">
          <img src="/landing/brand/orbit-mark.webp" alt="" height="32" />
          <img src="/landing/brand/orbit-wordmark.webp" :alt="$t('app_name')" height="14" />
        </span>
        <button type="button" class="ob-ghost ob-later" @click="leave">{{ $t('onboarding.later') }}</button>
      </header>

      <OnboardingNav
        :steps="steps"
        :current="step"
        :furthest="step === 'launch' ? -1 : furthest"
        :rider="step === 'account' ? me : ini"
        :person="step === 'account'"
        @go="(to) => go(to)"
      />

      <main ref="card" class="ob-card">
        <!-- Keyed by step: each comes in with the same short rise. -->
        <div :key="step" class="ob-step">
          <OnboardingAccount
            v-if="step === 'account'"
            v-model:first="first"
            v-model:last="last"
            v-model:about="about"
            :user="authStore.user"
            :me="me"
            :with-about="!reason"
            :busy="saving"
            :error-key="errorAt('account')"
            @next="leaveAccount"
          />
          <OnboardingTemplate
            v-else-if="step === 'template'"
            v-model="templateId"
            :templates="templates"
            :error-key="errorAt('template')"
            @back="go('account')"
            @next="go('agent')"
          />
          <OnboardingAgent
            v-else-if="step === 'agent' && template"
            v-model="name"
            :template="template"
            :ini="ini"
            :error-key="errorAt('agent')"
            @back="go('template')"
            @next="go('connect')"
          />
          <OnboardingConnect
            v-else-if="step === 'connect' && template"
            v-model="botToken"
            :template="template"
            :ini="ini"
            :error-key="errorAt('connect')"
            @back="go('agent')"
            @next="launch"
          />
          <OnboardingLaunch
            v-else-if="step === 'launch'"
            :agent-id="agentId"
            :name="name.trim()"
            :ini="ini"
            :bot="bot"
            :about-failed="aboutFailed"
            @open="leave"
          />
          <OnboardingAssistant
            v-else-if="step === 'assistant' && reason"
            :reason="reason"
            :name="assistant?.name ?? null"
            :ini="ini"
            @back="go('account')"
            @open="openAssistant"
          />
        </div>
      </main>
    </div>
  </div>
</template>

<!-- Not scoped: the steps are drawn from the same few parts. Every rule is
     under `.ob`, which is this page alone. -->
<style src="../../assets/onboarding.css"></style>
