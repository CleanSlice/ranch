<script setup lang="ts">
import {
  VIDEO_RATIO,
  VIDEO_STEP,
  clampVideoMini,
  moveVideoMini,
  parseVideoBox,
  resizeVideoMini,
  videoMiniDefault,
  videoModalBox,
  type IVideoBox,
} from '#common/utils/videoFrame';

/**
 * The landing's product video (RANCH-60). It opens large over the page, and
 * folds into a mini player in the corner so the visitor can go on reading:
 * the mini player is dragged by its bar and sized by its upper left corner.
 *
 * One box and one <video> throughout: folding changes where the box stands,
 * so the film goes on from the same frame. The arithmetic is `videoFrame.ts`.
 *
 * It lives in the layout, not in a page, so the mini player stays while the
 * visitor goes from the landing to the install guide. Nothing is rendered,
 * and no byte of the film is asked for, until the video is first opened.
 */
// Through the route that answers in pieces, which Safari needs to play it.
const FILM = '/media/showcase-1080.mp4';
const POSTER = '/landing/showcase-poster.jpg';
const CAPTIONS = '/landing/showcase-en.vtt';
/** Where the mini player was left: a convenience of this browser only. */
const STORE = 'ranch.landing.video.mini';

const { mode, wanted, fold, show, hide } = useShowcaseVideo();

const boxEl = ref<HTMLElement | null>(null);
const videoEl = ref<HTMLVideoElement | null>(null);
const view = ref({ width: 0, height: 0 });
/** The mini player as the visitor left it; null until they touch it. */
const mini = ref<IVideoBox | null>(null);
/** Being dragged or sized: the box follows the pointer with no easing. */
const moving = ref(false);
/** What the box was last shown as: a closed box keeps that shape as it fades. */
const shape = ref<'modal' | 'mini'>('modal');

function measure() {
  view.value = { width: document.documentElement.clientWidth, height: window.innerHeight };
}

function miniBox(): IVideoBox {
  return mini.value ? clampVideoMini(mini.value, view.value) : videoMiniDefault(view.value);
}

const frame = computed(() => {
  if (!view.value.width) return null;
  const box = shape.value === 'modal' ? videoModalBox(view.value) : miniBox();
  return {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  };
});

// ── Open, folded, closed ──────────────────────────────────────
let opener: HTMLElement | null = null;

// The first play counts once for the Growth funnel (RANCH-89); a replay does not.
let opened = false;
function onFilmPlay() {
  if (opened) return;
  opened = true;
  trackEvent('video_opened');
}

function play() {
  // A browser may refuse to start a film with sound; the controls are there.
  void videoEl.value?.play().catch(() => {});
}

watch(mode, (now, before) => {
  if (now === 'closed') {
    videoEl.value?.pause();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
    return;
  }
  shape.value = now;
  if (before === 'closed') {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    measure();
  }
  void nextTick(() => {
    if (before === 'closed') play();
    boxEl.value?.focus({ preventScroll: true });
  });
});

// ── Moving and sizing the mini player ─────────────────────────
type Grabs = 'move' | 'size';
let grab: { kind: Grabs; x: number; y: number; from: IVideoBox } | null = null;

function keep() {
  if (!mini.value) return;
  try {
    localStorage.setItem(STORE, JSON.stringify(mini.value));
  } catch {
    // No storage (a private window): the player is where it is for this page.
  }
}

function onGrab(event: PointerEvent, kind: Grabs) {
  if (mode.value !== 'mini' || event.button !== 0) return;
  // The bar's own buttons are pressed, not dragged.
  if (kind === 'move' && event.target instanceof Element && event.target.closest('[data-video-act]')) return;
  grab = { kind, x: event.clientX, y: event.clientY, from: miniBox() };
  moving.value = true;
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.setPointerCapture(event.pointerId);
}

function onDrag(event: PointerEvent) {
  if (!grab) return;
  const dx = event.clientX - grab.x;
  const dy = event.clientY - grab.y;
  if (grab.kind === 'move') {
    mini.value = moveVideoMini(grab.from, dx, dy, view.value);
    return;
  }
  // The grip is the upper left corner: up or left is larger. The longer pull
  // of the two decides, so a diagonal drag does not fight itself.
  const byX = -dx;
  const byY = -dy * VIDEO_RATIO;
  mini.value = resizeVideoMini(grab.from, Math.abs(byX) > Math.abs(byY) ? byX : byY, view.value);
}

