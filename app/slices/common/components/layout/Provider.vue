<template>
  <div
    class="console-layout"
    :data-visitor="signedIn ? undefined : ''"
    :class="signedIn ? 'flex h-dvh overflow-hidden bg-[#0f0b13]' : 'min-h-screen flex flex-col bg-background'"
  >
    <!-- A visitor's header. Signed in, the console has none (RANCH-137): the
         agents column below carries the brand and the account menu. -->
    <header
      v-if="!signedIn"
      class="sticky top-0 z-40 shrink-0 backdrop-blur bg-background/80 border-b"
    >
      <!-- Edge to edge on every page, as an agent's page needs it: one
           place for the logo and the links wherever the person goes
           (RANCH-117). -->
      <div class="flex w-full items-center h-14 px-4 gap-5">
        <!-- Signed in, the logo is the way to the agents: with the tabs gone
             it is the header's only one (CLEAN-248). A visitor still gets
             the front page. -->
        <NuxtLinkLocale
          :to="authStore.isAuthenticated ? '/agents' : '/'"
          class="flex items-center"
          :aria-label="$t('app_name')"
        >
          <LandingBrandLogo variant="full" :size="28" :label="null" />
        </NuxtLinkLocale>

        <!-- No tabs here any more (CLEAN-248): history lives inside the
             agent, so there was nothing left for Agents to be switched
             against. The logo above is the way back to the agents. -->
        <div class="flex-1" />

        <!-- The address decides the language (RANCH-46): /ru/… is Russian.
             setLocale moves to the same page in the other language and
             writes the cookie the bare root reads, so the choice is kept. -->
        <!-- appearance-none drops the browser arrow; the chevron is ours, so it
             sits at the same size and weight as the rest of the header. -->
        <!-- Pause motion (CLEAN-285): one switch for everything in the console
             that breathes or flips. Whatever is beside text a person reads
             has to be stoppable; the system's own setting is followed too.
             Pressed means paused. -->
        <button
          type="button"
          class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-card/60 text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 aria-pressed:border-primary/50 aria-pressed:text-primary"
          :aria-pressed="motionPaused ? 'true' : 'false'"
          :aria-label="$t('motion.pause')"
          :title="$t(motionPaused ? 'motion.paused_hint' : 'motion.pause')"
          data-motion-switch
          @click="toggleMotion"
        >
          <Icon :name="motionPaused ? 'play' : 'pause'" :size="13" aria-hidden="true" />
        </button>

        <span class="relative inline-flex items-center">
          <select
            :value="locale"
            :aria-label="$t('locale.label')"
            class="appearance-none rounded-full border bg-card/60 py-1 pl-3 pr-7 font-mono text-xs uppercase text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            @change="onLocaleChange"
          >
            <option
              v-for="option in locales"
              :key="option.code"
              :value="option.code"
            >
              {{ option.code.toUpperCase() }}
            </option>
          </select>
          <Icon
            name="chevron-down"
            :size="12"
            class="pointer-events-none absolute right-2.5 text-muted-foreground"
            aria-hidden="true"
          />
        </span>

        <div class="flex items-center gap-3 text-sm">
          <NuxtLinkLocale to="/login" class="text-muted-foreground hover:text-foreground transition-colors">
            {{ $t('auth.sign_in') }}
          </NuxtLinkLocale>
          <NuxtLinkLocale
            v-if="registrationEnabled"
            to="/register"
            class="rounded-full bg-primary text-primary-foreground px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 transition"
          >
            {{ $t('auth.sign_up') }}
          </NuxtLinkLocale>
        </div>
      </div>
    </header>

    <!-- The agents column (RANCH-137), from 1024 px; below it the top bar
         opens it as a panel. -->
    <aside
      v-if="signedIn"
      class="console-layout__nav hidden shrink-0 lg:flex"
    >
      <AgentNavColumn />
    </aside>

    <main class="flex-1 min-h-0 min-w-0 flex flex-col">
      <!-- A narrow screen on a page that is not an agent's: the one way to
           the agents column. The agent's page draws its own top bar. -->
      <div
        v-if="signedIn && !isFlush"
        class="flex h-14 shrink-0 items-center gap-2 border-b px-3 lg:hidden"
      >
        <button
          type="button"
          class="grid h-10 w-10 place-items-center rounded-[10px] text-muted-foreground transition hover:bg-white/[0.07] hover:text-foreground"
          :aria-label="$t('console.open_nav')"
          data-nav-open
          @click="panel = 'agents'"
        >
          <Icon name="menu" :size="20" />
        </button>
        <NuxtLinkLocale to="/agents" class="flex items-center" :aria-label="$t('app_name')">
          <LandingBrandLogo variant="full" :size="22" :label="null" />
        </NuxtLinkLocale>
      </div>
      <!-- Single slot with a toggled wrapper class. Splitting this into
           v-if/v-else branches (each with its own <slot/>) tears down and
           recreates the page subtree whenever `isFlush` flips — i.e. on every
           navigation into/out of /agents/:id — which remounts the page and
           re-fires all its useAsyncData requests. One element = no remount. -->
      <div :class="scrollClass">
        <div :class="contentClass">
          <slot />
        </div>
      </div>
    </main>

    <!-- The agents column as a panel on a narrow screen (RANCH-137). -->
    <div
      v-if="signedIn && panel === 'agents'"
      class="fixed inset-0 z-50 flex bg-[#0f0b13] lg:hidden"
      role="dialog"
      aria-modal="true"
      :aria-label="$t('console.nav_label')"
    >
      <AgentNavColumn panel @close="panel = null" />
    </div>

    <footer v-if="!isFlush && !signedIn" class="shrink-0 border-t">
      <div
        class="container mx-auto px-4 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted-foreground"
      >
        <div>{{ $t('footer.note', { year }) }}</div>
        <div class="flex items-center gap-4">
          <NuxtLinkLocale to="/agents" class="hover:text-foreground">
            {{ $t('nav.agents') }}
          </NuxtLinkLocale>
          <NuxtLinkLocale to="/templates" class="hover:text-foreground">
            {{ $t('nav.templates') }}
          </NuxtLinkLocale>
        </div>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { stripLocale } from '#locale/domain';

