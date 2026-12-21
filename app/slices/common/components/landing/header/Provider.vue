<script setup lang="ts">
import { DOCS_URL, repoLink } from '#common/utils/githubStars';
import { sectionAtLine } from '#common/utils/landingSection';
import { stripLocale } from '#locale/domain';
const localePath = useLocalePath();

const route = useRoute();
const authStore = useAuthStore();
// Signed-out on the server and in the first browser render, so the two agree
// (RANCH-46): `useSignedInView`.
const signedIn = useSignedInView();
const { locale, locales, setLocale } = useI18n();

/**
 * In-page sections the pill scrolls to; the ids are set by the page. In the
 * order the page has them (RANCH-41): with any other order the lit link
 * jumps back and forth while a reader simply scrolls down.
 */
const sections = [
  { id: 'how', key: 'landing_nav.how' },
  { id: 'platform', key: 'landing_nav.platform' },
  { id: 'infrastructure', key: 'landing_nav.infrastructure' },
];

const menuOpen = ref(false);
const menuEl = ref<HTMLElement | null>(null);
const scrolled = ref(false);
const activeSection = ref<string | null>(null);

// The sections live on the landing page; from any other page (/install)
// their links lead back to it instead of to a hash that is not there.
function sectionHref(id: string) {
  return stripLocale(route.path).path === '/' ? `#${id}` : `${localePath('/')}#${id}`;
}

function onSectionClick(id: string, event: MouseEvent) {
  const target = document.getElementById(id);
  if (!target) {
    // Another page (/install): go to the landing through the router, which
    // scrolls to the section once the page is there.
    event.preventDefault();
    menuOpen.value = false;
    navigateTo({ path: localePath('/'), hash: `#${id}` });
    return;
  }
  event.preventDefault();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The link pressed is lit at once and stays lit while the page travels:
  // the sections it passes on the way are not what the reader asked for.
  activeSection.value = id;
  travellingTo = id;
  if (travelTimer) clearTimeout(travelTimer);
  travelTimer = setTimeout(endTravel, TRAVEL_MS);
  target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  history.replaceState(null, '', `#${id}`);
  menuOpen.value = false;
}

/**
 * The longest a press on a link holds its own highlight. Browsers finish a
 * smooth scroll well inside a second and say so (`scrollend`); this is for
 * the ones that do not say, and for a scroll that never starts because the
 * page is already there.
 */
const TRAVEL_MS = 1200;
let travellingTo: string | null = null;
let travelTimer: ReturnType<typeof setTimeout> | null = null;
function endTravel() {
  if (travelTimer) clearTimeout(travelTimer);
  travelTimer = null;
  travellingTo = null;
  readSection();
}

/** Light the link of the section under the reader's eyes, or none. */
function readSection() {
  if (travellingTo) return;
  const boxes = [];
  for (const { id } of sections) {
    const el = document.getElementById(id);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    boxes.push({ id, top: rect.top, bottom: rect.bottom });
  }
  activeSection.value = sectionAtLine(boxes, window.innerHeight);
}

async function onLogout() {
  menuOpen.value = false;
  authStore.logout();
  await navigateTo(localePath('/'));
}

// Close on navigation, Escape, and click outside.
watch(() => route.fullPath, () => (menuOpen.value = false));

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && menuOpen.value) menuOpen.value = false;
}
function onPointerDown(event: PointerEvent) {
  if (!menuOpen.value) return;
  const target = event.target as Node;
  if (menuEl.value?.contains(target)) return;
  if ((target as HTMLElement).closest?.('.land-header__burger')) return;
  menuOpen.value = false;
}
// One reading of the page per frame, however many scroll events the frame
// brought: the header's state and the section the reader is in.
let frame = 0;
function onScroll() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    scrolled.value = window.scrollY > 24;
    readSection();
  });
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('scroll', onScroll, { passive: true });
  // A window made taller or shorter moves the reading line.
  window.addEventListener('resize', onScroll, { passive: true });
  window.addEventListener('scrollend', endTravel);
  scrolled.value = window.scrollY > 24;
  readSection();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('pointerdown', onPointerDown);
  window.removeEventListener('scroll', onScroll);
  window.removeEventListener('resize', onScroll);
  window.removeEventListener('scrollend', endTravel);
  if (frame) cancelAnimationFrame(frame);
  if (travelTimer) clearTimeout(travelTimer);
});
</script>

