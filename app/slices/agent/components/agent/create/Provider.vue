<script setup lang="ts">
import { CreateMineRefused } from '#agent/domain';
import { AGENT_NAME_MAX, createMissingKey } from '#agent/utils/agentCreate';

/**
 * The New agent page (RANCH-64, specs/049): a template, a name and private
 * access, with a preview of where the agent will stand on the orbit. The
 * prototype's structure, in the console's own theme.
 *
 * The offer decides before any input whether there is a form at all
 * (FR-005): at the limit, with a quota of 0 or with nothing offered, the
 * closed state stands in its place. Everything the agent is made of comes
 * from the template, server-side; the page sends a template id and a name.
 */
const agentStore = useAgentStore();
const offerStore = useAgentOfferStore();
const authStore = useAuthStore();
const localePath = useLocalePath();
const format = useFormat();

// Asked again on every visit, not awaited (docs/state.md, the first frame):
// a page seen before shows the offer it had while the new one is on its way.
// The person's agents are for the preview, from the shared list request.
const { pending: offerPending, refresh: refreshOffer } = useAsyncData(
  'agent-offer',
  () => offerStore.refresh(),
  { lazy: true },
);
useAsyncData('agents', () => agentStore.fetchAll(), { lazy: true });

const offer = computed(() => offerStore.offer);
const operator = computed(() => authStore.hasRole(UserRoleTypes.Owner, UserRoleTypes.Admin));

// The agents the person created: where the new one will stand among them.
const own = computed(() => agentStore.agents.filter((a) => a.createdByMe));

/* ── The form ──────────────────────────────────────────────────────────── */

const templateId = ref<string | null>(null);
const name = ref('');
const submitting = ref(false);
/** A refusal said under the name field. */
const nameErrorKey = ref<string | null>(null);
/** A refusal said above the button (no room, template gone, anything else). */
const submitErrorKey = ref<string | null>(null);
/** The server answered QUOTA_REACHED: the page turns into the closed state. */
const reachedOnSubmit = ref(false);

const templates = computed(() => offer.value?.templates ?? []);
const picked = computed(() => templates.value.find((t) => t.id === templateId.value) ?? null);

// A template taken away while the page was open (the offer was refreshed)
// is not left picked.
watch(templates, (list) => {
  if (templateId.value && !list.some((t) => t.id === templateId.value)) templateId.value = null;
});

watch(name, () => {
  nameErrorKey.value = null;
});
watch(templateId, () => {
  if (submitErrorKey.value === 'create.template_gone') submitErrorKey.value = null;
});

const missingKey = computed(() => createMissingKey(templateId.value, name.value));

/** What the page shows instead of the form, if anything. */
const closedReason = computed(() => {
  if (reachedOnSubmit.value) return 'quota_reached' as const;
  const o = offer.value;
  if (!o || o.canCreate) return null;
  // An operator is not counted; only "nothing to create from" closes it.
  if (operator.value) return o.templates.length ? null : ('no_templates' as const);
  return o.reason ?? 'no_templates';
});

const state = computed(() => {
  if (closedReason.value) return 'closed' as const;
  if (offer.value) return 'form' as const;
  if (offerStore.failed && !offerPending.value) return 'failed' as const;
  return 'loading' as const;
});

async function onSubmit() {
  if (submitting.value || missingKey.value || !templateId.value) return;
  submitting.value = true;
  nameErrorKey.value = null;
  submitErrorKey.value = null;
  try {
    const created = await agentStore.createMine({ templateId: templateId.value, name: name.value });
    if (!created) {
      submitErrorKey.value = 'create.failed';
      return;
    }
    // Owned is one more now; the buttons read the offer.
    void offerStore.refresh();
    await navigateTo(localePath(`/agents/${created.id}`));
  } catch (err) {
    const code = err instanceof CreateMineRefused ? err.code : 'FAILED';
    switch (code) {
      case 'QUOTA_REACHED':
        // Reached in another tab meanwhile (US2, scenario 4).
        reachedOnSubmit.value = true;
        void offerStore.refresh();
        break;
      case 'NAME_TAKEN':
        nameErrorKey.value = 'create.name_taken';
        break;
      case 'NAME_INVALID':
        nameErrorKey.value = 'create.name_invalid';
        break;
      case 'NO_ROOM':
        // What was filled in stays (FR-008).
        submitErrorKey.value = 'create.no_room';
        break;
      case 'TEMPLATE_GONE':
        submitErrorKey.value = 'create.template_gone';
        void refreshOffer();
        break;
      default:
        submitErrorKey.value = 'create.failed';
    }
  } finally {
    submitting.value = false;
  }
}

