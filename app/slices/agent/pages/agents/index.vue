<script setup lang="ts">
// The way in is the middleware (RANCH-117): it opens the person's agent at
// `/agents/:id` before anything of this page is painted. The page itself says
// that there is nothing to open, or that the list could not be read.
definePageMeta({ middleware: 'agent-landing' });

const localePath = useLocalePath();
const authStore = useAuthStore();
const agentStore = useAgentStore();
const { resolveLanding } = useLastAgent();

// New agent follows the person's offer (RANCH-64): operators as before, a
// User with room gets it, at the limit it is shown unavailable with the
// reason, at a quota of 0 it is not offered.
const newAgent = useNewAgentEntry();
const canCreate = computed(() => newAgent.value.state !== 'hidden');

// Not asked on arrival, the middleware just has. "Try again" asks, and so
// does the console after an API update, for everything on the page.
const { pending, refresh } = useAsyncData('agents', () => agentStore.fetchAll(), {
  immediate: false,
});

// Not read is not "none" (RANCH-117). Signing out clears the list as well, and
// then there is nothing that failed.
const failed = ref(false);

// An agent appeared while this page was open: go to it. What the page said
// stays on screen until the agent's page takes its place.
watchEffect(() => {
  const agent = agentStore.listed ? resolveLanding(agentStore.agents) : null;
  if (agent) {
    void navigateTo(localePath(`/agents/${agent.id}`), { replace: true });
  } else {
    failed.value = !!authStore.user && !agentStore.listed;
  }
});
</script>

<template>
  <section
    v-if="failed"
    class="mx-auto flex w-full max-w-xl flex-col items-center gap-3 rounded-2xl border border-dashed bg-card/40 px-6 py-10 text-center"
    data-agents-failed
  >
    <p class="text-sm text-muted-foreground">{{ $t('agents.load_failed') }}</p>
    <button
      type="button"
      class="rounded-full border bg-background px-4 py-2 text-sm font-medium transition hover:bg-muted disabled:opacity-60"
      :disabled="pending"
      @click="refresh()"
    >
      {{ $t('agents.retry') }}
    </button>
  </section>

  <!-- A person who reaches no agents (CLEAN-231) and may create none
       (RANCH-64): "spin up your first" would send them looking for a button
       they do not have. Whoever is offered New agent gets the state below. -->
  <div
    v-else-if="!canCreate"
    class="rounded-xl border border-dashed bg-card/40 p-8 text-center sm:p-12"
    data-agents-empty="no_access"
  >
    <div
      class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground"
    >
      <Icon name="bot" :size="22" />
    </div>
    <h2 class="mt-4 text-base font-semibold">{{ $t('agents.no_access_title') }}</h2>
    <p class="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
      {{ $t('agents.no_access_body') }}
    </p>
  </div>

  <div v-else class="rounded-xl border border-dashed bg-card/40 p-12 text-center">
    <div
      class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground"
    >
      <Icon name="bot" :size="22" />
    </div>
    <h2 class="mt-4 text-base font-semibold">{{ $t('list.empty_title') }}</h2>
    <p class="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
      {{ $t('list.empty_hint') }}
    </p>
    <div class="mt-5 flex justify-center">
      <AgentCreateEntry
        :entry="newAgent"
        label-key="list.empty_cta"
        :icon-size="14"
        button-class="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-95"
      />
    </div>
  </div>
</template>
