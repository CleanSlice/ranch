<script setup lang="ts">
import type { GrowthPageDto } from '#api/data';
import { Card, CardContent, CardHeader, CardTitle } from '#theme/components/ui/card';
import { formatNumber, formatPercent } from '#common/utils/format';
import { barPercent } from '#growth/utils/progress';

const props = defineProps<{ page: GrowthPageDto }>();
const store = useGrowthStore();

const PLACES = [
  ['hero', 'Hero'],
  ['header', 'Header'],
  ['closing', 'Closing'],
  ['footer', 'Footer'],
  ['menu', 'Menu'],
] as const;

const funnel = computed(() => props.page.funnel);
const clicks = computed(() => {
  const c = funnel.value?.clicks;
  return c ? PLACES.reduce((sum, [key]) => sum + c[key], 0) : null;
});
// Bars share one scale: the widest step is 100%.
const widest = computed(() => Math.max(1, funnel.value?.visitors ?? 0, clicks.value ?? 0, funnel.value?.newStars ?? 0));
const dash = (v: number | null | undefined) => (v === null || v === undefined ? '—' : formatNumber(v));
</script>

<template>
  <Card class="gap-3" data-growth-funnel>
    <CardHeader class="flex flex-row items-center justify-between">
      <CardTitle class="text-base">Site funnel</CardTitle>
      <span class="text-muted-foreground text-xs">{{ store.period === 'week' ? 'this week' : 'goal period' }}</span>
    </CardHeader>
    <CardContent v-if="funnel" class="flex flex-col gap-3 text-sm">
      <div>
        <div class="flex justify-between"><span>Site visitors</span><b class="tabular-nums">{{ dash(funnel.visitors) }}</b></div>
        <div class="bg-chart-3 mt-1 h-5 rounded" :style="{ width: `${Math.max(2, barPercent(funnel.visitors, widest))}%` }" />
      </div>
      <div>
        <div class="flex justify-between">
          <span>Clicked a GitHub link</span>
          <span>
            <b class="tabular-nums">{{ dash(clicks) }}</b>
            <span v-if="clicks !== null && funnel.visitors" class="text-muted-foreground"> · {{ formatPercent(clicks / funnel.visitors) }}</span>
          </span>
        </div>
        <div class="bg-chart-3 mt-1 h-5 rounded" :style="{ width: `${Math.max(2, barPercent(clicks, widest))}%` }" />
        <div v-if="funnel.clicks" class="mt-2 flex flex-wrap gap-1.5">
          <span v-for="[key, label] in PLACES" :key="key" class="bg-muted rounded-md px-2 py-0.5 text-xs">
            {{ label }} <b>{{ formatNumber(funnel.clicks[key]) }}</b>
          </span>
        </div>
      </div>
      <div>
        <div class="flex justify-between"><span>New stars, all sources</span><b class="tabular-nums">{{ formatNumber(funnel.newStars) }}</b></div>
        <div class="bg-chart-1 mt-1 h-5 rounded" :style="{ width: `${Math.max(2, barPercent(funnel.newStars, widest))}%` }" />
      </div>
      <p class="text-muted-foreground text-xs">
        Stars also come from Telegram and other links that skip the site, so the last step is not a strict subset of the clicks.
      </p>
      <dl class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t pt-3">
        <dt>Video opened / finished</dt>
        <dd class="tabular-nums">{{ dash(funnel.videoOpened) }} / {{ dash(funnel.videoFinished) }}</dd>
        <dt>Questions to the demo agent</dt>
        <dd class="tabular-nums">{{ dash(funnel.demoQuestions) }}</dd>
        <dt>Install prompt copied</dt>
        <dd class="tabular-nums">{{ dash(funnel.installCopied) }}</dd>
      </dl>
    </CardContent>
    <CardContent v-else class="text-muted-foreground text-sm">Not connected: set the analytics host and key in Settings → Growth.</CardContent>
  </Card>
</template>
