<script setup lang="ts">
/** Browser notifications on the profile page (RANCH-112): one switch, and why it cannot be on. */
const { state, refresh, turnOn, turnOff } = useNoticeSwitch();
onMounted(refresh);
</script>

<template>
  <LayoutSwitchRow
    :on="state === 'on'"
    :label="$t('notices.label')"
    :hint="$t(`notices.${state}`)"
    :disabled="state === 'unsupported'"
    data-testid="notices-switch"
    @toggle="state === 'on' ? turnOff() : turnOn()"
  />
</template>
