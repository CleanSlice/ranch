<script setup lang="ts">
/**
 * The pass stub: the installation's fleet (CLEAN-217). Agents are the
 * installation's. The cluster's free slots are not shown here (RANCH-62):
 * they are the cluster's headroom, not the person's, and read as a limit.
 */
defineProps<{
  agents: number;
  running: number;
}>();
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="profile-fleet__caption flex items-baseline justify-between gap-3">
      <span>{{ $t('profile.fleet') }}</span>
      <span>{{ $t('profile.poll') }}</span>
    </div>

    <dl class="m-0 grid grid-cols-2 gap-3">
      <div class="flex flex-col gap-0.5">
        <dt class="text-[12.5px] text-muted-foreground">
          {{ $t('profile.agents', { count: agents }, agents) }}
        </dt>
        <dd class="profile-fleet__number order-first m-0" data-fleet-agents>{{ agents }}</dd>
      </div>
      <div class="flex flex-col gap-0.5">
        <dt class="text-[12.5px] text-muted-foreground">{{ $t('profile.running') }}</dt>
        <dd class="profile-fleet__number order-first m-0" data-fleet-running>{{ running }}</dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.profile-fleet__caption {
  font-family: 'Geist Mono', ui-monospace, monospace;
  font-size: 10.5px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted-foreground);
}
.profile-fleet__number {
  font-family: DotGothic16, 'Geist Mono', monospace;
  font-size: 34px;
  line-height: 1;
}
</style>