// The console is the dark RANCH theme (`.dark` in default.css) set in the
// brand typefaces; the landing and the gate paint themselves from the same
// values through their own tokens.
useHead({ htmlAttrs: { class: 'dark' } });

const { paused: motionPaused, toggle: toggleMotion } = useMotionPref();

const route = useRoute();
const authStore = useAuthStore();
const { locale, locales, setLocale, t } = useI18n();
// The tab's plain title (CLEAN-285). The console had none, so a tab showed
// its address; the mark a background tab gets when an agent replies is put
// in front of this and taken off again.
useHead({ title: () => t('app_name') });
const year = new Date().getFullYear();

async function onLocaleChange(event: Event) {
  await setLocale((event.target as HTMLSelectElement).value as typeof locale.value);
}

// Pages that own the full content area (no container padding, no footer).
// Matches /agents/:id (chat-first agent detail) but NOT /agents or /agents/create.
const isFlush = computed(() => {
  const p = stripLocale(route.path).path;
  return /^\/agents\/[^/]+$/.test(p) && p !== '/agents/create';
});

// Signed in, the console is columns (RANCH-137); a visitor keeps the header.
const signedIn = computed(() => authStore.isAuthenticated);
const { panel } = useConsoleLayout();
watch(
  () => route.fullPath,
  () => {
    panel.value = null;
  },
);
function onPanelKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && panel.value === 'agents') panel.value = null;
}
onMounted(() => document.addEventListener('keydown', onPanelKeydown));
onBeforeUnmount(() => document.removeEventListener('keydown', onPanelKeydown));

// The same two elements around the one slot, whatever the page (see the
// template): only their classes change. Signed in, a page that is not an
// agent's scrolls inside the frame, beside the agents column.
const scrollClass = computed(() => {
  if (isFlush.value) return 'flex-1 min-h-0 flex flex-col';
  return signedIn.value ? 'flex-1 min-h-0 overflow-y-auto' : 'contents';
});
const contentClass = computed(() =>
  isFlush.value ? 'flex-1 min-h-0 flex flex-col' : 'container mx-auto px-4 py-6 w-full',
);

// Show "Sign up" only when self-service registration is open. Lazy-loaded
// once on first paint — refreshes when admin flips the setting on next nav.
const { enabled: registrationEnabled, refresh: refreshRegistration } =
  useRegistrationEnabled();

if (!authStore.isAuthenticated) {
  await useAsyncData('app-layout-registration-enabled', () => refreshRegistration());
}
</script>

<style>
/* A visitor's pages scroll or do not. The scrollbar's place is kept on all of
   them, and an open dialog does not add its width once more, so the header's
   links stand still (RANCH-117). Signed in, the page itself never scrolls,
   only what is inside the frame: no place is kept (RANCH-137). Not scoped:
   both rules are for the page around this layout. */
html:has(.console-layout[data-visitor]) {
  scrollbar-gutter: stable;
}
html:has(.console-layout) body {
  padding-right: 0 !important;
}
</style>
