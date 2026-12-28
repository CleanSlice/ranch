<template>
  <div class="console-layout min-h-screen flex flex-col bg-background">
    <header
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

        <div v-if="authStore.isAuthenticated" class="flex items-center gap-3 text-sm">
          <!-- Name and role are one link to the profile (CLEAN-217). On the
               profile itself it carries the copper border and aria-current.
               On a phone the name gives way to the personal sign, so the
               page stays reachable where the name was hidden before. -->
          <NuxtLinkLocale
            to="/profile"
            class="flex min-h-11 items-center gap-2.5 rounded-full border py-1 pl-3.5 pr-1.5 max-sm:min-w-11 max-sm:justify-center max-sm:px-1.5 transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            :class="
              navActive('/profile')
                ? 'border-primary/45 bg-primary/10 text-foreground'
                : 'border-transparent text-muted-foreground'
            "
            :aria-current="navActive('/profile') ? 'page' : undefined"
            :aria-label="$t('profile.title')"
            :title="authStore.user?.email ?? ''"
            data-profile-pill
          >
            <ProfileSign class="sm:hidden" :initials="userInitials" :size="28" />
            <span class="hidden sm:inline">
              {{ authStore.user?.name || authStore.user?.email }}
            </span>
            <span
              v-if="authStore.role"
              class="hidden sm:inline rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wide text-primary"
            >
              {{ roleKey ? $t(roleKey) : authStore.role }}
            </span>
          </NuxtLinkLocale>
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground transition-colors"
            @click="onLogout"
          >
            {{ $t('auth.sign_out') }}
          </button>
        </div>
        <div v-else class="flex items-center gap-3 text-sm">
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

    <main class="flex-1 min-h-0 flex flex-col">
      <!-- Single slot with a toggled wrapper class. Splitting this into
           v-if/v-else branches (each with its own <slot/>) tears down and
           recreates the page subtree whenever `isFlush` flips — i.e. on every
           navigation into/out of /agents/:id — which remounts the page and
           re-fires all its useAsyncData requests. One element = no remount. -->
      <div
        :class="
          isFlush
            ? 'flex-1 min-h-0 flex flex-col'
            : 'container mx-auto px-4 py-6 w-full'
        "
      >
        <slot />
      </div>
    </main>

    <footer v-if="!isFlush" class="shrink-0 border-t">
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
import { UserRoleTypes } from '#auth/domain/auth.types';
import { agentInitials } from '#agent/utils/agentStatus';
import { stripLocale } from '#locale/domain';
const localePath = useLocalePath();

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

// A role the console knows is shown through its key: `role.owner`, `role.admin`…
// One it does not know is shown as received.
const KNOWN_ROLES = new Set<string>(Object.values(UserRoleTypes));
const roleKey = computed(() => {
  const role = authStore.role;
  return role && KNOWN_ROLES.has(role) ? `role.${role.toLowerCase()}` : null;
});

// Initials for the header pill's sign, by the rule agents use.
const userInitials = computed(() =>
  agentInitials(
    authStore.user?.name?.trim() || undefined,
    authStore.user?.email ?? '?',
  ),
);

async function onLocaleChange(event: Event) {
  await setLocale((event.target as HTMLSelectElement).value as typeof locale.value);
}

// A header link is active for its page and everything under it
// (/agents, /agents/create, /agents/:id), which is what a person reads the
// tab as. The router's own active class would not fire on /agents/:id.
function navActive(prefix: string): boolean {
  const p = stripLocale(route.path).path;
  return p === prefix || p.startsWith(`${prefix}/`);
}

// Pages that own the full content area (no container padding, no footer).
// Matches /agents/:id (chat-first agent detail) but NOT /agents or /agents/create.
const isFlush = computed(() => {
  const p = stripLocale(route.path).path;
  return /^\/agents\/[^/]+$/.test(p) && p !== '/agents/create';
});

// Show "Sign up" only when self-service registration is open. Lazy-loaded
// once on first paint — refreshes when admin flips the setting on next nav.
const { enabled: registrationEnabled, refresh: refreshRegistration } =
  useRegistrationEnabled();

if (!authStore.isAuthenticated) {
  await useAsyncData('app-layout-registration-enabled', () => refreshRegistration());
}

async function onLogout() {
  authStore.logout();
  await navigateTo(localePath('/'));
}
</script>

<style>
/* An agent's page never scrolls and the others do. The scrollbar's place is
   kept on all of them, and an open dialog does not add its width once more, so
   the header's links stand still (RANCH-117). Not scoped: both rules are for
   the page around this layout. */
html:has(.console-layout) {
  scrollbar-gutter: stable;
}
html:has(.console-layout) body {
  padding-right: 0 !important;
}
</style>
