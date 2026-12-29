<script setup lang="ts">
import { CreateMineRefused } from '#agent/domain';
import { AGENT_NAME_MAX, createMissingKey, nameTakenAmong } from '#agent/utils/agentCreate';
import { pendingLaunch } from '#agent/utils/firstLaunch';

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
// The agent just created is not among them (RANCH-70): it is the dashed
// node already, and drawn twice the others would move, and the launch
// screen, which leaves it out the same way, would not match.
const createdId = ref<string | null>(null);
const own = computed(() =>
  agentStore.agents.filter((a) => a.createdByMe && a.id !== createdId.value),
);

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

// A name the person already has is said while it is typed (RANCH-73): Put
// on the orbit would set the hand-over going only for the API to refuse it
// and bring it all back. The API's own NAME_TAKEN stays for a list not
// loaded yet or an agent made elsewhere meanwhile.
const nameTaken = computed(() => nameTakenAmong(name.value, own.value.map((a) => a.name)));
const shownNameErrorKey = computed(
  () => nameErrorKey.value ?? (nameTaken.value ? 'create.name_taken' : null),
);
/** The button does nothing: something is missing, or the name is taken. */
const blocked = computed(() => missingKey.value !== null || nameTaken.value);

/** What the page shows instead of the form, if anything. */
const closedReason = computed(() => {
  if (reachedOnSubmit.value) return 'quota_reached' as const;
  const o = offer.value;
  if (!o || o.canCreate) return null;
  // An operator is not counted; only "nothing to create from" closes it.
  if (operator.value) return o.templates.length ? null : ('no_templates' as const);
  return o.reason ?? 'no_templates';
});

// Set once the agent exists (RANCH-70): the page is on its way to the
// launch, and the offer asked again on the way (now one agent fuller, maybe
// at the limit) must not turn the form into the closed state under it.
const handedOver = computed(() => createdId.value !== null);

const state = computed(() => {
  if (handedOver.value) return 'form' as const;
  if (closedReason.value) return 'closed' as const;
  if (offer.value) return 'form' as const;
  if (offerStore.failed && !offerPending.value) return 'failed' as const;
  return 'loading' as const;
});

/*
 * The way into the first launch (RANCH-70, RANCH-73). On Put on the orbit,
 * at once, while the server is asked: what was to be filled in fades, the
 * launch screen's stage comes up over the page (its grid, and on the right
 * the steps of a launch only asked for, `pendingLaunch`), and the preview's
 * orbit flies to the stage's place for it, widening as it goes: its rings
 * grow, its nodes and names keep their size. When the agent exists the page
 * changes under the stage to the launch screen, which draws the same orbit
 * and the same column in the same place (`useLaunchHandover`). A refusal
 * sends everything back and says why. Nothing moves for a person who asked
 * for less motion: the page waits for the answer and changes.
 */
const MOVE_MS = 650;
const BACK_MS = 400;
const EASE = 'cubic-bezier(0.22, 0.7, 0.2, 1)';
const leaving = ref(false);
const staged = ref(false);
const stageTop = ref('0px');
const fields = ref<HTMLElement | null>(null);
const preview = ref<HTMLElement | null>(null);
/** The stage's own orbit, and the square kept for it in the stage's grid. */
const stageOrbit = ref<HTMLElement | null>(null);
const stageSlot = ref<HTMLElement | null>(null);
const pending = pendingLaunch();
const handover = useLaunchHandover();

// The stage draws its own orbit and flies it from the card to its place:
// the card is in a sticky column, a stacking context the stage would cover.
// The card's orbit is hidden meanwhile, so one orbit is seen moving.
let flight: Animation | null = null;
const FLIGHT_STYLES = ['position', 'inset', 'left', 'top', 'width', 'height', 'z-index'];

function fly(el: HTMLElement, from: DOMRect, to: DOMRect, ms: number): Animation {
  Object.assign(el.style, {
    position: 'fixed',
    inset: 'auto',
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    zIndex: '60',
  });
  return el.animate(
    [
      { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` },
      { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px` },
    ],
    { duration: ms, easing: EASE, fill: 'forwards' },
  );
}

function land(el: HTMLElement) {
  for (const a of el.getAnimations()) a.cancel();
  for (const p of FLIGHT_STYLES) el.style.removeProperty(p);
}

