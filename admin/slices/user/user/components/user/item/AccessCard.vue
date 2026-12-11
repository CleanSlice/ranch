<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next';

/**
 * One card of a profile's Access section (RANCH-65): an icon tile, a title,
 * a line on what it is about, and two or three label/value rows. Only the
 * face: what opens behind it (a sheet with the editor) is the caller's,
 * through `open`. The chevron is the button; a click anywhere else on the
 * card does the same for the pointer.
 */
interface IAccessCardRow {
  label: string;
  value: string;
  /** Marks the value for a test or a check, as `data-access-card-value`. */
  key?: string;
  tone?: 'default' | 'warning';
}

type Tone = 'peach' | 'lavender' | 'mint' | 'sky';

defineProps<{
  title: string;
  description: string;
  /** The chevron's name, e.g. "Open agent access". */
  openLabel: string;
  tone: Tone;
  rows?: IAccessCardRow[];
  isNew?: boolean;
}>();

const emit = defineEmits<{ open: [] }>();

const tiles: Record<Tone, string> = {
  peach: 'bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300',
  lavender: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  mint: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  sky: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
};
</script>

<template>
  <article
    class="group flex cursor-pointer flex-col gap-4 rounded-2xl border bg-card p-6 text-card-foreground transition hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-lg"
    @click="emit('open')"
  >
    <div class="flex items-start justify-between">
      <div
        class="flex size-16 items-center justify-center rounded-2xl [&_svg]:size-8"
        :class="tiles[tone]"
        aria-hidden="true"
      >
        <slot name="icon" />
      </div>
      <button
        type="button"
        class="flex size-9 items-center justify-center rounded-full border text-foreground/80 transition-colors group-hover:bg-foreground group-hover:text-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        :aria-label="openLabel"
        data-access-card-open
        @click.stop="emit('open')"
      >
        <ChevronRight class="size-4" aria-hidden="true" />
      </button>
    </div>

    <div class="flex flex-col gap-1.5">
      <div class="flex items-center gap-2.5">
        <h3 class="text-xl font-semibold">{{ title }}</h3>
        <span
          v-if="isNew"
          class="rounded-full bg-foreground px-2 py-0.5 text-[11px] font-semibold tracking-wide text-background uppercase"
        >
          New
        </span>
      </div>
      <p class="text-[15px] leading-normal text-muted-foreground">{{ description }}</p>
    </div>

    <div class="mt-auto flex flex-col gap-2 border-t pt-3.5 text-sm">
      <slot>
        <div v-for="row in rows" :key="row.label" class="flex justify-between gap-3">
          <span class="text-muted-foreground">{{ row.label }}</span>
          <span
            class="text-right font-medium tabular-nums"
            :class="row.tone === 'warning' ? 'text-amber-700 dark:text-amber-400' : ''"
            :data-access-card-value="row.key"
          >
            {{ row.value }}
          </span>
        </div>
      </slot>
    </div>
  </article>
</template>
