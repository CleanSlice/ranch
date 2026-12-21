<script setup lang="ts">
/**
 * A tracker cell that is a dashed button until pressed, then an input:
 * Enter or leaving it saves, Escape leaves without saving. A plan that is
 * not a whole number of 0 or more is not sent.
 */
import { formatNumber } from '#common/utils/format';

const props = defineProps<{ kind: 'plan' | 'note'; value: number | string | null; label: string }>();
const emit = defineEmits<{ save: [number | string | null] }>();

const editing = ref(false);
const draft = ref('');
const input = ref<HTMLInputElement | null>(null);
let cancelled = false;

async function start() {
  draft.value = props.value === null ? '' : String(props.value);
  cancelled = false;
  editing.value = true;
  await nextTick();
  input.value?.focus();
  input.value?.select();
}

function finish() {
  if (!editing.value) return;
  editing.value = false;
  if (cancelled) return;
  const text = draft.value.trim();
  if (props.kind === 'plan') {
    if (text === '') return props.value === null ? undefined : emit('save', null);
    const n = Number(text);
    if (!Number.isInteger(n) || n < 0 || n === props.value) return;
    emit('save', n);
    return;
  }
  const note = text || null;
  if (note !== (props.value || null)) emit('save', note);
}

function cancel() {
  cancelled = true;
  editing.value = false;
}

const shown = computed(() =>
  props.kind === 'plan' ? (props.value === null ? '—' : formatNumber(props.value as number)) : (props.value as string | null),
);
</script>

<template>
  <input
    v-if="editing"
    ref="input"
    v-model="draft"
    :inputmode="kind === 'plan' ? 'numeric' : 'text'"
    :maxlength="kind === 'note' ? 500 : undefined"
    :aria-label="label"
    class="border-ring bg-background h-8 w-full rounded-md border px-2 text-sm"
    :class="kind === 'plan' ? 'text-right tabular-nums' : ''"
    @keydown.enter.prevent="finish"
    @keydown.esc.prevent="cancel"
    @blur="finish"
  />
  <button
    v-else
    type="button"
    :aria-label="label"
    class="hover:border-ring min-h-8 w-full rounded-md border border-dashed px-2 py-1 text-sm"
    :class="[
      kind === 'plan' ? 'text-right tabular-nums' : 'text-left',
      kind === 'note' && shown ? 'border-transparent' : '',
      !shown ? 'text-muted-foreground' : '',
    ]"
    @click="start"
  >
    {{ shown || 'Add note' }}
  </button>
</template>
