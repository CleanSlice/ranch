<script setup lang="ts">
import type { GrowthPageDto } from '#api/data';
import { Card, CardContent } from '#theme/components/ui/card';
import { signed, weekDiffLabel, toneOf } from '#growth/utils/progress';

const props = defineProps<{ page: GrowthPageDto }>();
const week = computed(() => props.page.thisWeek);
</script>

<template>
  <Card class="gap-0 py-5" data-growth-this-week>
    <CardContent class="flex flex-col gap-2">
      <template v-if="week">
        <span class="text-muted-foreground text-sm">This week · {{ week.week }}, day {{ week.day }} of 7</span>
        <span class="text-3xl font-semibold tabular-nums">{{ signed(week.stars) }}</span>
        <span class="text-sm">
          Week plan {{ signed(week.plan) }} ·
          <b :class="toneOf(week.diff) === 'bad' ? 'text-red-600' : 'text-emerald-600'">{{ weekDiffLabel(week.diff) }}</b>
        </span>
        <div class="mt-1 grid grid-cols-7 gap-1" aria-hidden="true">
          <span v-for="d in 7" :key="d" class="h-1.5 rounded-full" :class="d <= week.day ? 'bg-chart-1' : 'bg-muted'" />
        </div>
      </template>
      <span v-else class="text-muted-foreground text-sm">Today is outside the goal's dates.</span>
    </CardContent>
  </Card>
</template>
