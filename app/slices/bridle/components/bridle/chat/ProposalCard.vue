<script setup lang="ts">
import type { IBridleProposalRow, IBridleProposalSnapshot } from '#bridle/domain';
import { useFormat } from '#common/composables/useFormat';

/**
 * A file change proposal in the app chat (CLEAN-112) — read-only twin of the
 * admin card: the write tools are operator-only and this console has no
 * Files tab, so there is nothing to act on here. Copy goes through `$t`.
 */
const props = defineProps<{ proposal: IBridleProposalSnapshot }>();

const format = useFormat();

type Row = { kind: 'hunk' | 'context' | 'add' | 'remove'; line: number | null; text: string };
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Unified diff → rows; only what a bounded inline diff needs. */
function parse(patch: string): Row[] {
  const rows: Row[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const raw of patch.split('\n')) {
    const m = HUNK.exec(raw);
    if (m) {
      oldLine = Number(m[1]);
      newLine = Number(m[2]);
      inHunk = true;
      rows.push({ kind: 'hunk', line: null, text: raw });
      continue;
    }
    if (!inHunk || raw.startsWith('\\')) continue;
    const mark = raw[0];
    const text = raw.slice(1);
    if (mark === '+') {
      rows.push({ kind: 'add', line: newLine, text });
      newLine++;
    } else if (mark === '-') {
      rows.push({ kind: 'remove', line: oldLine, text });
      oldLine++;
    } else if (mark === ' ') {
      rows.push({ kind: 'context', line: newLine, text });
      oldLine++;
      newLine++;
    }
  }
  return rows;
}

const rows = computed(() => (props.proposal.inlineDiff ? parse(props.proposal.inlineDiff) : []));
const isSet = computed(() => props.proposal.kind === 'set');
const counts = computed(() => props.proposal.counts);

const actedTime = computed(() => format.clock(props.proposal.actedAt));

/** One decimal in kilobytes: a proposal is often a small file. */
const size = (bytes: number) => format.size(bytes, true);

// A value the console knows is shown through its key. One it does not know —
// the API can add them — is shown as received rather than hidden.
const MODE_KEYS: Record<NonNullable<IBridleProposalSnapshot['mode']>, string> = {
  merge: 'proposal.mode_merge',
  replace: 'proposal.mode_replace',
};
const ACTION_KEYS: Record<IBridleProposalRow['action'], string> = {
  add: 'proposal.action_add',
  change: 'proposal.action_change',
  unchanged: 'proposal.action_unchanged',
  remove: 'proposal.action_remove',
  skip: 'proposal.action_skip',
};
const modeKey = computed(() => MODE_KEYS[props.proposal.mode ?? 'merge'] ?? null);
const actionKey = (action: IBridleProposalRow['action']): string | null =>
  ACTION_KEYS[action] ?? null;
</script>