const submitLabelKey = computed(() => {
  if (submitting.value) return 'create.submitting';
  return missingKey.value ?? 'create.submit';
});
</script>

<template>
  <div class="agent-create mx-auto flex w-full max-w-[1180px] flex-col gap-8 pb-10" :data-create-state="state">
    <header class="flex flex-col gap-2">
      <NuxtLinkLocale
        to="/agents"
        class="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground transition hover:text-foreground"
      >
        <Icon name="arrow-left" :size="13" />
        {{ $t('create.back') }}
      </NuxtLinkLocale>
      <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 class="text-3xl font-semibold tracking-tight">{{ $t('create.title') }}</h1>
        <!-- "N of M agents" for a User (FR-007); an operator is not counted. -->
        <p
          v-if="offer?.quota && state === 'form'"
          class="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 font-mono text-xs text-muted-foreground"
          data-create-quota
        >
          <Icon name="orbit" :size="13" class="text-primary" />
          {{
            $t(
              'create.quota',
              { owned: format.number(offer.quota.owned), quota: format.number(offer.quota.quota) },
              offer.quota.quota,
            )
          }}
        </p>
      </div>
      <p v-if="state !== 'closed'" class="max-w-2xl text-sm text-muted-foreground">
        {{ $t('create.lede') }}
      </p>
    </header>

    <AgentCreateClosed
      v-if="state === 'closed' && closedReason"
      :reason="closedReason"
      :quota="offer?.quota ?? null"
    />

    <!-- The shape of the form while the offer is on its way. -->
    <div
      v-else-if="state === 'loading'"
      class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]"
      aria-busy="true"
    >
      <div class="flex flex-col gap-4">
        <div class="h-5 w-32 animate-pulse rounded bg-muted" />
        <div class="grid gap-3 sm:grid-cols-2">
          <div v-for="i in 4" :key="i" class="h-36 animate-pulse rounded-2xl bg-muted/70" />
        </div>
      </div>
      <div class="h-[460px] animate-pulse rounded-2xl bg-muted/50" />
    </div>

    <section
      v-else-if="state === 'failed'"
      class="mx-auto flex w-full max-w-xl flex-col items-center gap-3 rounded-2xl border border-dashed bg-card/40 px-6 py-10 text-center"
    >
      <p class="text-sm text-muted-foreground">{{ $t('create.load_failed') }}</p>
      <button
        type="button"
        class="rounded-full border bg-background px-4 py-2 text-sm font-medium transition hover:bg-muted"
        @click="refreshOffer()"
      >
        {{ $t('create.retry') }}
      </button>
    </section>

    <form
      v-else
      class="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_380px]"
      novalidate
      @submit.prevent="onSubmit"
    >
      <div class="flex min-w-0 flex-col gap-9">
        <!-- 01 Template -->
        <section class="flex flex-col gap-4" aria-labelledby="create-template">
          <h2 id="create-template" class="flex items-baseline gap-3 text-lg font-semibold">
            <span class="font-mono text-xs text-primary">01</span>
            {{ $t('create.section_template') }}
          </h2>
          <div
            class="grid gap-3 sm:grid-cols-2"
            role="group"
            :aria-label="$t('create.templates_label')"
          >
            <AgentCreateTemplateCard
              v-for="template in templates"
              :key="template.id"
              :template="template"
              :picked="template.id === templateId"
              @pick="templateId = template.id"
            />
          </div>
        </section>

        <!-- 02 Name -->
        <section class="flex flex-col gap-3" aria-labelledby="create-name">
          <h2 id="create-name" class="flex items-baseline gap-3 text-lg font-semibold">
            <span class="font-mono text-xs text-primary">02</span>
            {{ $t('create.section_name') }}
          </h2>
          <label for="create-name-input" class="text-sm font-medium">{{ $t('create.name_label') }}</label>
          <input
            id="create-name-input"
            v-model="name"
            type="text"
            autocomplete="off"
            :placeholder="$t('create.name_placeholder')"
            :aria-invalid="nameErrorKey ? 'true' : undefined"
            :aria-describedby="nameErrorKey ? 'create-name-error' : 'create-name-hint'"
            class="w-full max-w-md rounded-xl border bg-card px-4 py-3 text-sm transition-colors placeholder:text-muted-foreground/60 focus:outline-none focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/25"
            :class="nameErrorKey && 'border-rose-500/60'"
            data-create-name
          />
          <p
            v-if="nameErrorKey"
            id="create-name-error"
            class="text-xs text-rose-600 dark:text-rose-400"
            role="alert"
            data-create-name-error
          >
            {{ $t(nameErrorKey, { max: AGENT_NAME_MAX }) }}
          </p>
          <p v-else id="create-name-hint" class="text-xs text-muted-foreground">
            {{ $t('create.name_hint', { max: AGENT_NAME_MAX }) }}
          </p>
        </section>

        <!-- 03 Access: private in this version, said once and why. -->
        <section class="flex flex-col gap-3" aria-labelledby="create-access">
          <h2 id="create-access" class="flex items-baseline gap-3 text-lg font-semibold">
            <span class="font-mono text-xs text-primary">03</span>
            {{ $t('create.section_access') }}
          </h2>
          <div class="flex max-w-md items-start gap-3 rounded-2xl border bg-card p-4">
            <span
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
              aria-hidden="true"
            >
              <Icon name="lock" :size="15" />
            </span>
            <div class="flex flex-col gap-0.5">
              <span class="text-sm font-medium">{{ $t('create.access_private') }}</span>
              <span class="text-[13px] text-muted-foreground">{{ $t('create.access_why') }}</span>
            </div>
          </div>
        </section>
      </div>

      <!-- The aside: the preview, what the agent is made of, and the button. -->
      <aside class="flex flex-col gap-5 rounded-2xl border bg-card/60 p-5 lg:sticky lg:top-6">
        <h2 class="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          {{ $t('create.preview_title') }}
        </h2>
        <AgentCreateOrbitPreview
          :agents="own"
          :resources="picked ? { cpu: picked.cpu, memory: picked.memory } : null"
          :name="name"
          state="draft"
          :label="$t('create.preview_label')"
        />
        <AgentCreateSummary
          :template-name="picked?.name ?? null"
          :resources="picked ? { cpu: picked.cpu, memory: picked.memory } : null"
        />

        <p
          v-if="submitErrorKey"
          class="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-400"
          role="alert"
          data-create-error
        >
          {{ $t(submitErrorKey) }}
        </p>

        <div class="flex flex-col gap-2">
          <button
            type="submit"
            class="inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3.5 text-sm font-semibold transition"
            :class="
              missingKey
                ? 'cursor-not-allowed border bg-muted text-muted-foreground'
                : 'bg-primary text-primary-foreground hover:opacity-95'
            "
            :aria-disabled="missingKey || submitting ? 'true' : undefined"
            data-create-submit
          >
            <Icon
              :name="submitting ? 'loader-2' : missingKey ? 'circle-dashed' : 'orbit'"
              :size="15"
              :class="submitting ? 'animate-spin' : undefined"
            />
            {{ $t(submitLabelKey) }}
          </button>
          <NuxtLinkLocale
            to="/agents"
            class="py-1.5 text-center text-sm text-muted-foreground transition hover:text-foreground"
          >
            {{ $t('create.cancel') }}
          </NuxtLinkLocale>
        </div>
      </aside>
    </form>
  </div>
</template>
