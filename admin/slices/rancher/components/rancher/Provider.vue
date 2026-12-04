<script setup lang="ts">
import { Button } from '#theme/components/ui/button';
import { Badge } from '#theme/components/ui/badge';
import { Skeleton } from '#theme/components/ui/skeleton';
import { IconShield, IconRefresh, IconLoader2 } from '@tabler/icons-vue';
import {
  isOwnerRole,
  ownerOnlyLeftOutText,
  settingDriftLine,
} from '#agent/utils/agentAccess';

const rancherStore = useRancherStore();
const agentStore = useAgentStore();
const agentStatusStore = useAgentStatusStore();
const bridleStore = useBridleStore();
const authStore = useAuthStore();
const config = useRuntimeConfig();
const { t } = useI18n();

// The Ranch admin agent is the Owner's alone (CLEAN-232): only the Owner may
// create it (`isAdmin` on POST /agents is refused for anybody else) and only
// the Owner manages it. An Admin talks to it here and is told who deploys it.
const isOwner = computed(() => isOwnerRole(authStore.user?.role));

// An account whose access lists do not include the Ranch admin agent has no
// assistant (CLEAN-231): the layout leaves the entry out, and an address
// typed by hand leads back to the agents. The page draws nothing until the
// answer is in, so the agent is not named in the moment before. The answer
// is the layout's own, asked once (`ensureAdminReach`); a request that
// failed for another reason leaves it unknown and the page is shown, as it
// was before this was asked.
const reachAsked = ref(agentStore.adminReach !== 'unknown');
const assistantHidden = computed(() => agentStore.adminReach === 'hidden');
if (import.meta.client) {
  void agentStore.ensureAdminReach().finally(() => {
    reachAsked.value = true;
  });
  watch(
    assistantHidden,
    (hidden) => {
      if (hidden) void navigateTo('/agents', { replace: true });
    },
    { immediate: true },
  );
}

if (import.meta.client) {
  onMounted(() => agentStatusStore.connect());
  onBeforeUnmount(() => agentStatusStore.disconnect());
}

const apiUrl =
  (config.public as { apiUrl?: string }).apiUrl ??
  (typeof process !== 'undefined' ? process.env.API_URL : undefined) ??
  'http://localhost:3333';

// The status is the store's, read from there like everywhere else
// (docs/state.md); the request is awaited here for its loading state only.
// The menu count and the setup steps follow the same copy.
const { status } = storeToRefs(rancherStore);
const { pending, refresh } = useAsyncData(
  'rancher-status',
  // Not for an account that has no assistant (CLEAN-231): this page is
  // about to leave, and the status is about an agent that is not theirs.
  async () =>
    (await agentStore.ensureAdminReach()) === 'hidden'
      ? null
      : rancherStore.fetchStatus(),
  { lazy: true },
);

// The usage panel owns its own data; the page-level refresh just re-triggers
// the panel's active view alongside the setup status.
const usagePanel = ref<{ refresh: () => Promise<void> } | null>(null);

async function onRefreshAll() {
  await Promise.all([refresh(), usagePanel.value?.refresh()]);
}

const admin = computed(() => status.value?.admin ?? null);

// First-run setup (RANCH-31) is shown until the install has what a first
// agent needs, and for as long as a run the person started here is being
// watched: the Rancher exists the moment the call answers, and it is not
// the chat's turn until it can be talked to.
const showSetup = computed(
  () =>
    !!status.value &&
    (!rancherStore.finished || rancherStore.createPressedAt !== null),
);
function onRancherReady() {
  rancherStore.closeCreation();
}
// Leaving the page ends the watching: coming back finds the chat, whose own
// launch steps say where the start has got to.
onBeforeUnmount(() => rancherStore.closeCreation());

