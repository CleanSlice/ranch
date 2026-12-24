<script setup lang="ts">
/** A card with one setting: its name, what it does now, and a switch. */
defineOptions({ inheritAttrs: false });
defineProps<{ on: boolean; label: string; hint: string; disabled?: boolean }>();
defineEmits<{ toggle: [] }>();
const hintId = useId();
</script>

<template>
  <section class="switch-row flex flex-wrap items-center gap-x-4 gap-y-2">
    <div class="min-w-0 flex-[1_1_220px]">
      <p class="m-0 text-sm font-medium">{{ label }}</p>
      <p :id="hintId" class="m-0 mt-1 text-xs text-muted-foreground" aria-live="polite">{{ hint }}</p>
    </div>
    <button
      type="button"
      role="switch"
      :aria-checked="on"
      :aria-label="label"
      :aria-describedby="hintId"
      :disabled="disabled"
      class="switch-row__track"
      :class="{ 'switch-row__track--on': on }"
      v-bind="$attrs"
      @click="$emit('toggle')"
    >
      <span class="switch-row__thumb" aria-hidden="true" />
    </button>
  </section>
</template>

<style scoped>
.switch-row {
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 18px;
  background: rgba(22, 17, 28, 0.72);
  padding: 14px 18px 14px 26px;
}
@media (max-width: 479px) {
  .switch-row {
    padding-inline: 18px;
  }
}
.switch-row__track {
  position: relative;
  flex: none;
  width: 44px;
  height: 26px;
  border-radius: 9999px;
  background: var(--muted);
  border: 1px solid var(--border);
  transition: background-color 0.15s;
}
.switch-row__track:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.switch-row__track--on {
  background: var(--primary);
}
.switch-row__track:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.switch-row__thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  border-radius: 9999px;
  background: var(--background);
  transition: transform 0.15s;
}
.switch-row__track--on .switch-row__thumb {
  transform: translateX(18px);
}
@media (prefers-reduced-motion: reduce) {
  .switch-row__track,
  .switch-row__thumb {
    transition: none;
  }
}
</style>