<template>
  <header class="land-header" :class="{ 'is-scrolled': scrolled }">
    <div class="land-header__row land-wrap">
      <!-- Brand -->
      <NuxtLinkLocale
        to="/"
        class="land-header__brand land-glass land-enter land-enter--down"
        :aria-label="$t('app_name')"
        style="--enter-dur: 650ms"
      >
        <LandingBrandLogo variant="mark" :size="32" :label="null" />
        <span class="land-header__brand-word">
          <LandingBrandLogo variant="wordmark" :size="12" :label="null" />
        </span>
      </NuxtLinkLocale>

      <!-- Desktop: section pill -->
      <nav
        class="land-header__nav land-glass land-enter land-enter--down"
        :aria-label="$t('landing_nav.sections')"
        style="--enter-dur: 650ms; --enter-delay: 40ms"
      >
        <a
          v-for="item in sections"
          :key="item.id"
          :href="sectionHref(item.id)"
          class="land-header__link"
          :class="{ 'is-active': activeSection === item.id }"
          @click="onSectionClick(item.id, $event)"
        >
          {{ $t(item.key) }}
        </a>
        <NuxtLinkLocale to="/install" class="land-header__link" active-class="is-active">
          {{ $t('landing_nav.install') }}
        </NuxtLinkLocale>
        <a :href="DOCS_URL" target="_blank" rel="noopener" class="land-header__link">
          {{ $t('landing_nav.docs') }}
        </a>
        <NuxtLinkLocale to="/agents" class="land-header__link">
          {{ $t('nav.agents') }}
        </NuxtLinkLocale>
      </nav>

      <!-- Desktop: actions -->
      <div
        class="land-header__actions land-enter land-enter--down"
        style="--enter-dur: 650ms; --enter-delay: 80ms"
      >
        <div
          class="land-header__locale land-glass"
          role="group"
          :aria-label="$t('locale.label')"
        >
          <button
            v-for="option in locales"
            :key="option.code"
            type="button"
            class="land-header__locale-btn"
            :class="{ 'is-active': option.code === locale }"
            :aria-pressed="option.code === locale"
            @click="setLocale(option.code)"
          >
            {{ option.code.toUpperCase() }}
          </button>
        </div>

        <template v-if="signedIn">
          <button
            type="button"
            class="land-header__link land-header__link--solo land-glass"
            @click="onLogout"
          >
            {{ $t('auth.sign_out') }}
          </button>
          <NuxtLinkLocale to="/agents" class="land-btn land-btn--primary land-header__cta">
            {{ $t('landing_nav.open_console') }}
          </NuxtLinkLocale>
        </template>
        <template v-else>
          <NuxtLinkLocale to="/login" class="land-header__link land-header__link--solo land-glass">
            {{ $t('auth.sign_in') }}
          </NuxtLinkLocale>
          <a
            :href="repoLink('header')"
            @click="trackEvent('github_clicked', { place: 'header' })"
            target="_blank"
            rel="noopener"
            class="land-btn land-btn--primary land-header__cta"
          >
            <Icon name="github" :size="16" />
            {{ $t('landing_nav.github') }}
            <LandingGithubCount />
          </a>
        </template>
      </div>

      <!-- Mobile: menu button -->
      <button
        type="button"
        class="land-header__burger land-glass land-enter land-enter--down"
        :aria-expanded="menuOpen"
        aria-controls="land-mobile-menu"
        :aria-label="menuOpen ? $t('landing_nav.close_menu') : $t('landing_nav.open_menu')"
        style="--enter-dur: 650ms"
        @click="menuOpen = !menuOpen"
      >
        <Icon :name="menuOpen ? 'x' : 'menu'" :size="18" />
      </button>
    </div>

    <!-- Mobile: floating panel -->
    <Transition name="land-menu">
      <div
        v-if="menuOpen"
        id="land-mobile-menu"
        ref="menuEl"
        class="land-header__menu land-glass"
      >
        <nav :aria-label="$t('landing_nav.sections')" class="land-header__menu-nav">
          <a
            v-for="item in sections"
            :key="item.id"
            :href="sectionHref(item.id)"
            class="land-header__menu-link"
            @click="onSectionClick(item.id, $event)"
          >
            {{ $t(item.key) }}
          </a>
          <NuxtLinkLocale to="/install" class="land-header__menu-link">
            {{ $t('landing_nav.install') }}
          </NuxtLinkLocale>
          <a :href="DOCS_URL" target="_blank" rel="noopener" class="land-header__menu-link">
            {{ $t('landing_nav.docs') }}
          </a>
          <NuxtLinkLocale to="/agents" class="land-header__menu-link">
            {{ $t('nav.agents') }}
          </NuxtLinkLocale>
        </nav>
        <div class="land-header__menu-foot">
          <div class="land-header__locale" role="group" :aria-label="$t('locale.label')">
            <button
              v-for="option in locales"
              :key="option.code"
              type="button"
              class="land-header__locale-btn"
              :class="{ 'is-active': option.code === locale }"
              :aria-pressed="option.code === locale"
              @click="setLocale(option.code)"
            >
              {{ option.code.toUpperCase() }}
            </button>
          </div>
          <template v-if="signedIn">
            <button type="button" class="land-btn land-btn--ghost" @click="onLogout">
              {{ $t('auth.sign_out') }}
            </button>
            <NuxtLinkLocale to="/agents" class="land-btn land-btn--primary">
              {{ $t('landing_nav.open_console') }}
            </NuxtLinkLocale>
          </template>
          <template v-else>
            <NuxtLinkLocale to="/login" class="land-btn land-btn--ghost">
              {{ $t('auth.sign_in') }}
            </NuxtLinkLocale>
            <a :href="repoLink('menu')" @click="trackEvent('github_clicked', { place: 'menu' })" target="_blank" rel="noopener" class="land-btn land-btn--primary">
              <Icon name="github" :size="16" />
              {{ $t('landing_nav.github') }}
              <LandingGithubCount />
            </a>
          </template>
        </div>
      </div>
    </Transition>
  </header>
