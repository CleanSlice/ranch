<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core';
import { Button } from '#theme/components/ui/button';
import type { IKnowledge } from '#reins/stores/knowledge';
import { useBuiltFrom } from '#agent/composables/useBuiltFrom';
import { partState } from '#common/utils/partState';

const route = useRoute();
const store = useKnowledgeStore();
const confirmStore = useConfirmStore();

const knowledgeId = computed(() => route.params.id as string);
const current = ref<IKnowledge | null>(null);
// A base the Ranch assistant retrieves from is the Owner's to change, index
// or delete, and so are its documents (CLEAN-271): what it finds there is
// input to its turns. For anybody else the base is shown, with one line.
const { locked, note } = useBuiltFrom(current);
const indexing = ref(false);
const indexError = ref<string | null>(null);

async function refresh() {
  current.value = await store.fetchById(knowledgeId.value);
}

// Not waited for (RANCH-40): the page is on screen at once and the header
// below appears when the base has arrived.
const { status: loadStatus, refresh: reload } = useAsyncData(
  `admin-knowledge-${knowledgeId.value}`,
  async () => {
    await refresh();
    return true;
  },
  { lazy: true },
);
const part = computed(() =>
  partState({ status: loadStatus.value, hasContent: !!current.value }),
);

const POLL_RUNNING_MS = 3000;
// Reconciliation is a background drip, not a live run: a large document sits in
// LightRAG's pipeline for the better part of an hour, and watching that at the
// run cadence would be thousands of requests to catch a badge that changes once.
const POLL_PROCESSING_MS = 15000;

// 'running' is a run executing right now; 'processing' is LightRAG still
// chunking documents a finished run stopped waiting for. Both mean the page is
// out of date soon, at very different speeds.
const outstanding = computed<'running' | 'processing' | 'none'>(() => {
  const k = current.value;
  if (!k) return 'none';
  if (k.indexStatus === 'indexing') return 'running';
  return k.processingCount > 0 ? 'processing' : 'none';
});

// For the poll and for the parts of the page that ask for a refresh after
// their own action: a refresh that fails keeps the base that is shown
// (RANCH-40). A failed read used to come back as "nothing" and took the
// header off the page.
async function refreshQuietly(): Promise<void> {
  try {
    await refresh();
  } catch (err) {
    console.warn('[knowledge] refresh failed', err);
  }
}

const { pause, resume } = useIntervalFn(
  refreshQuietly,
  computed(() =>
    outstanding.value === 'running' ? POLL_RUNNING_MS : POLL_PROCESSING_MS,
  ),
  { immediate: false },
);

watch(
  outstanding,
  (state) => {
    if (state === 'none') pause();
    else resume();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  pause();
});

// Sources that an index run will actually push through LightRAG. Ones already
// indexed are only re-checked, so they cost nothing.
const toIndex = computed(() => {
  if (!current.value) return 0;
  return current.value.sourceCount - current.value.indexedCount;
});

const progressPercent = computed(() => {
  if (!current.value || current.value.sourceCount === 0) return 0;
  return Math.round(
    (current.value.indexedCount / current.value.sourceCount) * 100,
  );
});

async function handleIndex() {
  if (!current.value) return;

  // Re-indexing is what costs money (LLM over every unindexed document), and
  // people were pressing it "to be sure". Say exactly what will happen first.
  //
  // The count is a floor, not a promise: it is derived from what Ranch has
  // recorded, while the run asks LightRAG about every source and re-sends
  // whatever it no longer holds. After the LightRAG index is cleared this
  // dialog said "42 of 210" and then sent all 210, so the wording has to admit
  // that rather than quote a number it cannot guarantee.
  const total = current.value.sourceCount;
  // Sources LightRAG is still chunking are waited on, not re-sent, so they do
  // not belong in the "never confirmed" bucket that reads as work to redo.
  const processing = current.value.processingCount;
  const retrying = current.value.retryingCount;
  const neverConfirmed =
    toIndex.value - current.value.failedCount - retrying - processing;
  const breakdown = [
    `${current.value.failedCount} failed earlier`,
    ...(retrying > 0 ? [`${retrying} being retried`] : []),
    ...(processing > 0 ? [`${processing} still processing`] : []),
    `${neverConfirmed} never confirmed`,
  ].join(', ');
  const knownWork =
    toIndex.value === 0
      ? `All ${total} source${total === 1 ? ' is' : 's are'} marked indexed, so this run may only re-verify them.`
      : `At least ${toIndex.value} of ${total} source${total === 1 ? '' : 's'} will go through the LLM (${breakdown}).`;
  const description = `${knownWork} Every source is re-checked against LightRAG, and any it no longer holds is sent again - if the LightRAG index was cleared, that means all ${total}. This costs money and can take a while on a large base.`;

  const ok = await confirmStore.ask({
    title: `Index ${current.value.name}?`,
    description,
    confirmLabel: 'Start indexing',
    cancelLabel: 'Cancel',
  });
  if (!ok) return;

  indexing.value = true;
  indexError.value = null;
  try {
    await store.startIndex(current.value.id);
    await refresh();
    resume();
  } catch (err: unknown) {
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    indexError.value = e?.response?.data?.message ?? e?.message ?? 'Index failed';
  } finally {
    indexing.value = false;
  }
}

