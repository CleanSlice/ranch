<script setup lang="ts">
import { UserRoleTypes } from '#auth/domain/auth.types';
import { agentInitials } from '#agent/utils/agentStatus';

/**
 * The account button at the foot of the agents column and its menu
 * (RANCH-137): Profile, the language, pausing the motion and Sign out — what
 * the header across the top carried before the console became columns.
 * Folded, only the sign is shown; the name is in the button's label.
 */
defineProps<{ collapsed?: boolean }>();

const authStore = useAuthStore();
const localePath = useLocalePath();
const { locale, locales, setLocale } = useI18n();
const { paused: motionPaused, toggle: toggleMotion } = useMotionPref();

// A role the console knows is shown through its key: `role.owner`, `role.admin`…
// One it does not know is shown as received.
const KNOWN_ROLES = new Set<string>(Object.values(UserRoleTypes));
const roleKey = computed(() => {
  const role = authStore.role;
  return role && KNOWN_ROLES.has(role) ? `role.${role.toLowerCase()}` : null;
});
const userInitials = computed(() =>
  agentInitials(authStore.user?.name?.trim() || undefined, authStore.user?.email ?? '?'),
);
const displayName = computed(() => authStore.user?.name || authStore.user?.email || '');

const open = ref(false);
const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);

function close(returnFocus = false) {
  open.value = false;
  if (returnFocus) trigger.value?.focus();
}
function onDocumentPointer(event: PointerEvent) {
  if (open.value && root.value && !root.value.contains(event.target as Node)) close();
}
function onKeydown(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') close(true);
}
onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointer);
  document.addEventListener('keydown', onKeydown);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointer);
  document.removeEventListener('keydown', onKeydown);
});

async function chooseLocale(code: string) {
  if (code === locale.value) return;
  close();
  await setLocale(code as typeof locale.value);
}

async function onLogout() {
  close();
  authStore.logout();
  await navigateTo(localePath('/'));
}
</script>

<template>
  <div ref="root" class="relative">
    <button
      ref="trigger"
      type="button"
      class="flex w-full items-center gap-2.5 rounded-xl p-1.5 text-left transition hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
      :class="collapsed && 'justify-center'"
      :aria-expanded="open"
      aria-haspopup="menu"
      :aria-label="$t('console.account')"
      :title="collapsed ? displayName : undefined"
      data-account-menu
      @click="open = !open"
    >
      <span
        class="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground"
        aria-hidden="true"
      >
        {{ userInitials }}
      </span>
      <template v-if="!collapsed">
        <span class="min-w-0 flex-1 leading-tight">
          <span class="block truncate text-sm font-medium">{{ displayName }}</span>
          <span v-if="authStore.role" class="block truncate text-xs text-muted-foreground">
            {{ roleKey ? $t(roleKey) : authStore.role }}
          </span>
        </span>
        <Icon name="ellipsis" :size="16" class="shrink-0 text-muted-foreground" aria-hidden="true" />
      </template>
    </button>

    <div
      v-if="open"
      role="menu"
      :aria-label="$t('console.account')"
      class="account-menu absolute bottom-full left-0 z-[62] mb-2 w-[248px] rounded-[14px] border border-white/12 bg-[#251c2c] p-1.5 shadow-[0_18px_50px_rgba(0,0,0,0.5)]"
    >
      <NuxtLinkLocale
        to="/profile"
        role="menuitem"
        class="account-menu__row"
        data-account-profile
        @click="close()"
      >
        <Icon name="user" :size="16" aria-hidden="true" />
        {{ $t('console.profile') }}
      </NuxtLinkLocale>

      <!-- The address decides the language (RANCH-46): /ru/… is Russian.
           setLocale moves to the same page in the other language and writes
           the cookie the bare root reads, so the choice is kept. -->
      <div class="account-menu__row" role="group" :aria-label="$t('console.language')">
        <Icon name="globe" :size="16" aria-hidden="true" />
        <span class="flex-1">{{ $t('console.language') }}</span>
        <span class="flex rounded-lg border border-white/10 p-0.5">
          <button
            v-for="option in locales"
            :key="option.code"
            type="button"
            role="menuitemradio"
            :aria-checked="option.code === locale"
            class="rounded-md px-2 py-0.5 font-mono text-[11px] uppercase transition"
            :class="option.code === locale ? 'bg-white/10 text-foreground' : 'text-muted-foreground hover:text-foreground'"
            @click="chooseLocale(option.code)"
          >
            {{ option.code }}
          </button>
        </span>
      </div>

      <!-- Pause motion (CLEAN-285): one switch for everything in the console
           that breathes or flips. Pressed means paused. -->
      <button
        type="button"
        role="menuitemcheckbox"
        class="account-menu__row"
        :aria-checked="motionPaused"
        :title="$t(motionPaused ? 'motion.paused_hint' : 'motion.pause')"
        data-motion-switch
        @click="toggleMotion"
      >
        <Icon :name="motionPaused ? 'play' : 'pause'" :size="16" aria-hidden="true" />
        {{ $t(motionPaused ? 'motion.paused_hint' : 'motion.pause') }}
      </button>

      <div class="mx-2 my-1 h-px bg-white/[0.09]" aria-hidden="true" />

      <button type="button" role="menuitem" class="account-menu__row" data-sign-out @click="onLogout">
        <Icon name="log-out" :size="16" aria-hidden="true" />
        {{ $t('auth.sign_out') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.account-menu {
  animation: account-menu-in 0.18s ease-out;
}
.account-menu__row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  min-height: 38px;
  padding: 0 10px;
  border-radius: 9px;
  font-size: 14px;
  color: var(--foreground);
  text-align: left;
}
.account-menu__row:is(a, button):hover {
  background: rgba(255, 255, 255, 0.07);
}
.account-menu__row:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}
@keyframes account-menu-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}
html[data-motion='off'] .account-menu {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .account-menu {
    animation: none;
  }
}
</style>
