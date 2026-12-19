<template>
  <!-- The API is being updated (RANCH-84). Over the page rather than in
       place of it: someone who was working finds their page as they left it
       when the API is back. The page behind is inert meanwhile (app.vue).
       The twin of the app console's screen, in the admin's own look. -->
  <div
    v-if="maintenance.active"
    class="fixed inset-0 z-[200] flex flex-col overflow-x-hidden overflow-y-auto bg-neutral-50 text-neutral-900"
    role="dialog"
    aria-modal="true"
    aria-labelledby="maint-title"
  >
    <header
      class="flex h-14 shrink-0 items-center justify-between border-b border-neutral-200 bg-white px-6"
    >
      <span class="flex items-center gap-2.5 text-[15px] font-semibold">
        <span
          aria-hidden="true"
          class="flex size-[26px] items-center justify-center rounded-[7px] bg-neutral-900 text-xs text-white"
          >R</span
        >Ranch Admin
      </span>
      <span class="font-mono text-xs text-neutral-500">maintenance</span>
    </header>

    <main class="flex flex-1 items-center justify-center px-6 py-12">
      <section
        class="w-full max-w-[480px] overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,.04)]"
      >
        <div aria-hidden="true" class="maint-bar h-1" />
        <div class="flex flex-col gap-[18px] p-7">
          <span
            aria-hidden="true"
            class="flex size-11 items-center justify-center rounded-[10px] border border-neutral-200 bg-neutral-100 text-neutral-700"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path
                d="M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"
              />
            </svg>
          </span>

          <div class="flex flex-col gap-2">
            <h1 id="maint-title" class="m-0 text-[22px] font-semibold tracking-[-0.01em]">
              Admin is under maintenance
            </h1>
            <p class="m-0 text-[14.5px] leading-relaxed text-neutral-600">
              Ranch is being updated. The admin panel, the API and agent deploys
              are paused until the update finishes. Agents, templates and
              settings are kept.
            </p>
          </div>

          <dl
            class="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg border border-[#f0f0f0] bg-neutral-50 px-4 py-3.5 text-[13.5px]"
          >
            <dt class="text-neutral-500">Status</dt>
            <dd class="m-0 flex items-center justify-end gap-2">
              <span aria-hidden="true" class="size-[7px] rounded-full bg-amber-600" />Updating
            </dd>
            <dt class="text-neutral-500">Last check</dt>
            <dd
              role="status"
              aria-live="polite"
              class="m-0 text-right font-mono text-[12.5px]"
            >
              {{ lastCheck }}
            </dd>
          </dl>

          <button
            type="button"
            class="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border-0 bg-neutral-900 text-sm font-medium text-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-400 disabled:cursor-progress"
            :disabled="maintenance.checking"
            @click="maintenance.check(true)"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
              :class="{ 'animate-spin': maintenance.checking }"
            >
              <path d="M21 12a9 9 0 11-3-6.7L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
            {{ maintenance.checking ? 'Checking…' : 'Refresh' }}
          </button>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
const maintenance = useMaintenanceStore();

// The screen is only up after a check found the update running, and the
// store looks again every few seconds, so "just now" stays true.
const lastCheck = computed(() =>
  maintenance.checking ? 'checking…' : 'just now · still updating',
);

// The page behind keeps scrolling otherwise, and its scrollbar stands next
// to the screen's own: one scrollbar while the screen is up, the screen's.
function lockPageScroll(locked: boolean) {
  if (!import.meta.client) return;
  document.documentElement.style.overflow = locked ? 'hidden' : '';
}
watch(() => maintenance.active, lockPageScroll, { immediate: true });
onBeforeUnmount(() => lockPageScroll(false));
</script>

<style scoped>
.maint-bar {
  background: repeating-linear-gradient(135deg, #171717 0 7px, #404040 7px 14px);
  background-size: 28px 4px;
  animation: maint-stripe 1s linear infinite;
}

@keyframes maint-stripe {
  to {
    background-position: 28px 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .maint-bar {
    animation: none;
  }
}
</style>