<template>
  <div
    :data-proposal-id="proposal.id"
    :data-proposal-status="proposal.status"
    class="w-full min-w-[16rem] max-w-[660px] overflow-hidden rounded-2xl border bg-[#1f1726] text-[13px] text-foreground"
    :class="proposal.status === 'pending' ? 'border-[rgba(242,163,110,0.45)]' : 'border-white/10'"
  >
    <div class="flex flex-wrap items-center gap-2 border-b border-white/[0.08] px-4 py-3">
      <Icon name="file" :size="16" class="shrink-0 text-primary" aria-hidden="true" />
      <template v-if="isSet">
        <span class="font-medium">{{ $t('proposal.import_into', { name: proposal.agentName }) }}</span>
        <span class="text-muted-foreground">· {{ modeKey ? $t(modeKey) : proposal.mode }}</span>
      </template>
      <template v-else>
        <span class="truncate text-sm font-semibold" :title="proposal.path ?? ''">{{ proposal.path }}</span>
        <span v-if="proposal.firstChangedLine" class="text-muted-foreground">
          · {{ $t('proposal.line', { n: proposal.firstChangedLine }) }}
        </span>
      </template>
      <span class="ml-auto whitespace-nowrap text-muted-foreground">
        <template v-if="isSet && counts">
          +{{ format.number(counts.add) }} · ~{{ format.number(counts.change) }}<template v-if="proposal.mode === 'replace'"> · −{{ format.number(counts.remove) }}</template>
        </template>
        <template v-else-if="proposal.diffStatus === 'too_large'">{{ $t('proposal.too_large') }}</template>
        <template v-else-if="proposal.diffStatus === 'binary'">{{ $t('proposal.binary') }}</template>
        <template v-else>+{{ format.number(proposal.additions ?? 0) }} −{{ format.number(proposal.deletions ?? 0) }}</template>
      </span>
    </div>

    <div v-if="!isSet && rows.length" class="max-h-64 overflow-auto py-2 font-mono text-[12.5px] leading-[1.75]">
      <div
        v-for="(row, i) in rows"
        :key="i"
        class="flex gap-2 whitespace-pre px-2"
        :class="[
          row.kind === 'add' && 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
          row.kind === 'remove' && 'bg-destructive/15 text-destructive',
          row.kind === 'hunk' && 'bg-muted/60 text-muted-foreground',
        ]"
      >
        <span class="w-8 shrink-0 select-none text-right text-muted-foreground">{{ row.line ?? '' }}</span>
        <span class="w-3 shrink-0 select-none">{{ row.kind === 'add' ? '+' : row.kind === 'remove' ? '−' : '' }}</span>
        <span class="min-w-0 flex-1 overflow-x-auto">{{ row.text }}</span>
      </div>
    </div>
    <div v-else-if="!isSet" class="px-4 py-3 text-muted-foreground">
      <template v-if="proposal.diffStatus === 'too_large'">
        {{ $t('proposal.too_large_body', { size: size(proposal.proposedBytes) }) }}
      </template>
      <template v-else-if="proposal.diffStatus === 'binary'">
        {{ $t('proposal.binary_body', { size: size(proposal.proposedBytes) }) }}
      </template>
      <template v-else>
        {{ $t('proposal.large_change', { lines: format.number(proposal.changedLines ?? 0), size: size(proposal.proposedBytes) }) }}
      </template>
    </div>
    <div v-else class="px-4 py-3">
      <div class="max-h-56 overflow-auto font-mono text-[11px] leading-5">
        <div v-for="row in proposal.rows" :key="row.path" class="flex gap-2">
          <span
            class="w-16 shrink-0 rounded px-1 text-center"
            :class="[
              row.action === 'add' && 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
              row.action === 'change' && 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
              row.action === 'remove' && 'bg-destructive/15 text-destructive',
              row.action === 'skip' && 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
            ]"
          >{{ actionKey(row.action) ? $t(actionKey(row.action)!) : row.action }}</span>
          <span class="truncate" :title="row.path">{{ row.path }}</span>
          <span class="ml-auto shrink-0 text-muted-foreground">{{ size(row.size) }}</span>
        </div>
        <p v-if="proposal.more > 0" class="text-muted-foreground">{{ $t('proposal.more', { n: proposal.more }) }}</p>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2 border-t border-white/[0.08] px-4 py-2.5 text-muted-foreground">
      <span v-if="proposal.status === 'pending'" class="text-primary">{{ $t('proposal.pending') }}</span>
      <span v-else-if="proposal.status === 'applied'" class="text-emerald-700 dark:text-emerald-300">
        ✓ {{ $t('proposal.applied') }}<template v-if="actedTime"> · {{ actedTime }}</template>
        <template v-if="proposal.restartRequired"> · {{ $t('proposal.restart_hint') }}</template>
      </span>
      <span v-else-if="proposal.status === 'skipped'">{{ $t('proposal.skipped') }}<template v-if="actedTime"> · {{ actedTime }}</template></span>
      <span v-else-if="proposal.status === 'stale'" class="text-amber-700 dark:text-amber-300">{{ $t('proposal.stale') }}</span>
      <span v-else class="text-destructive">{{ $t('proposal.refused') }}<template v-if="proposal.reason">: {{ proposal.reason }}</template></span>
    </div>
  </div>
</template>
