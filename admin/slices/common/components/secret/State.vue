<script setup lang="ts">
import { IconLock, IconLockOpen } from '@tabler/icons-vue';

/**
 * Whether a stored secret holds a value. A secret is write-only for
 * everybody, the Owner included (CLEAN-275): the API answers with a flag,
 * never the value or any part of it, so this is all a page can say about one.
 * One look for it on every page that has a secret.
 */
defineProps<{ set: boolean }>();
</script>

<template>
  <span
    class="inline-flex items-center gap-1 text-xs"
    :class="set ? 'text-foreground' : 'text-muted-foreground'"
    :data-secret-state="set ? 'set' : 'unset'"
  >
    <IconLock v-if="set" class="size-3.5 shrink-0" aria-hidden="true" />
    <IconLockOpen v-else class="size-3.5 shrink-0" aria-hidden="true" />
    {{ set ? 'Set' : 'Not set' }}
  </span>
</template>
