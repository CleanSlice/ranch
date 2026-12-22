<script setup lang="ts">
import type { GrowthPageDto } from '#api/data';
import { Card, CardContent } from '#theme/components/ui/card';
import { formatCalendarDay, formatNumber } from '#common/utils/format';
import { barPercent, gapLabel, TONE_CLASS, toneOf } from '#growth/utils/progress';

const props = defineProps<{ page: GrowthPageDto }>();

const goal = computed(() => props.page.goal!);
const head = computed(() => props.page.headline!);
const start = computed(() => formatCalendarDay(goal.value.startDate));
</script>

<template>
  <Card class="gap-0 py-5" data-growth-goal>
    <CardContent class="flex flex-col gap-3">
      <div class="text-muted-foreground flex flex-wrap justify-between gap-2 text-sm">
        <span class="text-foreground">New stars since {{ start }}</span>
        <span>
          Goal {{ formatNumber(goal.target) }} by {{ formatCalendarDay(goal.endDate) }} ·
          {{ goal.daysLeft }} days left
        </span>
      </div>
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="text-5xl font-semibold tabular-nums">{{ formatNumber(head.newStars) }}</span>
        <span class="text-muted-foreground text-2xl">/ {{ formatNumber(goal.target) }}</span>
        <span class="rounded-md px-2 py-0.5 text-sm font-medium" :class="TONE_CLASS[toneOf(head.gap)]">
          {{ gapLabel(head.gap) }}
        </span>
      </div>
      <div
        class="bg-muted relative h-2 rounded-full"
        role="progressbar"
        :aria-valuenow="head.newStars"
        aria-valuemin="0"
        :aria-valuemax="goal.target"
        :aria-label="`${head.newStars} of ${goal.target} new stars; plan to date ${head.planToDate}`"
      >
        <div class="bg-chart-1 h-full rounded-full" :style="{ width: `${barPercent(head.newStars, goal.target)}%` }" />
        <div
          class="bg-foreground absolute -top-1 h-4 w-0.5"
          :style="{ left: `${barPercent(head.planToDate, goal.target)}%` }"
          aria-hidden="true"
        />
      </div>
      <div class="text-muted-foreground flex flex-wrap justify-between gap-2 text-xs">
        <span>
          Plan to date <b class="text-foreground">{{ formatNumber(head.planToDate) }}</b> (tick) ·
          {{ formatNumber(head.totalStars) }} stars in total, {{ formatNumber(head.starsBefore) }} before {{ start }}
        </span>
        <span v-if="head.neededPerWeek !== null">Needed from here: about {{ formatNumber(head.neededPerWeek) }} a week</span>
        <span v-else-if="head.newStars >= goal.target">Goal reached</span>
      </div>
    </CardContent>
  </Card>
</template>
