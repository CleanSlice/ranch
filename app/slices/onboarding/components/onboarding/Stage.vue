<script setup lang="ts">
/** The person's orbit with one agent on it: dim while it launches, lit once it is there. */
defineProps<{
  label: string;
  ini: string;
  name: string;
  lit: boolean;
  /** Launch steps passed; the node brightens with each. */
  progress?: number;
}>();
</script>

<template>
  <div role="img" :aria-label="label" class="ob-stage">
    <div v-for="i in 3" :key="i" class="ob-ring" :class="`ob-ring--${i}`" />
    <img src="/landing/brand/orbit-mark.webp" alt="" class="ob-stage__mark" />
    <span v-if="lit" class="ob-halo" />
    <span
      class="ob-node ob-stage__node"
      :class="{ 'is-lit': lit }"
      :style="{ opacity: lit ? 1 : 0.55 + (progress ?? 0) * 0.08 }"
    >{{ ini }}</span>
    <span class="ob-stage__name">{{ name }}</span>
  </div>
</template>