</template>

<style scoped>
.land-header {
  position: fixed;
  inset: 0 0 auto 0;
  z-index: 50;
  padding-top: 1rem;
  pointer-events: none;
}
.land-header__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  pointer-events: auto;
}
.land-header__brand {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  height: 3rem;
  padding: 0 0.9rem 0 0.5rem;
  border-radius: 999px;
  color: var(--land-text);
  text-decoration: none;
  transition: border-color 0.35s var(--land-ease);
}
.land-header__brand:hover {
  border-color: rgba(255, 255, 255, 0.22);
}
.land-header__brand:focus-visible,
.land-header__burger:focus-visible,
.land-header__link:focus-visible,
.land-header__locale-btn:focus-visible,
.land-header__menu-link:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
.land-header__nav,
.land-header__actions {
  display: none;
}
.land-header__burger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 3rem;
  height: 3rem;
  border-radius: 999px;
  color: var(--land-text);
}

/* Desktop layout from 1024px */
@media (min-width: 1024px) {
  .land-header__brand {
    height: 3.25rem;
    padding: 0 1rem 0 0.6rem;
  }
  .land-header__burger {
    display: none;
  }
  .land-header__nav {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
    height: 3.25rem;
    padding: 0 0.45rem;
    border-radius: 999px;
  }
  .land-header__actions {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
}
.land-header__link {
  display: inline-flex;
  align-items: center;
  height: 2.4rem;
  padding: 0 1rem;
  border-radius: 999px;
  font-size: 0.875rem;
  font-weight: 500;
  color: #c9c0d0;
  text-decoration: none;
  background: transparent;
  border: 0;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
  transition:
    color 0.3s var(--land-ease),
    background-color 0.3s var(--land-ease);
}
@media (min-width: 1024px) and (max-width: 1279px) {
  .land-header__link {
    padding: 0 0.7rem;
    font-size: 0.84rem;
  }
}
.land-header__link:hover,
.land-header__link.router-link-active {
  color: var(--land-text);
}
.land-header__link.is-active {
  color: var(--land-text);
  background: rgba(255, 255, 255, 0.08);
}
/* The header floats over the whole page, light product screenshots included,
   so its pills are denser than the page's glass (RANCH-41). At 0.62 a pill
   over white turned mid-grey and its quieter text (the language that is not
   chosen, a link that is not active) had about 2:1 against it; at 0.82 the
   same text has 4.5:1, and over the dark page the pill looks as it did. */
.land-header__brand,
.land-header__nav,
.land-header__locale,
.land-header__link--solo,
.land-header__burger {
  background: rgba(19, 14, 25, 0.82);
}
/* A link standing alone is a pill of its own, on the same glass as the
   language switch beside it. It has to name the fill and the border itself:
   `.land-header__link` above clears both, and being scoped it wins over the
   shared `.land-glass`, which left "Sign in" as bare light text that
   vanished over a light part of the page. */
.land-header__link--solo {
  height: 3.25rem;
  padding: 0 1.2rem;
  color: var(--land-text);
  background: rgba(19, 14, 25, 0.82);
  border: 1px solid var(--land-border);
}
.land-header__cta {
  height: 3.25rem;
  font-size: 0.875rem;
}
.land-header__locale {
  display: inline-flex;
  align-items: center;
  gap: 0.125rem;
  height: 3.25rem;
  padding: 0 0.35rem;
  border-radius: 999px;
}
.land-header__locale-btn {
  height: 2.25rem;
  padding: 0 0.7rem;
  border-radius: 999px;
  border: 0;
  background: transparent;
  color: var(--land-text-2);
  font-family: var(--land-mono);
  font-size: 0.75rem;
  cursor: pointer;
  transition:
    color 0.3s var(--land-ease),
    background-color 0.3s var(--land-ease);
}
.land-header__locale-btn.is-active {
  color: var(--land-text);
  background: rgba(255, 255, 255, 0.08);
}

/* Mobile panel */
.land-header__menu {
  position: absolute;
  left: 1rem;
  right: 1rem;
  top: calc(1rem + 3rem + 0.6rem);
  border-radius: 1.25rem;
  padding: 0.75rem;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  transform-origin: top right;
  /* Opaque on purpose: the hero headline sits right behind it, and a blurred
     backdrop under an animating panel leaves stale ghosts of it in Chromium. */
  background: var(--land-bg-2);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
.land-header__menu-nav {
  display: flex;
  flex-direction: column;
}
.land-header__menu-link {
  display: flex;
  align-items: center;
  min-height: 3rem;
  padding: 0 1rem;
  border-radius: 0.9rem;
  font-size: 1.05rem;
  font-weight: 500;
  color: var(--land-text);
  text-decoration: none;
}
.land-header__menu-link:hover {
  background: rgba(255, 255, 255, 0.06);
}
.land-header__menu-foot {
  display: grid;
  grid-template-columns: auto 1fr 1fr;
  gap: 0.5rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--land-border);
}
.land-header__menu-foot .land-header__locale {
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--land-border);
  height: 3rem;
}
.land-header__menu-foot .land-btn {
  height: 3rem;
  padding: 0 1rem;
  font-size: 0.9rem;
}
@media (max-width: 420px) {
  .land-header__menu-foot {
    grid-template-columns: 1fr 1fr;
  }
  .land-header__menu-foot .land-header__locale {
    grid-column: 1 / -1;
    justify-content: center;
  }
}
@media (min-width: 1024px) {
  .land-header__menu {
    display: none;
  }
}

.land-menu-enter-active,
.land-menu-leave-active {
  transition:
    opacity 0.3s var(--land-ease),
    transform 0.35s var(--land-ease);
}
.land-menu-enter-from,
.land-menu-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.98);
}
</style>