/** Starts the hand-over; the promise is the move, done or not played. */
async function startHandover(): Promise<void> {
  if (!import.meta.client) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const source = preview.value?.firstElementChild as HTMLElement | null | undefined;
  const from = source?.getBoundingClientRect();
  const bar = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
  stageTop.value = `${Math.max(0, bar)}px`;
  leaving.value = true;
  staged.value = true;
  // The form does not scroll under the stage. The scrollbar's place is kept,
  // here and on the launch screen (the layout's `scrollbar-gutter`), so
  // nothing on the stage moves sideways.
  document.documentElement.style.overflow = 'hidden';
  await nextTick();
  const el = stageOrbit.value;
  const slot = stageSlot.value;
  if (!el || !slot || !from) return;
  const to = slot.getBoundingClientRect();
  if (preview.value) preview.value.style.visibility = 'hidden';
  flight = fly(el, from, to, MOVE_MS);
  await flight.finished.catch(() => undefined);
  if (staged.value) land(el);
}

/** Back to the form, from wherever the move has got to. */
async function revertHandover(): Promise<void> {
  const el = stageOrbit.value;
  const home = preview.value?.firstElementChild?.getBoundingClientRect();
  if (el && home && staged.value) {
    const now = el.getBoundingClientRect();
    flight?.cancel();
    flight = fly(el, now, home, BACK_MS);
    await flight.finished.catch(() => undefined);
    land(el);
  }
  flight = null;
  if (preview.value) preview.value.style.removeProperty('visibility');
  document.documentElement.style.removeProperty('overflow');
  staged.value = false;
  leaving.value = false;
}

// Gone to the launch screen, or left another way: the page scrolls again.
onBeforeUnmount(() => {
  if (import.meta.client) document.documentElement.style.removeProperty('overflow');
});