function onDrop() {
  if (!grab) return;
  grab = null;
  moving.value = false;
  keep();
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function onMoveKey(event: KeyboardEvent) {
  const arrow = ARROWS[event.key];
  if (!arrow || mode.value !== 'mini') return;
  event.preventDefault();
  mini.value = moveVideoMini(miniBox(), arrow[0] * VIDEO_STEP, arrow[1] * VIDEO_STEP, view.value);
  keep();
}

function onSizeKey(event: KeyboardEvent) {
  const arrow = ARROWS[event.key];
  if (!arrow || mode.value !== 'mini') return;
  event.preventDefault();
  // Towards the corner the grip is on (left, up) is larger.
  mini.value = resizeVideoMini(miniBox(), -(arrow[0] + arrow[1]) * VIDEO_STEP, view.value);
  keep();
}

// ── Keys ──────────────────────────────────────────────────────
function onWindowKey(event: KeyboardEvent) {
  // Escape folds, it does not close: the visitor loses nothing by it.
  if (event.key === 'Escape' && mode.value === 'modal') fold();
}

/** While the player is large, Tab stays inside it. */
function onBoxKey(event: KeyboardEvent) {
  if (event.key !== 'Tab' || mode.value !== 'modal' || !boxEl.value) return;
  const stops = [...boxEl.value.querySelectorAll<HTMLElement>('button, video')];
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) return;
  const at = document.activeElement;
  if (event.shiftKey && (at === first || at === boxEl.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && at === last) {
    event.preventDefault();
    first.focus();
  }
}

onMounted(() => {
  measure();
  try {
    mini.value = parseVideoBox(localStorage.getItem(STORE));
  } catch {
    mini.value = null;
  }
  window.addEventListener('resize', measure);
  window.addEventListener('keydown', onWindowKey);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', measure);
  window.removeEventListener('keydown', onWindowKey);
});
</script>

<template>
  <div
    v-if="wanted"
    class="land-video"
    :class="[`is-${mode}`, `is-as-${shape}`, { 'is-moving': moving }]"
    data-video
    :data-video-mode="mode"
  >
    <!-- Behind the large player. A press on it folds the player away. -->
    <div class="land-video__veil" aria-hidden="true" @click="fold" @wheel.prevent @touchmove.prevent />

    <section
      ref="boxEl"
      class="land-video__box"
      :style="frame ?? undefined"
      role="dialog"
      :aria-modal="mode === 'modal'"
      :aria-label="$t('video.region')"
      :inert="mode === 'closed'"
      tabindex="-1"
      data-video-box
      @keydown="onBoxKey"
    >
      <header
        class="land-video__bar"
        @pointerdown="onGrab($event, 'move')"
        @pointermove="onDrag"
        @pointerup="onDrop"
        @pointercancel="onDrop"
      >
        <!-- Folded, the title is the handle: dragged, or moved with arrows. -->
        <button
          v-if="mode === 'mini'"
          type="button"
          class="land-video__handle"
          :aria-label="$t('video.move')"
          :title="$t('video.move')"
          data-video-handle
          @keydown="onMoveKey"
        >
          <Icon name="grip-vertical" :size="14" />
          <span>{{ $t('video.title') }}</span>
        </button>
        <span v-else class="land-video__title">{{ $t('video.title') }}</span>

        <button
          v-if="mode === 'mini'"
          type="button"
          class="land-embed-icon land-video__act"
          :aria-label="$t('video.expand')"
          :title="$t('video.expand')"
          data-video-act
          data-video-expand
          @click="show"
        >
          <Icon name="maximize-2" :size="14" />
        </button>
        <button
          v-else
          type="button"
          class="land-embed-icon land-video__act"
          :aria-label="$t('video.fold')"
          :title="$t('video.fold')"
          data-video-act
          data-video-fold
          @click="fold"
        >
          <Icon name="picture-in-picture-2" :size="15" />
        </button>
        <button
          type="button"
          class="land-embed-icon land-video__act"
          :aria-label="$t('video.close')"
          :title="$t('video.close')"
          data-video-act
          data-video-close
          @click="hide"
        >
          <Icon name="x" :size="15" />
        </button>
      </header>

      <video
        ref="videoEl"
        class="land-video__film"
        controls
        playsinline
        preload="metadata"
        :poster="POSTER"
        :aria-label="$t('video.title')"
        data-video-film
        @play="onFilmPlay"
        @ended="trackEvent('video_finished')"
      >
        <source :src="FILM" type="video/mp4" />
        <track kind="captions" srclang="en" :label="$t('video.captions')" :src="CAPTIONS" />
      </video>

      <!-- The mini player's corner: pull it to size the player. -->
      <button
        v-if="mode === 'mini'"
        type="button"
        class="land-video__grip"
        :aria-label="$t('video.resize')"
        :title="$t('video.resize')"
        data-video-grip
        @pointerdown="onGrab($event, 'size')"
        @pointermove="onDrag"
        @pointerup="onDrop"
        @pointercancel="onDrop"
        @keydown="onSizeKey"
      />
    </section>
  </div>
</template>

<style scoped>
.land-video__veil {
  position: fixed;
  inset: 0;
  z-index: 69;
  background: rgba(5, 3, 8, 0.74);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  opacity: 0;
  visibility: hidden;
  transition:
    opacity 0.35s var(--land-ease),
    visibility 0s 0.35s;
}
.land-video.is-modal .land-video__veil {
  opacity: 1;
  visibility: visible;
  transition:
    opacity 0.35s var(--land-ease),
    visibility 0s;
}

.land-video__box {
  position: fixed;
  z-index: 53;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 14px;
  background: #0b0810;
  border: 1px solid var(--land-border-2);
  box-shadow:
    var(--land-rim),
    0 30px 80px -24px rgba(0, 0, 0, 0.85),
    0 0 0 1px rgba(245, 161, 107, 0.08);
  color: var(--land-text);
  outline: 0;
  /* One box in both places: it travels between them. */
  transition:
    left 0.42s cubic-bezier(0.2, 0.8, 0.2, 1),
    top 0.42s cubic-bezier(0.2, 0.8, 0.2, 1),
    width 0.42s cubic-bezier(0.2, 0.8, 0.2, 1),
    height 0.42s cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 0.25s var(--land-ease),
    transform 0.25s var(--land-ease),
    visibility 0s;
  animation: land-video-in 0.3s var(--land-ease);
}
.land-video.is-as-modal .land-video__box {
  z-index: 70;
  border-radius: 18px;
}
.land-video.is-closed .land-video__box {
  opacity: 0;
  transform: scale(0.96);
  visibility: hidden;
  transition:
    opacity 0.25s var(--land-ease),
    transform 0.25s var(--land-ease),
    visibility 0s 0.25s;
}
/* Under the pointer the box keeps up with it. */
.land-video.is-moving .land-video__box {
  transition: none;
}
@keyframes land-video-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
}