// The assistant's usage is the Owner's to read (CLEAN-268). Anybody else has
// the workspace totals beside the chat, without the assistant in them: its
// own figures are not asked for, and the panel says whose they are
// (CLEAN-269).
const usageLeftOut = computed(() =>
  admin.value && !isOwner.value
    ? ownerOnlyLeftOutText('usage figures', admin.value.name)
    : '',
);

// The assistant is deployed from the settings the Owner approved
// (CLEAN-271). A setting somebody else changed reaches every other agent and
// is kept back from the assistant; the Owner is shown which, here, and
// applies them when they are right. Keys and names only, never a value. An
// Admin is told on the Settings page instead and sees nothing of this.
const confirmStore = useConfirmStore();
const { settingsDrift } = storeToRefs(rancherStore);
const applyingSettings = ref(false);
const applyError = ref<string | null>(null);
if (import.meta.client) {
  watch(
    isOwner,
    (owner) => {
      if (owner) void rancherStore.fetchSettingsDrift().catch(() => undefined);
    },
    { immediate: true },
  );
}
async function onApplySettings() {
  const who = admin.value?.name ?? 'the Ranch assistant';
  const ok = await confirmStore.ask({
    title: `Apply current settings to ${who}`,
    description:
      `${settingsDrift.value.length} setting${settingsDrift.value.length === 1 ? ' was' : 's were'} changed by somebody else. ` +
      `They decide where ${who} loads its files from and where its token is sent. ` +
      'Apply them only if you have checked the new values. They take effect at its next restart.',
    confirmLabel: 'Apply settings',
    variant: 'destructive',
  });
  if (!ok) return;
  applyingSettings.value = true;
  applyError.value = null;
  try {
    await rancherStore.applySettings();
  } catch (err) {
    applyError.value = (err as Error).message ?? 'Could not apply the settings';
  } finally {
    applyingSettings.value = false;
  }
}

// The hub refused this page's chat as "not found" (CLEAN-231): access to the
// Ranch admin agent was taken away while the page was open, or after the
// layout asked. The bridle store has emptied the conversation; the reach
// becomes 'hidden', which is what the watcher above leaves the page on.
if (import.meta.client) {
  watch(
    () => (admin.value ? bridleStore.unreachable[admin.value.id] === true : false),
    (gone) => {
      if (!gone || !admin.value) return;
      const agentId = admin.value.id;
      agentStore.adminReach = 'hidden';
      agentStore.forget(agentId);
      bridleStore.clearUnreachable(agentId);
    },
    { immediate: true },
  );
}

const adminConnected = computed(() => {
  const a = admin.value;
  if (!a) return false;
  const pod = agentStatusStore.statuses[a.id];
  if (pod) return pod.phase === 'Running' && pod.ready;
  return a.status === 'running';
});

// The Rancher's OWN chat socket — chat state is per conversation now, so an
// agent chat open elsewhere no longer answers for this one.
const fullyConnected = computed(
  () =>
    adminConnected.value &&
    !!admin.value &&
    bridleStore.isConnectedFor(admin.value.id),
);

if (import.meta.client) {
  let pollHandle: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (pollHandle) {
      clearInterval(pollHandle);
      pollHandle = null;
    }
  };
  watch(
    fullyConnected,
    (isFully) => {
      if (isFully) {
        stop();
      } else if (!pollHandle) {
        pollHandle = setInterval(() => {
          refresh();
        }, 5000);
      }
    },
    { immediate: true },
  );
  onBeforeUnmount(stop);
}

</script>