async function onSubmit() {
  if (submitting.value || blocked.value || !templateId.value) return;
  submitting.value = true;
  nameErrorKey.value = null;
  submitErrorKey.value = null;
  // On the click, not on the answer: the create can take seconds.
  const moved = startHandover();
  try {
    const created = await agentStore.createMine({ templateId: templateId.value, name: name.value });
    if (!created) {
      await moved;
      await revertHandover();
      submitErrorKey.value = 'create.failed';
      return;
    }
    createdId.value = created.id;
    // Owned is one more now; the buttons read the offer.
    void offerStore.refresh();
    await moved;
    if (staged.value) handover.value = created.id;
    await navigateTo(localePath(`/agents/${created.id}`));
  } catch (err) {
    await moved;
    await revertHandover();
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
  <div
    class="agent-create mx-auto flex w-full max-w-[1180px] flex-col gap-8 pb-10"
    :data-create-state="state"
    :data-leaving="leaving ? '' : undefined"
  >
    <header class="create-fade flex flex-col gap-2">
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
          <!-- A card with a name and two lines: the same cover, texts and room for Details. -->
          <div v-for="i in 4" :key="i" class="animate-pulse overflow-hidden rounded-2xl border bg-card">
            <div class="aspect-640/340 bg-muted/70" />
            <div class="flex flex-col gap-1.5 p-4 pb-13">
              <div class="h-[19px] w-1/2 rounded bg-muted/70" />
              <div class="h-[42px] rounded bg-muted/50" />
            </div>
          </div>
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
      <div ref="fields" class="create-fade flex min-w-0 flex-col gap-9">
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
            :aria-invalid="shownNameErrorKey ? 'true' : undefined"
            :aria-describedby="shownNameErrorKey ? 'create-name-error' : 'create-name-hint'"
            class="w-full max-w-md rounded-xl border bg-card px-4 py-3 text-sm transition-colors placeholder:text-muted-foreground/60 focus:outline-none focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/25"
            :class="shownNameErrorKey && 'border-rose-500/60'"
            data-create-name
          />
          <p
            v-if="shownNameErrorKey"
            id="create-name-error"
            class="text-xs text-rose-600 dark:text-rose-400"
            role="alert"
            data-create-name-error
          >
            {{ $t(shownNameErrorKey, { max: AGENT_NAME_MAX }) }}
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
      <aside class="create-card flex flex-col gap-5 rounded-2xl border bg-card/60 p-5 lg:sticky lg:top-6">
        <h2 class="create-fade font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          {{ $t('create.preview_title') }}
        </h2>
        <!-- What moves to the launch screen's orbit (RANCH-70). -->
        <div ref="preview" class="relative z-10">
          <AgentCreateOrbitPreview
            :agents="own"
            :resources="picked ? { cpu: picked.cpu, memory: picked.memory } : null"
            :name="name"
            state="draft"
            :label="$t('create.preview_label')"
          />
        </div>
        <AgentCreateSummary
          class="create-fade"
          :template-name="picked?.name ?? null"
          :resources="picked ? { cpu: picked.cpu, memory: picked.memory } : null"
        />

        <p
          v-if="submitErrorKey"
          class="create-fade rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-400"
          role="alert"
          data-create-error
        >
          {{ $t(submitErrorKey) }}
        </p>

        <div class="create-fade flex flex-col gap-2">
          <button
            type="submit"
            class="inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3.5 text-sm font-semibold transition"
            :class="
              blocked
                ? 'cursor-not-allowed border bg-muted text-muted-foreground'
                : 'bg-primary text-primary-foreground hover:opacity-95'
            "
            :aria-disabled="blocked || submitting ? 'true' : undefined"
            data-create-submit
          >
            <Icon
              :name="submitting ? 'loader-2' : blocked ? 'circle-dashed' : 'orbit'"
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

    <!-- The launch screen's stage (RANCH-73), up from the click: the same
         grid as launch/FirstLaunch.vue, the orbit's place on the left (the
         preview's orbit flies into it) and the steps on the right. -->
    <div
      v-if="staged"
      class="agent-create__stage fixed inset-x-0 bottom-0 z-40 overflow-y-auto bg-[#0f0b13]"
      :style="{ top: stageTop }"
      data-create-stage
    >
      <div
        class="mx-auto grid min-h-full w-full max-w-[1180px] items-center gap-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-12 lg:px-8"
      >
        <div class="mx-auto w-full max-w-[560px]">
          <!-- The square stays while the orbit flies in, so nothing beside
               it moves; the orbit lands in it. -->
          <div ref="stageSlot" class="relative aspect-square w-full">
            <div ref="stageOrbit" class="absolute inset-0">
              <AgentCreateOrbitPreview
                :agents="own"
                :resources="picked ? { cpu: picked.cpu, memory: picked.memory } : null"
                :name="name"
                state="launching"
                :label="$t('launch.orbit_label')"
              />
            </div>
          </div>
        </div>
        <AgentLaunchSide
          :view="pending"
          :name="name.trim()"
          title-key="launch.first_title"
          :template-name="picked?.name ?? null"
          :resources="picked ? { cpu: picked.cpu, memory: picked.memory } : null"
        >
          <!-- What the launch screen has under its column, so the two are
               the same height and the column does not move at the change. -->
          <div class="flex flex-wrap items-center gap-3">
            <NuxtLinkLocale
              to="/agents"
              class="inline-flex items-center gap-1.5 rounded-full border bg-background px-4 py-2.5 text-sm font-medium transition hover:bg-muted"
            >
              <Icon name="arrow-left" :size="14" />
              {{ $t('launch.back') }}
            </NuxtLinkLocale>
          </div>
          <p class="text-xs text-muted-foreground">{{ $t('launch.first_note') }}</p>
        </AgentLaunchSide>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* RANCH-70: what was to be filled in fades as the agent leaves for its
   launch; the card around the preview goes with it, the orbit stays. */
.create-fade,
.create-card {
  transition:
    opacity 300ms ease,
    filter 300ms ease,
    border-color 300ms ease,
    background-color 300ms ease;
}
[data-leaving] .create-fade {
  opacity: 0;
  filter: blur(4px);
  pointer-events: none;
}
[data-leaving] .create-card {
  border-color: transparent;
  background-color: transparent;
}
/* RANCH-73: the stage comes up as the form goes; the orbit flies above it. */
.agent-create__stage {
  animation: agent-create-stage-in 300ms ease both;
}
@keyframes agent-create-stage-in {
  from {
    background-color: transparent;
  }
}
@media (prefers-reduced-motion: reduce) {
  .create-fade,
  .create-card {
    transition: none;
  }
}
</style>