const tabs = computed(() => [
  { to: `/knowledges/${knowledgeId.value}`, label: 'Overview' },
  { to: `/knowledges/${knowledgeId.value}/sources`, label: 'Sources' },
  { to: `/knowledges/${knowledgeId.value}/graph`, label: 'Graph' },
  { to: `/knowledges/${knowledgeId.value}/query`, label: 'Query' },
]);

// Deliberately not NuxtLink's `active-class`. That prop appends classes rather
// than replacing them, so `border-primary` and the base `border-transparent`
// end up at equal specificity and the winner is decided by their order in the
// generated stylesheet, not by the markup - which is why the selected tab was
// never highlighted. Binding the whole class set on an explicit match removes
// the conflict. Exact comparison, because Overview's path is a prefix of every
// sibling's and a prefix match would light all four at once.
function isActive(to: string): boolean {
  return route.path.replace(/\/+$/, '') === to;
}

// The index error is a concatenation of one message per failed source, so on a
// large base it is a paragraph, not a line. Show the shape of it and let the
// full text be asked for.
const ERROR_PREVIEW_CHARS = 160;
const errorExpanded = ref(false);
const errorIsLong = computed(
  () => (current.value?.indexError?.length ?? 0) > ERROR_PREVIEW_CHARS,
);

// `indexing` on the row is a claim; whether a run actually exists is the
// API's `indexRunAlive`. A row left at `indexing` by a run that was rejected,
// timed out or lost to a deploy used to grey this button out for the whole
// four-hour budget cap, with nothing to wait for. Now that state is a
// Restart, and only a genuinely running task disables the button.
const runGone = computed(
  () =>
    current.value?.indexStatus === 'indexing' &&
    current.value.indexRunAlive === false,
);

const indexDisabled = computed(
  () =>
    indexing.value ||
    (current.value?.indexStatus === 'indexing' && !runGone.value),
);

const indexLabel = computed(() => {
  if (indexing.value) return 'Starting…';
  if (runGone.value) return 'Restart';
  if (current.value?.indexStatus === 'indexing') return 'Indexing…';
  return 'Index';
});

// Refreshed by the poll: `current` is replaced every few seconds while a run
// is in flight, so this recomputes without its own timer.
const runAgeMinutes = computed(() => {
  const started = current.value?.indexStartedAt;
  if (!started || current.value?.indexStatus !== 'indexing') return null;
  const ms = Date.now() - new Date(started).getTime();
  return Number.isNaN(ms) ? null : Math.max(0, Math.round(ms / 60_000));
});

// Whether the base can answer, and the isolation-era retrieval health —
// visible without leaving the header (FR-023). Derived from the row's
// counts: the source list endpoint pages at 200 and these numbers must not.
const canAnswer = computed(() => {
  const k = current.value;
  if (!k) return false;
  return (
    k.indexedCount > 0 &&
    (k.instanceState === 'ready' || k.migrationState !== 'done')
  );
});
const queuedCount = computed(() => {
  const k = current.value;
  if (!k) return 0;
  // Never sent and not failed: what the Index button will actually process.
  return Math.max(
    k.sourceCount -
      k.indexedCount -
      k.processingCount -
      k.failedCount -
      k.retryingCount,
    0,
  );
});

provide('knowledge-current', current);
provide('knowledge-refresh', refreshQuietly);
</script>

