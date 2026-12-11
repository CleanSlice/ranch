<script setup lang="ts">
import type { AgentOfferReasonTypes } from '#agent/domain';

/**
 * The New agent page when the form is closed (RANCH-64, FR-005), said before
 * any input so nobody fills in a form in vain: at the limit, with a quota of
 * 0, or with nothing offered to create from.
 */
const props = defineProps<{
  reason: AgentOfferReasonTypes;
  quota: { quota: number; owned: number } | null;
}>();

const format = useFormat();

const ICONS: Record<AgentOfferReasonTypes, string> = {
  quota_reached: 'gauge',
  quota_zero: 'lock',
  no_templates: 'layout-template',
};
const icon = computed(() => ICONS[props.reason]);
</script>

<template>
  <section
    class="mx-auto flex w-full max-w-xl flex-col items-center gap-3 rounded-2xl border border-dashed bg-card/40 px-6 py-12 text-center"
    :data-create-closed="reason"
  >
    <div
      class="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground"
      aria-hidden="true"
    >
      <Icon :name="icon" :size="22" />
    </div>
    <h2 class="text-base font-semibold">{{ $t(`create.closed_${reason}_title`) }}</h2>
    <p class="max-w-sm text-sm text-muted-foreground">
      <template v-if="reason === 'quota_reached'">
        {{
          $t(
            'create.closed_quota_reached',
            { owned: format.number(quota?.owned ?? 0), quota: format.number(quota?.quota ?? 0) },
            quota?.quota ?? 0,
          )
        }}
      </template>
      <template v-else>{{ $t(`create.closed_${reason}`) }}</template>
    </p>
    <NuxtLinkLocale
      to="/agents"
      class="mt-3 inline-flex items-center gap-1.5 rounded-full border bg-background px-4 py-2 text-sm font-medium transition hover:bg-muted"
    >
      <Icon name="arrow-left" :size="14" />
      {{ $t('create.back') }}
    </NuxtLinkLocale>
  </section>
</template>
