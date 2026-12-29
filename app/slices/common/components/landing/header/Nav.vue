<script setup lang="ts">
import { DOCS_URL } from '#common/utils/githubStars';
import { approach, menuLeft, navSilhouette } from '#common/utils/navSilhouette';

/**
 * The pill of links in the site header (RANCH-143): two menus and two plain
 * links. The menu grows out of the pill as one outline (`navSilhouette`), and
 * travels between its buttons instead of closing and opening again.
 */
const props = defineProps<{
  sections: { id: string; key: string; icon: string }[];
  /** The landing's section under the reader's eyes. */
  activeSection: string | null;
  sectionHref: (id: string) => string;
  inBlog: boolean;
}>();
const emit = defineEmits<{ section: [id: string, event: MouseEvent] }>();

type MenuIds = 'product' | 'resources';
const MENUS: MenuIds[] = ['product', 'resources'];
const PANEL = 320;
/** A pointer passing over a button is not a request; one leaving may come back. */
const OPEN_MS = 60;
const CLOSE_MS = 220;
/** The list fades before the shape closes over it, or its text is cut in half. */
const FADE_MS = 90;

const route = useRoute();
const navEl = ref<HTMLElement | null>(null);
const shapeEl = ref<SVGSVGElement | null>(null);
const open = ref<MenuIds | null>(null);
/** The menu open now or a moment ago: it stays in place while the shape closes. */
const last = ref<MenuIds>('product');
/** The outline is drawn from the first frame of opening to the last of closing. */
const live = ref(false);

const lit = computed<Record<MenuIds, boolean>>(() => ({
  product: props.sections.some((s) => s.id === props.activeSection),
  resources: props.inBlog,
}));

/** Which way a hidden list waits: its content slides over from its own side. */
function restSide(id: MenuIds) {
  const distance = MENUS.indexOf(id) - MENUS.indexOf(last.value);
  return distance === 0 ? undefined : distance < 0 ? 'left' : 'right';
}

const part = (name: string, id: MenuIds) =>
  navEl.value?.querySelector<HTMLElement>(`[data-${name}="${id}"]`) ?? null;

const now = { left: 0, drop: 0 };
const goal = { left: 0, drop: 0 };
let frame = 0;
let before = 0;

function draw() {
  const nav = navEl.value;
  if (!nav) return;
  // Half a pixel in on every side: the line is one pixel wide and centred on the path.
  const width = nav.offsetWidth - 1;
  const height = nav.offsetHeight - 1;
  const d = navSilhouette({ width, height, panel: PANEL - 1, ...now });
  shapeEl.value?.querySelector('path')?.setAttribute('d', d);
  nav.style.setProperty('--menu-left', `${now.left}px`);
  nav.style.setProperty('--menu-drop', `${now.drop}px`);
}

function step(time: number) {
  // A tab that slept for a second must not make one leap of it.
  const ms = Math.min(time - before, 32);
  before = time;
  now.left = approach(now.left, goal.left, ms);
  now.drop = approach(now.drop, goal.drop, ms, open.value ? undefined : 45);
  draw();
  if (now.left !== goal.left || now.drop !== goal.drop) {
    frame = requestAnimationFrame(step);
    return;
  }
  frame = 0;
  // Closed, and not merely waiting for its list to fade.
  if (!open.value && !now.drop) live.value = false;
}

function run() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) Object.assign(now, goal);
  if (frame) return;
  before = performance.now();
  frame = requestAnimationFrame(step);
}

let timer: ReturnType<typeof setTimeout> | null = null;
let fading: ReturnType<typeof setTimeout> | null = null;
function later(action: () => void, ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(action, ms);
}

function show(id: MenuIds) {
  if (timer) clearTimeout(timer);
  if (fading) clearTimeout(fading);
  const nav = navEl.value;
  const button = part('trigger', id);
  const list = part('list', id);
  if (open.value === id || !nav || !button || !list) return;
  goal.left = menuLeft(button.offsetLeft, PANEL, nav.offsetWidth);
  goal.drop = list.offsetHeight;
  // From closed the menu grows where it belongs; from another menu it travels.
  if (!live.value) now.left = goal.left;
  open.value = id;
  last.value = id;
  live.value = true;
  run();
}

function hide() {
  if (timer) clearTimeout(timer);
  if (!open.value) return;
  open.value = null;
  fading = setTimeout(() => {
    goal.drop = 0;
    run();
  }, FADE_MS);
}