<template>
  <div class="flex min-w-0 flex-col gap-6">
    <NuxtLink
      to="/knowledges"
      class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      ← Back to Knowledges
    </NuxtLink>

    <LoadingRecord v-if="part.state === 'loading'" :cards="0" />
    <LoadingFailed
      v-else-if="part.state === 'failed'"
      what="This knowledge base"
      @retry="reload()"
    />
    <div v-else-if="current" class="flex items-start justify-between gap-4">
      <div class="min-w-0 flex-1">
        <h1 class="text-2xl font-semibold truncate">{{ current.name }}</h1>
        <div class="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <KnowledgeIndexStatusBadge
            :status="current.indexStatus"
            :processing="current.processingCount > 0"
          />
          <span>
            Indexed
            <span class="font-medium text-foreground">{{ current.indexedCount }}</span>
            / {{ current.sourceCount }}
          </span>
          <span
            v-if="current.processingCount"
            title="Handed to LightRAG and still being chunked. They are confirmed automatically as it finishes."
          >
            · {{ current.processingCount }} processing
          </span>
          <span
            v-if="current.retryingCount"
            title="Failed for a reason that passes (a model outage, a lost connection). The API retries them by itself."
          >
            · {{ current.retryingCount }} retrying
          </span>
          <span v-if="current.failedCount" class="text-destructive">
            · {{ current.failedCount }} failed
          </span>
          <span v-if="canAnswer" class="text-emerald-600">
            · ready to answer
          </span>
          <span
            v-else-if="current.instanceState === 'failed'"
            class="text-destructive"
          >
            · retrieval unavailable{{ current.instanceError ? `: ${current.instanceError}` : '' }}
          </span>
          <span v-else-if="current.instanceState === 'starting'">
            · retrieval starting…
          </span>
        </div>

        <div v-if="current.indexError" class="mt-2 max-w-3xl text-sm text-destructive">
          <p
            class="break-words"
            :class="{ 'line-clamp-2': errorIsLong && !errorExpanded }"
          >
            {{ current.indexError }}
          </p>
          <button
            v-if="errorIsLong"
            type="button"
            class="mt-1 text-xs underline underline-offset-2"
            @click="errorExpanded = !errorExpanded"
          >
            {{ errorExpanded ? 'Show less' : 'Show full error' }}
          </button>
        </div>
        <!-- Labelled at both ends: a bare line right under the error text
             read as the error's scrollbar on first sight. -->
        <div v-if="current.indexStatus === 'indexing'" class="mt-2 w-full max-w-md">
          <div class="flex items-center justify-between text-xs text-muted-foreground">
            <span>{{ progressPercent }}% indexed</span>
            <span>{{ current.indexedCount }} / {{ current.sourceCount }}</span>
          </div>
          <div
            class="mt-1 h-1.5 w-full overflow-hidden rounded bg-muted"
            role="progressbar"
            :aria-valuenow="progressPercent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="h-full bg-primary transition-all"
              :style="{ width: `${progressPercent}%` }"
            />
          </div>
        </div>
        <!-- Only while a migration run is actually executing: with instance
             isolation switched off, notStarted is the permanent, healthy
             state of every base and not worth a warning. -->
        <p
          v-if="current.migrationState === 'inProgress'"
          class="mt-1 text-xs text-amber-600"
        >
          This base is being re-processed into its own retrieval area —
          answers may be incomplete until it finishes.
        </p>
      </div>
      <div class="flex flex-col items-end gap-1">
        <Button v-if="!locked" :disabled="indexDisabled" @click="handleIndex">
          {{ indexLabel }}
        </Button>
        <span
          v-if="runAgeMinutes !== null && !runGone"
          class="text-xs text-muted-foreground"
        >
          started {{ runAgeMinutes }} min ago
        </span>
        <span v-if="runGone" class="max-w-56 text-right text-xs text-muted-foreground">
          The run that started this is gone. Restart picks up where it left
          off; nothing already indexed is re-sent.
        </span>
      </div>
    </div>

    <AccessNote v-if="locked" data-built-from>{{ note }}</AccessNote>

    <p v-if="indexError" class="text-xs text-destructive">{{ indexError }}</p>

    <!-- The decisive moment to explain Index: content exists but is not
         searchable yet. -->
    <div
      v-if="queuedCount > 0 && current?.indexStatus !== 'indexing'"
      class="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-amber-700"
    >
      {{ queuedCount }} {{ queuedCount === 1 ? 'source is' : 'sources are' }}
      not searchable yet<template v-if="!locked"> — press <span class="font-medium">Index</span> to
      process {{ queuedCount === 1 ? 'it' : 'them' }}</template>. Agents only see what
      has been indexed.
    </div>

    <nav class="flex gap-1 border-b">
      <NuxtLink
        v-for="tab in tabs"
        :key="tab.to"
        :to="tab.to"
        class="border-b-2 px-3 py-2 text-sm transition-colors"
        :class="
          isActive(tab.to)
            ? 'border-primary font-medium text-foreground'
            : 'border-transparent text-muted-foreground hover:text-foreground'
        "
      >
        {{ tab.label }}
      </NuxtLink>
    </nav>

    <NuxtPage />
  </div>
</template>
