<script setup lang="ts">
import type { NuxtError } from '#app';

/**
 * The page for an address with nothing behind it, and for a page that failed
 * (RANCH-46). The server answers an unknown address with a real 404 before
 * any page renders (`slices/setup/i18n/server/middleware/address.ts`), and
 * this is what it shows: in the language of the address, with a way home in
 * that language. The words live in the `setup/error` slice.
 */
const props = defineProps<{ error: NuxtError }>();

const notFound = computed(() => props.error.statusCode === 404);
const prefix = computed(() => (notFound.value ? 'not_found' : 'failed'));

useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] });
</script>

<template>
  <main
    class="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-4 text-center text-foreground"
  >
    <p v-if="notFound" class="font-mono text-sm tracking-widest text-muted-foreground">
      {{ $t('not_found.code') }}
    </p>
    <h1 class="text-2xl font-semibold">{{ $t(`${prefix}.title`) }}</h1>
    <p class="max-w-md text-muted-foreground">{{ $t(`${prefix}.lede`) }}</p>
    <NuxtLinkLocale
      to="/"
      class="mt-2 rounded-full border px-4 py-2 text-sm transition-colors hover:text-primary"
    >
      {{ $t(`${prefix}.home`) }}
    </NuxtLinkLocale>
  </main>
</template>