function onTriggerEnter(id: MenuIds, event: PointerEvent) {
  if (event.pointerType === 'mouse') later(() => show(id), OPEN_MS);
}
function onNavEnter(event: PointerEvent) {
  // Back inside before the menu closed: over a list it stays.
  if (event.pointerType === 'mouse' && timer) clearTimeout(timer);
}
function onNavLeave(event: PointerEvent) {
  if (event.pointerType === 'mouse') later(hide, CLOSE_MS);
}
function onTriggerClick(id: MenuIds, event: MouseEvent) {
  // The pointer that pressed has opened the menu by coming here; a finger and
  // a key have not, so for them the button opens and closes.
  if ((event as PointerEvent).pointerType !== 'mouse' && open.value === id) hide();
  else show(id);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !open.value) return;
  const id = open.value;
  if (part('list', id)?.contains(document.activeElement)) part('trigger', id)?.focus();
  hide();
}
function onFocusout(event: FocusEvent) {
  const next = event.relatedTarget as Node | null;
  const id = open.value;
  if (!next || !id) return;
  if (!part('trigger', id)?.contains(next) && !part('list', id)?.contains(next)) hide();
}
function onPointerDown(event: PointerEvent) {
  if (!navEl.value?.contains(event.target as Node)) hide();
}

function onSection(id: string, event: MouseEvent) {
  hide();
  emit('section', id, event);
}

watch(() => route.fullPath, hide);
onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('resize', hide, { passive: true });
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('pointerdown', onPointerDown);
  window.removeEventListener('resize', hide);
  if (timer) clearTimeout(timer);
  if (fading) clearTimeout(fading);
  if (frame) cancelAnimationFrame(frame);
});
</script>

<template>
  <nav
    ref="navEl"
    class="land-nav land-glass"
    :class="{ 'is-live': live, 'is-open': open }"
    :aria-label="$t('landing_nav.sections')"
    @pointerenter="onNavEnter"
    @pointerleave="onNavLeave"
    @focusout="onFocusout"
  >
    <svg ref="shapeEl" class="land-nav__shape" aria-hidden="true"><path /></svg>

    <template v-for="id in MENUS" :key="id">
      <button
        type="button"
        class="land-nav__link"
        :class="{ 'is-active': lit[id] }"
        :data-trigger="id"
        :aria-expanded="open === id"
        :aria-controls="`land-nav-${id}`"
        @pointerenter="onTriggerEnter(id, $event)"
        @click="onTriggerClick(id, $event)"
      >
        <span class="land-nav__dot" aria-hidden="true" />
        {{ $t(`landing_nav.${id}`) }}
      </button>
      <!-- Right after its button, so the keyboard goes from one into the other. -->
      <div
        :id="`land-nav-${id}`"
        class="land-nav__menu"
        :class="{ 'is-shown': open === id }"
        :data-rest="restSide(id)"
        @pointerenter="onNavEnter"
      >
        <div class="land-nav__list" :data-list="id" :style="{ width: `${PANEL}px` }">
          <template v-if="id === 'product'">
            <a
              v-for="item in sections"
              :key="item.id"
              :href="sectionHref(item.id)"
              class="land-nav__item"
              :class="{ 'is-current': activeSection === item.id }"
              @click="onSection(item.id, $event)"
            >
              <span class="land-nav__tile"><Icon :name="item.icon" :size="20" :stroke-width="1.6" aria-hidden="true" /></span>
              <span class="land-nav__text">
                <strong>{{ $t(item.key) }}</strong>
                <span>{{ $t(`${item.key}_hint`) }}</span>
              </span>
            </a>
          </template>
          <template v-else>
            <a :href="DOCS_URL" target="_blank" rel="noopener" class="land-nav__item" @click="hide">
              <span class="land-nav__tile"><Icon name="book-open" :size="20" :stroke-width="1.6" aria-hidden="true" /></span>
              <span class="land-nav__text">
                <strong>{{ $t('landing_nav.docs') }}</strong>
                <span>{{ $t('landing_nav.docs_hint') }}</span>
              </span>
            </a>
            <NuxtLinkLocale to="/blog" class="land-nav__item" :class="{ 'is-current': inBlog }" @click="hide">
              <span class="land-nav__tile"><Icon name="file-text" :size="20" :stroke-width="1.6" aria-hidden="true" /></span>
              <span class="land-nav__text">
                <strong>{{ $t('landing_nav.blog') }}</strong>
                <span>{{ $t('landing_nav.blog_hint') }}</span>
              </span>
            </NuxtLinkLocale>
          </template>
        </div>
      </div>
    </template>

    <NuxtLinkLocale to="/install" class="land-nav__link" active-class="is-active" @pointerenter="open && later(hide, CLOSE_MS)">
      {{ $t('landing_nav.install') }}
    </NuxtLinkLocale>
    <NuxtLinkLocale to="/agents" class="land-nav__link" @pointerenter="open && later(hide, CLOSE_MS)">
      {{ $t('nav.agents') }}
    </NuxtLinkLocale>
  </nav>