<template>
  <div v-if="reachAsked && !assistantHidden" class="flex h-full flex-col gap-6">
    <!-- Setup has its own heading; this one is the chat's. -->
    <div v-if="!showSetup" class="flex items-start justify-between gap-4">
      <div>
        <div class="flex items-center gap-2">
          <h1 class="text-2xl font-semibold">{{ t('rancher.title') }}</h1>
          <Badge v-if="admin" variant="default" class="gap-1">
            <IconShield class="size-3" /> {{ admin.name }}
          </Badge>
          <!-- The level this person uses it at (CLEAN-240); the Owner has
               no level and sees no badge. -->
          <AssistantAccessBadge v-if="!isOwner" />
        </div>
        <p class="text-sm text-muted-foreground">
          {{ t('rancher.subtitle') }}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        :disabled="pending"
        @click="onRefreshAll"
      >
        <IconLoader2 v-if="pending" class="size-4 animate-spin" />
        <IconRefresh v-else class="size-4" />
      </Button>
    </div>

    <section
      v-if="isOwner && settingsDrift.length"
      class="mx-auto flex w-full max-w-2xl flex-col gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-4 text-sm"
      data-settings-drift
    >
      <div>
        <h2 class="font-medium">
          {{ admin?.name ?? 'The Ranch assistant' }} is not running on the current settings
        </h2>
        <p class="mt-1 text-muted-foreground">
          {{ settingsDrift.length === 1 ? 'A setting was' : 'Settings were' }} changed by somebody else.
          Other agents use the new {{ settingsDrift.length === 1 ? 'value' : 'values' }};
          the assistant keeps the {{ settingsDrift.length === 1 ? 'one' : 'ones' }} you approved until you apply {{ settingsDrift.length === 1 ? 'it' : 'them' }}.
        </p>
      </div>
      <ul class="flex flex-col gap-1 font-mono text-xs">
        <li v-for="row in settingsDrift" :key="`${row.group}.${row.name}`" class="[overflow-wrap:anywhere]">
          {{ settingDriftLine(row) }}
        </li>
      </ul>
      <div class="flex flex-wrap items-center gap-3">
        <Button size="sm" :disabled="applyingSettings" data-action="apply-settings" @click="onApplySettings">
          {{ applyingSettings ? 'Applying…' : 'Apply current settings' }}
        </Button>
        <NuxtLink to="/settings" class="text-xs underline underline-offset-2">Review in Settings</NuxtLink>
        <span v-if="applyError" class="text-xs text-destructive">{{ applyError }}</span>
      </div>
    </section>

    <div v-if="pending && !status" class="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Skeleton class="h-32 w-full rounded-lg" />
      <Skeleton class="h-32 w-full rounded-lg" />
      <Skeleton class="h-32 w-full rounded-lg" />
    </div>

    <RancherSetupProvider v-else-if="showSetup" @ready="onRancherReady" />

    <!-- Post-setup: the Rancher chat is the central surface, the usage panel
         sits to its right and stacks below the chat under lg. -->
    <!-- 12.75rem = top bar (2.75rem, CLEAN-135) + main p-6 top (1.5rem)
         + page title row + gap-6 (1.5rem) + main p-6 bottom, matching the
         previous layout's sticky chat column height. -->
    <div
      v-else-if="admin"
      class="flex min-h-0 flex-1 flex-col gap-6 lg:flex-row lg:justify-center"
    >
      <div
        class="flex min-h-0 w-full flex-1 flex-col lg:sticky lg:top-6 lg:h-[calc(100svh-12.75rem)] lg:max-w-200 lg:self-start"
      >
        <BridleProvider
          v-if="authStore.isAuthenticated"
          :api-url="apiUrl"
          :agent-id="admin.id"
          :title="`Chat with ${admin.name}`"
          :manageable="isOwner"
          class="h-full min-h-0 w-full max-w-none flex-1"
        >
          <!-- A chat nobody has written in says what the Rancher is for
               (RANCH-31). -->
          <template #empty="{ fill }">
            <RancherChatWelcome :fill="fill" :online="fullyConnected" />
          </template>
        </BridleProvider>
      </div>
      <UsagePanel
        ref="usagePanel"
        :agent-id="isOwner ? admin.id : null"
        :title="isOwner ? 'Rancher usage · 30d' : 'Usage · 30d'"
        :left-out="usageLeftOut"
        class="w-full lg:w-96 lg:shrink-0 lg:self-start"
      />
    </div>
  </div>
</template>