.land-video__bar {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 6px 0 14px;
  border-bottom: 1px solid var(--land-border);
  background: rgba(19, 14, 25, 0.9);
  flex: none;
}
.land-video.is-mini .land-video__bar {
  padding-left: 20px;
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.land-video.is-moving .land-video__bar {
  cursor: grabbing;
}
.land-video__title {
  flex: 1;
  min-width: 0;
  font-size: 13.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.land-video__handle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  height: 100%;
  border: 0;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--land-text-2);
  text-align: left;
  cursor: inherit;
}
.land-video__handle span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.land-video__handle:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: -2px;
  border-radius: 6px;
}
.land-video__act {
  width: 28px;
  height: 28px;
  border-radius: 8px;
}
.land-video__film {
  display: block;
  flex: 1;
  width: 100%;
  min-height: 0;
  background: #000;
  object-fit: contain;
}

/* The corner the mini player is sized by: two short strokes of copper. */
.land-video__grip {
  position: absolute;
  left: 0;
  top: 0;
  width: 22px;
  height: 22px;
  border: 0;
  padding: 0;
  background: none;
  cursor: nwse-resize;
  touch-action: none;
}
.land-video__grip::before {
  content: '';
  position: absolute;
  left: 5px;
  top: 5px;
  width: 9px;
  height: 9px;
  border-left: 2px solid rgba(245, 161, 107, 0.75);
  border-top: 2px solid rgba(245, 161, 107, 0.75);
  border-top-left-radius: 5px;
}
.land-video__grip:hover::before {
  border-color: var(--land-orange);
}
.land-video__grip:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: -2px;
  border-radius: 8px 4px 4px 4px;
}

@media (prefers-reduced-motion: reduce) {
  .land-video__box,
  .land-video.is-closed .land-video__box,
  .land-video__veil,
  .land-video.is-modal .land-video__veil {
    transition: none;
    animation: none;
  }
}
</style>