</template>

<style scoped>
.land-nav {
  position: relative;
  align-items: center;
  gap: 0.25rem;
  height: 3.25rem;
  padding: 0 0.45rem;
  border-radius: 999px;
  /* Denser than the page's glass, as the header's other pills are. */
  background: rgba(19, 14, 25, 0.82);
}
/* While a menu is out, the outline draws the pill's edge as well. */
.land-nav.is-live {
  border-color: transparent;
}
.land-nav__shape {
  position: absolute;
  top: -0.5px;
  left: -0.5px;
  width: 1px;
  height: 1px;
  overflow: visible;
  pointer-events: none;
  visibility: hidden;
  filter: drop-shadow(0 18px 36px rgba(0, 0, 0, 0.55));
}
.land-nav__shape path {
  /* Opaque: the page's headline sits right behind the menu. */
  fill: var(--land-bg-2);
  stroke: rgba(255, 255, 255, 0.12);
}
.is-live .land-nav__shape {
  visibility: visible;
}

.land-nav__link {
  position: relative;
  display: inline-flex;
  align-items: center;
  height: 2.4rem;
  padding: 0 1rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #c9c0d0;
  font-family: inherit;
  font-size: 0.875rem;
  font-weight: 500;
  white-space: nowrap;
  text-decoration: none;
  cursor: pointer;
  transition:
    color 0.3s var(--land-ease),
    background-color 0.3s var(--land-ease);
}
.land-nav__link:hover,
.land-nav__link.is-active,
.land-nav__link[aria-expanded='true'] {
  color: var(--land-text);
}
.land-nav__link.is-active,
.land-nav__link[aria-expanded='true'] {
  background: rgba(255, 255, 255, 0.08);
}
.land-nav__link:focus-visible,
.land-nav__item:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
.land-nav__item:focus-visible {
  outline-offset: -2px;
}
/* The mark of a link that opens a menu. */
.land-nav__dot {
  width: 6px;
  height: 6px;
  margin-right: 0.5rem;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.55;
  transition:
    opacity 0.3s,
    background-color 0.3s;
}
.land-nav__link:hover .land-nav__dot {
  opacity: 1;
}
.land-nav__link[aria-expanded='true'] .land-nav__dot {
  opacity: 1;
  background: var(--land-orange);
}

.land-nav__menu {
  position: absolute;
  top: 100%;
  left: var(--menu-left, 0);
  height: var(--menu-drop, 0);
  overflow: hidden;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
.land-nav__list {
  padding: 0.75rem;
}
/* Only while the shape is out: a menu opened from closed does not slide in. */
.is-live .land-nav__menu {
  transition:
    opacity 0.12s linear,
    visibility 0s linear 0.12s;
}
.is-live .land-nav__menu.is-shown {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition: opacity 0.32s cubic-bezier(0.32, 0.72, 0, 1) 0.06s;
}
.is-live .land-nav__list {
  transition: transform 0.36s cubic-bezier(0.32, 0.72, 0, 1);
}
.is-live [data-rest='left'] .land-nav__list {
  transform: translateX(-24px);
}
.is-live [data-rest='right'] .land-nav__list {
  transform: translateX(24px);
}

.land-nav__item {
  display: flex;
  align-items: center;
  gap: 0.875rem;
  min-height: 3.75rem;
  padding: 0.5rem;
  border-radius: 1.125rem;
  color: var(--land-text);
  text-decoration: none;
  transition: background-color 0.18s;
}
.land-nav__item:hover,
.land-nav__item.is-current {
  background: rgba(255, 255, 255, 0.06);
}
.land-nav__tile {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 2.75rem;
  height: 2.75rem;
  border-radius: 0.75rem;
  background: #08060b;
  color: #c9c0d0;
  transition: color 0.18s;
}
.land-nav__item:hover .land-nav__tile,
.land-nav__item.is-current .land-nav__tile {
  color: var(--land-orange);
}
.land-nav__text {
  display: grid;
  gap: 0.125rem;
  min-width: 0;
  font-size: 0.8125rem;
  line-height: 1.35;
  color: #a79dae;
}
.land-nav__text strong {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--land-text);
}

@media (prefers-reduced-motion: reduce) {
  .is-live .land-nav__menu,
  .is-live .land-nav__menu.is-shown,
  .is-live .land-nav__list {
    transition: none;
  }
}
</style>
