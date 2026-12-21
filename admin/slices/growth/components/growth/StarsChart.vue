<script setup lang="ts">
/**
 * New stars, cumulative, against the plan (RANCH-89): plain SVG (research R7).
 * Week `i` is drawn at `i` and stands for that week's end; activities sit on
 * their day inside their week. One focusable target per week carries its
 * figures for a screen reader and opens the tooltip on hover and focus.
 */
import type { GrowthPageDto } from '#api/data';
import { Card, CardContent, CardHeader, CardTitle } from '#theme/components/ui/card';
import { formatCalendarDay, formatNumber } from '#common/utils/format';
import { CHANNEL_LABELS } from '#growth/utils/channels';
import { dateIndex, linePath, niceMax, ticks, tooltipSide } from '#growth/utils/chart';

const props = defineProps<{ page: GrowthPageDto }>();

const W = 560;
const H = 300;
const PAD = { left: 38, right: 14, top: 28, bottom: 22 };
const innerW = W - PAD.left - PAD.right;
const innerH = H - PAD.top - PAD.bottom;

const weeks = computed(() => props.page.stars);
const mondays = computed(() => weeks.value.map((w) => w.monday));
const top = computed(() =>
  niceMax(Math.max(props.page.goal?.target ?? 0, ...weeks.value.map((w) => Math.max(w.plan, w.actual ?? 0)))),
);
const step = computed(() => (weeks.value.length > 1 ? innerW / (weeks.value.length - 1) : 0));
const x = (index: number) => PAD.left + index * step.value;
const y = (value: number) => PAD.top + (1 - value / top.value) * innerH;

const planPath = computed(() => linePath(weeks.value.map((w, i) => ({ x: x(i), y: y(w.plan) }))));
const actualPoints = computed(() =>
  weeks.value.flatMap((w, i) => (w.actual === null ? [] : [{ x: x(i), y: y(w.actual), value: w.actual }])),
);
const actualPath = computed(() => linePath(actualPoints.value));
const last = computed(() => actualPoints.value.at(-1));

const today = computed(() => props.page.goal?.today ?? '');
const todayX = computed(() => x(dateIndex(today.value, mondays.value)));

const markers = computed(() =>
  props.page.activities.map((a) => ({ ...a, x: x(dateIndex(a.date, mondays.value)) })),
);
const nextPlanned = computed(() => markers.value.find((a) => a.planned));

const hovered = ref<number | null>(null);
const tip = computed(() => {
  if (hovered.value === null) return null;
  const w = weeks.value[hovered.value];
  return { ...w, left: (x(hovered.value) / W) * 100, side: tooltipSide(x(hovered.value), W) };
});
const weekLabel = (i: number) => {
  const w = weeks.value[i];
  const actual = w.actual === null ? 'not started' : `${formatNumber(w.actual)} new stars`;
  return `${w.week}, week of ${formatCalendarDay(w.monday)}: ${actual}, plan ${formatNumber(w.plan)}`;
};
</script>

<template>
  <Card class="gap-2" data-growth-stars>
    <CardHeader class="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle class="text-base">New stars, cumulative, against the plan</CardTitle>
      <div class="text-muted-foreground flex items-center gap-3 text-xs" aria-hidden="true">
        <span class="flex items-center gap-1"><span class="bg-chart-1 h-0.5 w-3" />Actual</span>
        <span class="flex items-center gap-1"><span class="border-muted-foreground w-3 border-t border-dashed" />Plan</span>
        <span class="flex items-center gap-1"><span class="size-2 rounded-full bg-violet-500" />Activity</span>
      </div>
    </CardHeader>
    <CardContent class="relative overflow-x-auto">
      <svg :viewBox="`0 0 ${W} ${H}`" class="h-auto w-full min-w-[520px] md:min-w-0" role="group" aria-label="New stars by week against the plan">
        <rect :x="todayX" :y="PAD.top" :width="Math.max(0, W - PAD.right - todayX)" :height="innerH" class="fill-muted/60" />
        <g v-for="t in ticks(top)" :key="t">
          <line :x1="PAD.left" :x2="W - PAD.right" :y1="y(t)" :y2="y(t)" class="stroke-border" stroke-width="0.5" />
          <text :x="PAD.left - 6" :y="y(t) + 3" text-anchor="end" class="fill-muted-foreground text-[8px]">{{ formatNumber(t) }}</text>
        </g>
        <text
          v-for="(w, i) in weeks"
          :key="w.week"
          :x="x(i)"
          :y="H - 6"
          text-anchor="middle"
          class="text-[8px]"
          :class="w.monday <= today && today < (weeks[i + 1]?.monday ?? '9999') ? 'fill-foreground font-semibold' : 'fill-muted-foreground'"
        >
          {{ w.week }}
        </text>

        <line :x1="todayX" :x2="todayX" :y1="PAD.top - 6" :y2="PAD.top + innerH" class="stroke-muted-foreground" stroke-width="0.75" />
        <text :x="todayX" :y="PAD.top - 9" text-anchor="middle" class="fill-muted-foreground text-[7px]">
          Today · {{ formatCalendarDay(today) }}
        </text>

        <path :d="planPath" fill="none" class="stroke-muted-foreground" stroke-width="1" stroke-dasharray="3 3" />
        <path :d="actualPath" fill="none" class="stroke-chart-1" stroke-width="1.75" />
        <circle v-for="p in actualPoints" :key="p.x" :cx="p.x" :cy="p.y" r="2.2" class="fill-chart-1" />
        <text v-if="last" :x="last.x + 5" :y="last.y - 5" class="fill-foreground text-[8px] font-semibold">
          {{ formatNumber(last.value) }}
        </text>

        <g v-for="a in markers" :key="a.id">
          <line :x1="a.x" :x2="a.x" :y1="PAD.top + 6" :y2="PAD.top + innerH" class="stroke-violet-400" stroke-width="0.5" stroke-dasharray="2 2" />
          <circle :cx="a.x" :cy="PAD.top + 6" r="3" :class="a.planned ? 'fill-background stroke-violet-500' : 'fill-violet-500'" stroke-width="1" />
        </g>
        <text v-if="nextPlanned" :x="nextPlanned.x + 6" :y="PAD.top + 9" class="fill-violet-600 text-[7px]">
          {{ nextPlanned.note || CHANNEL_LABELS[nextPlanned.channel] }} · planned
        </text>

        <rect
          v-for="(w, i) in weeks"
          :key="`hit-${w.week}`"
          :x="x(i) - step / 2"
          :y="PAD.top"
          :width="step || innerW"
          :height="innerH"
          fill="transparent"
          tabindex="0"
          role="img"
          :aria-label="weekLabel(i)"
          class="focus:outline-none focus-visible:stroke-ring"
          @mouseenter="hovered = i"
          @mouseleave="hovered = null"
          @focus="hovered = i"
          @blur="hovered = null"
        />
      </svg>
      <div
        v-if="tip"
        class="bg-popover text-popover-foreground pointer-events-none absolute top-6 z-10 rounded-md border px-2 py-1 text-xs shadow-sm"
        :style="tip.side === 'right' ? { left: `calc(${tip.left}% + 12px)` } : { right: `calc(${100 - tip.left}% + 12px)` }"
      >
        <div class="font-medium">{{ tip.week }} · {{ formatCalendarDay(tip.monday) }}</div>
        <div>Actual {{ tip.actual === null ? '—' : formatNumber(tip.actual) }}</div>
        <div class="text-muted-foreground">Plan {{ formatNumber(tip.plan) }}</div>
      </div>
    </CardContent>
  </Card>
</template>
