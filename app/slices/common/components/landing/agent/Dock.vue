<script setup lang="ts">
import type { IAgentData } from '#agent/stores/agent';
import { BridleRoleTypes } from '#bridle/domain';
import { LIMIT_OFFER } from '#bridle/utils/limitOffer';
import {
  dockFrame,
  dockPhase,
  dockProgress,
  unreadAfter,
  type DockPhases,
  type IDockFrame,
  type IDockView,
} from '#common/utils/dockMorph';

/**
 * The landing's demo chat as one element with three states (RANCH-47): the
 * panel in the hero, the same panel flying into the corner as the page
 * scrolls on, and the bubble it lands as. Pressing the bubble opens the same
 * conversation in a window beside it.
 *
 * The scroll drives the flight, not a timer: scrolling back rewinds it. The
 * arithmetic is `dockMorph.ts`; this component measures the panel's place,
 * asks it for a frame and writes that frame as styles.
 *
 * One chat throughout. It is moved, never mounted a second time: out of the
 * hero with the panel (the hero clips and stacks, the corner must not), and
 * into the window while that is open.
 *
 * `pinned`: a page with no hero. The bubble is there from the start, and the
 * chat is not started until the visitor opens it.
 */
const props = withDefaults(
  defineProps<{
    agent: IAgentData;
    pinned?: boolean;
    /**
     * Put aside: the embed panel is open and its preview stands in the
     * chat's place (RANCH-48). Nothing of the dock shows, wherever it is.
     */
    held?: boolean;
  }>(),
  { pinned: false, held: false },
);

const emit = defineEmits<{
  /** The visitor asked for the embed panel from the window. */
  embed: [];
}>();

const { t, te } = useI18n();
const localePath = useLocalePath();

// A visitor who meets the agent's message limit is offered the account
// rather than only a clock (RANCH-15); the notice shows it when provided.
provide(
  LIMIT_OFFER,
  computed(() => ({ to: localePath('/register'), label: t('stage.limit_offer') })),
);
const fx = useFxTokens();
const bridleStore = useBridleStore();
// A question a visitor sends the demo agent, counted for the Growth page's
// funnel (RANCH-89). Read off the store's own action, so the chat itself
// (shared with the console and share links) sends nothing new.
const stopCounting = bridleStore.$onAction(({ name, args }) => {
  if (name === 'sendMessage' && args[0]?.agentId === props.agent.id) trackEvent('demo_question_sent');
});

const slotEl = ref<HTMLElement | null>(null);
const agentEl = ref<HTMLElement | null>(null);
const shellEl = ref<HTMLElement | null>(null);
const avatarEl = ref<HTMLElement | null>(null);
const chatEl = ref<HTMLElement | null>(null);
const hitEl = ref<HTMLButtonElement | null>(null);
const windowEl = ref<HTMLElement | null>(null);
const windowBodyEl = ref<HTMLElement | null>(null);
/** The layer at the page root the panel moves to once it leaves the hero. */
const floatEl = ref<HTMLElement | null>(null);

// `docked` until the first measurement, on every page: the server renders
// the panel in its place, and a pinned bubble has no place to be seen in.
const phase = ref<DockPhases>('docked');
const open = ref(false);
const landed = ref(false);
const tip = ref(false);
const unread = ref(0);
const narrow = ref(false);
/** The chat in the panel has faded too far to be used: it takes no input. */
const faded = ref(false);
/** The chat is mounted: at once in a hero, on the first opening when pinned. */
const chatWanted = ref(!props.pinned);

const initial = computed(() => props.agent.name.trim().charAt(0).toUpperCase() || 'R');

// Status vocabulary is the console's (`status.*` keys live in the agent slice).
const status = computed(() => props.agent.status ?? 'running');
const statusLabel = computed(() => {
  const key = `status.${status.value}`;
  return te(key) ? t(key) : status.value;
});

// Questions any agent of a Ranch can answer. They are the page's own copy
// until an agent can carry its own.
const starters = ['stage.starter_can', 'stage.starter_run', 'stage.starter_where'];

// ── What the bubble says about the conversation ───────────────
const messages = computed(() => bridleStore.messagesFor(props.agent.id));
const talked = computed(() => messages.value.length > 0);
const replies = computed(
  () => messages.value.filter((m) => m.role === BridleRoleTypes.Agent && !m.streaming).length,
);
const tipText = computed(() =>
  t(talked.value ? 'stage.tip_continue' : 'stage.tip_ask', { name: props.agent.name }),
);
// A reply counts as unread when it ends a turn the visitor was not looking
// at. Messages that arrive because the conversation is being opened (the
// kept copy, the server's page) are history, not news, so only growth during
// a live turn is counted: the agent is working, or a reply is still being
// written (a kept reply never carries that mark).
const live = computed(
  () => bridleStore.isPending(props.agent.id) || messages.value.some((m) => m.streaming === true),
);
watch(
  () => [replies.value, live.value] as const,
  ([now, liveNow], [before, liveBefore]) => {
    if (!liveNow && !liveBefore) return;
    unread.value = unreadAfter(unread.value, before, now, phase.value !== 'docked' && !open.value);
  },
);

// ── The flight ────────────────────────────────────────────────
function view(): IDockView {
  return {
    width: document.documentElement.clientWidth,
    height: window.innerHeight,
    bubble: narrow.value ? 56 : 60,
    gap: narrow.value ? 16 : 24,
  };
}

/** The chat's scrolling feed, wherever the chat is at the moment. */
function feed(): HTMLElement | null {
  return chatEl.value?.querySelector<HTMLElement>('[data-chat-state]') ?? null;
}

/**
 * Moving an element in the page resets how far it was scrolled. Called just
 * BEFORE a change that moves the chat: reads the position now, puts it back
 * (or goes to the newest message) once the move has happened.
 */
function keepFeedScroll(toEnd = false) {
  const top = feed()?.scrollTop ?? 0;
  return () => {
    void nextTick(() => {
      const el = feed();
      if (el) el.scrollTop = toEnd ? el.scrollHeight : top;
    });
  };
}

/** The border light runs faster while the panel flies. */
function speedBeam(fast: boolean) {
  try {
    shellEl.value?.getAnimations({ subtree: true }).forEach((animation) => {
      animation.playbackRate = fast ? 9 : 1;
    });
  } catch {
    // No Web Animations here: the light keeps its own pace.
  }
}

let tipTimer: ReturnType<typeof setTimeout> | undefined;

function land() {
  landed.value = !fx.reducedMotion;
  tip.value = true;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => (tip.value = false), 2200);
}

function enter(next: DockPhases) {
  const restore = keepFeedScroll();
  phase.value = next;
  restore();
  if (next === 'bubble') {
    land();
  } else {
    landed.value = false;
    tip.value = false;
    clearTimeout(tipTimer);
    if (open.value) setOpen(false);
  }
  if (next === 'docked') unread.value = 0;
  speedBeam(next === 'flying');
}

function write(agent: HTMLElement, frame: IDockFrame, state: DockPhases) {
  const style = agent.style;
  if (state === 'docked') {
    // In its place the panel is laid out by the page, not by numbers.
    style.removeProperty('left');
    style.removeProperty('top');
    style.removeProperty('width');
    style.removeProperty('height');
  } else {
    style.left = `${frame.x}px`;
    style.top = `${frame.y}px`;
    style.width = `${frame.width}px`;
    style.height = `${frame.height}px`;
  }
  style.setProperty('--dock-content-a', String(frame.contentOpacity));
  style.setProperty('--dock-content-s', String(frame.contentScale));
  style.setProperty('--dock-content-y', `${frame.contentLift}px`);
  style.setProperty('--dock-glass-a', String(frame.glassOpacity));
  style.setProperty('--dock-copper-a', String(frame.copperOpacity));
  style.setProperty('--dock-flare', String(frame.flare));
  style.setProperty('--dock-beam-a', String(frame.beamOpacity));
  style.setProperty('--dock-glyph-a', String(frame.glyphOpacity));
  style.setProperty('--dock-glyph-s', String(frame.glyphScale));
  if (shellEl.value) shellEl.value.style.borderRadius = `${frame.radius}px`;
  const avatar = avatarEl.value;
  if (avatar) {
    avatar.style.transform = `translate(${frame.avatarX}px, ${frame.avatarY}px) scale(${frame.avatarScale})`;
    avatar.style.borderRadius = `${frame.avatarRadius}px`;
  }
}

function paint() {
  const agent = agentEl.value;
  if (!agent) return;
  let p = 1;
  let box = { left: 0, top: 0, width: 0, height: 0 };
  if (!props.pinned) {
    const slot = slotEl.value;
    if (!slot) return;
    const rect = slot.getBoundingClientRect();
    box = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    p = dockProgress(rect.top, rect.bottom, fx.reducedMotion);
    // The chat keeps the panel's full size while the panel shrinks around it.
    agent.style.setProperty('--dock-w0', `${rect.width}px`);
    agent.style.setProperty('--dock-h0', `${rect.height}px`);
    // Where the panel stood: a faint outline while it is on its way, and the
    // light behind it goes out with it.
    slot.style.setProperty('--dock-ghost', p > 0 && p < 1 ? String((1 - p) * 0.9) : '0');
    slot.closest<HTMLElement>('[data-dock-scene]')?.style.setProperty('--dock-glow', String(1 - p));
  }
  const next = dockPhase(p);
  if (next !== phase.value) enter(next);
  const shape = dockFrame(p, box, view(), fx.reducedMotion);
  // Usable for as long as it can be read: the first pixels of the flight
  // must not take the message box away from someone typing in it.
  const gone = next !== 'docked' && shape.contentOpacity < 0.5;
  if (gone !== faded.value) faded.value = gone;
  write(agent, shape, next);
}

let frame = 0;
function schedule() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    paint();
  });
}

// ── The window ────────────────────────────────────────────────
function setOpen(on: boolean) {
  if (on === open.value) return;
  if (on) chatWanted.value = true;
  const hadFocus = !!windowEl.value?.contains(document.activeElement);
  const restore = keepFeedScroll(true);
  open.value = on;
  restore();
  if (on) {
    unread.value = 0;
    tip.value = false;
    // After the window has grown out of the corner; no scroll, the window
    // is fixed to the screen.
    setTimeout(() => {
      if (!open.value) return;
      windowEl.value?.querySelector<HTMLElement>('textarea, input')?.focus({ preventScroll: true });
    }, 320);
  } else if (hadFocus) {
    hitEl.value?.focus({ preventScroll: true });
  }
}

watch(
  () => props.held,
  (held) => {
    if (held) setOpen(false);
  },
);

function onEmbed() {
  setOpen(false);
  emit('embed');
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) setOpen(false);
}

let narrowQuery: MediaQueryList | null = null;
function onNarrow(event: MediaQueryListEvent) {
  narrow.value = event.matches;
  schedule();
}

watch(() => fx.reducedMotion, schedule);

onMounted(() => {
  floatEl.value = document.getElementById('land-float');
  narrowQuery = window.matchMedia('(max-width: 860px)');
  narrow.value = narrowQuery.matches;
  narrowQuery.addEventListener('change', onNarrow);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('keydown', onKeydown);
  // The layer is known from the next render on; measure then.
  void nextTick(paint);
});

onBeforeUnmount(() => {
  stopCounting();
  if (frame) cancelAnimationFrame(frame);
  clearTimeout(tipTimer);
  narrowQuery?.removeEventListener('change', onNarrow);
  window.removeEventListener('scroll', schedule);
  window.removeEventListener('resize', schedule);
  window.removeEventListener('keydown', onKeydown);
  slotEl.value?.closest<HTMLElement>('[data-dock-scene]')?.style.removeProperty('--dock-glow');
});
</script>

<template>
  <div ref="slotEl" class="land-dock" :class="{ 'land-dock--pinned': pinned }">
    <span v-if="!pinned" class="land-dock__ghost" aria-hidden="true" />

    <!-- The window comes first in the page so that it is there before the
         chat is ever sent to it. Not rendered on the server: it belongs to
         the page root, and a visitor opens it by hand. -->
    <Teleport v-if="floatEl" :to="floatEl">
      <div
        ref="windowEl"
        class="land-dock__window"
        :class="{ 'is-on': open, 'is-narrow': narrow, 'is-held': held }"
        role="dialog"
        :aria-label="$t('stage.widget_label', { name: agent.name })"
        :inert="!open"
        data-dock-window
      >
        <header class="land-dock__wbar">
          <span class="land-dock__wavatar" aria-hidden="true">{{ initial }}</span>
          <div class="land-dock__who">
            <b class="land-dock__name">{{ agent.name }}</b>
            <span class="land-dock__online" :class="`is-${status}`">
              <!-- The text in a box of its own: an ellipsis needs a block, and the
                   line is a flex row for the dot (RANCH-63). -->
              <span class="truncate">{{ statusLabel }} · {{ $t('stage.agent_line') }}</span>
            </span>
          </div>
          <button
            type="button"
            class="land-dock__close"
            :aria-label="$t('stage.widget_close')"
            @click="setOpen(false)"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>
        <div ref="windowBodyEl" class="land-dock__wbody" />
        <!-- The same chat can stand on the visitor's own site: the way to
             the panel that gives the code. Only where that panel is. -->
        <p v-if="!pinned" class="land-dock__foot">
          {{ $t('stage.widget_foot') }} ·
          <button type="button" data-dock-embed @click="onEmbed">{{ $t('embed.cta') }}</button>
        </p>
      </div>
    </Teleport>

    <Teleport :to="floatEl" :disabled="phase === 'docked' || !floatEl">
      <div
        ref="agentEl"
        class="land-dock__agent"
        :class="[
          `is-${phase}`,
          {
            'is-landed': landed,
            'is-tip': tip && !open,
            'is-unread': unread > 0 && !open,
            'is-open': open,
            'is-held': held,
          },
        ]"
        :data-fx-paused="phase === 'bubble' ? '' : undefined"
        :data-dock-phase="phase"
      >
        <div ref="shellEl" class="land-dock__shell">
          <span class="land-dock__glass" />
          <span class="land-dock__copper" />
          <!-- The hero's one looping effect: a slow copper light around the
               panel edge, so the eye is led to the demo (effects contract
               #1). It fades as the panel turns into the bubble. -->
          <span class="land-dock__beam">
            <BorderBeam :duration="fx.borderBeamSeconds" :border-width="1.25" :size="220" />
          </span>

          <div class="land-dock__content" :inert="faded">
            <header class="land-dock__bar">
              <div class="land-dock__who">
                <b class="land-dock__name">{{ agent.name }}</b>
                <span class="land-dock__online" :class="`is-${status}`">
                  <!-- The text in a box of its own: an ellipsis needs a block, and the
                       line is a flex row for the dot (RANCH-63). -->
                  <span class="truncate">{{ statusLabel }} · {{ $t('stage.agent_line') }}</span>
                </span>
              </div>
              <!-- What the page offers beside the conversation (RANCH-60):
                   the hero puts the video and the embed panel here. -->
              <slot name="actions" />
            </header>
            <div class="land-dock__home" data-dock-home>
              <!-- The chat. Its home is the panel; while the window is open it is
                   moved there. One component either way, so the conversation, the
                   draft and the socket are the same. -->
              <Teleport v-if="chatWanted" :to="windowBodyEl" :disabled="!open || !windowBodyEl">
                <div ref="chatEl" class="land-dock__chat">
                  <BridleChatProvider :agent-id="agent.id" :title="agent.name" :show-header="false" look="classic">
                    <!-- No empty field: the agent's side opens with a greeting and
                         three questions a visitor can send with one press. -->
                    <template #empty="{ send }">
                      <div class="land-dock__greet" data-stage-greeting>
                        <BridleChatBubble look="classic">{{ $t('stage.greeting', { name: agent.name }) }}</BridleChatBubble>
                        <div class="land-dock__chips">
                          <button
                            v-for="key in starters"
                            :key="key"
                            type="button"
                            class="land-dock__chip"
                            data-stage-starter
                            @click="send($t(key))"
                          >
                            {{ $t(key) }}
                          </button>
                        </div>
                      </div>
                    </template>
                  </BridleChatProvider>
                </div>
              </Teleport>
            </div>
          </div>

          <!-- The panel's edge, over the chat: the message box has a
               ground of its own and would paint over a border under it. -->
          <span class="land-dock__rim" />
          <span class="land-dock__glyph" aria-hidden="true">
            <Icon :name="open ? 'x' : 'message-square'" :size="26" />
          </span>
          <span class="land-dock__ripple" aria-hidden="true" />
        </div>

        <span ref="avatarEl" class="land-dock__avatar" aria-hidden="true">{{ initial }}</span>
        <span class="land-dock__badge" aria-hidden="true">{{ unread }}</span>
        <span class="land-dock__tip" aria-hidden="true">{{ tipText }}</span>
        <button
          v-show="phase === 'bubble'"
          ref="hitEl"
          type="button"
          class="land-dock__hit"
          :aria-label="
            open ? $t('stage.widget_close') : $t('stage.widget_open', { name: agent.name })
          "
          :aria-expanded="open"
          data-dock-bubble
          @click="setOpen(!open)"
        />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* The panel's place in the hero. A height of its own: the panel is taken out
   of the page when it flies, and what follows must not jump up. */
.land-dock {
  position: relative;
  height: 514px;
}
.land-dock--pinned {
  position: fixed;
  right: 0;
  bottom: 0;
  width: 0;
  height: 0;
}
.land-dock__ghost {
  position: absolute;
  inset: 0;
  border-radius: 22px;
  border: 1px dashed rgba(245, 161, 107, 0.35);
  opacity: var(--dock-ghost, 0);
  pointer-events: none;
}

/* ── The agent: docked, flying, bubble ─────────────────────────── */
.land-dock__agent {
  --dock-bubble: 60px;
  position: absolute;
  inset: 0;
  color: var(--land-text);
  text-align: left;
}
.land-dock__agent.is-flying,
.land-dock__agent.is-bubble {
  position: fixed;
  inset: auto;
  z-index: 45;
}
.land-dock--pinned .land-dock__agent.is-docked {
  visibility: hidden;
}
.land-dock__shell {
  position: absolute;
  inset: 0;
  border-radius: 22px;
  overflow: hidden;
  isolation: isolate;
  box-shadow:
    var(--land-rim),
    0 30px 80px -30px rgba(0, 0, 0, 0.8),
    0 0 calc(var(--dock-flare, 0) * 46px) calc(var(--dock-flare, 0) * 6px)
      rgba(245, 161, 107, calc(var(--dock-flare, 0) * 0.45));
}
.land-dock__glass,
.land-dock__copper,
.land-dock__rim,
.land-dock__beam {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}
.land-dock__glass {
  background: rgba(19, 14, 25, 0.74);
  -webkit-backdrop-filter: blur(18px);
  backdrop-filter: blur(18px);
  opacity: var(--dock-glass-a, 1);
}
.land-dock__copper {
  background: radial-gradient(120% 120% at 30% 20%, #f8b98d 0%, #e9874a 45%, #b65a22 100%);
  opacity: var(--dock-copper-a, 0);
}
.land-dock__rim {
  z-index: 1;
  border: 1px solid var(--land-border-2);
  opacity: var(--dock-glass-a, 1);
}
.land-dock__beam {
  z-index: 1;
  opacity: var(--dock-beam-a, 1);
  pointer-events: none;
}

/* The panel's inside keeps the size of the panel's place while the shell
   shrinks around it, so nothing in it reflows on the way. */
.land-dock__content {
  position: absolute;
  left: 0;
  top: 0;
  width: var(--dock-w0, 100%);
  height: var(--dock-h0, 100%);
  display: flex;
  flex-direction: column;
  opacity: var(--dock-content-a, 1);
  transform: translateY(var(--dock-content-y, 0)) scale(var(--dock-content-s, 1));
  transform-origin: 30% 20%;
}
.land-dock__agent.is-bubble .land-dock__content {
  visibility: hidden;
}

/* Bar: who the visitor is talking to. The avatar is not in it: it travels on
   its own, so the bar leaves its place free. */
.land-dock__bar {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 73px;
  padding: 16px 20px 16px 72px;
  border-bottom: 1px solid var(--land-border);
  flex: none;
}
.land-dock__home {
  flex: 1;
  min-height: 0;
}
.land-dock__who {
  flex: 1;
  min-width: 0;
}
.land-dock__name {
  display: block;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.land-dock__online {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  /* Room for the dot's halo: the line clips what runs past it (a long
     status ends in an ellipsis), and the halo is 3px wider than the dot. */
  margin-left: -3px;
  padding-left: 3px;
  font-size: 13px;
  color: var(--land-text-2);
  overflow: hidden;
  white-space: nowrap;
}
.land-dock__online::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #9a92a3;
  box-shadow: 0 0 0 3px rgba(154, 146, 163, 0.15);
  flex: none;
}
.land-dock__online.is-running::before {
  background: #5fd39a;
  box-shadow: 0 0 0 3px rgba(95, 211, 154, 0.15);
}
.land-dock__online.is-deploying::before,
.land-dock__online.is-pending::before {
  background: var(--land-orange);
  box-shadow: 0 0 0 3px rgba(245, 161, 107, 0.2);
}
.land-dock__online.is-failed::before {
  background: #e5645b;
  box-shadow: 0 0 0 3px rgba(229, 100, 91, 0.15);
}

/* The avatar: the bar, the centre of the circle, a small badge on its edge. */
.land-dock__avatar {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 3;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: linear-gradient(135deg, #3a2a44, #6b4a5e);
  border: 1px solid rgba(245, 161, 107, 0.35);
  color: #fff;
  font-weight: 600;
  transform: translate(20px, 16px);
  transform-origin: 0 0;
  will-change: transform;
  pointer-events: none;
}
.land-dock__glyph {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  width: var(--dock-bubble);
  height: var(--dock-bubble);
  color: #1a1421;
  opacity: var(--dock-glyph-a, 0);
  pointer-events: none;
}
.land-dock__glyph > * {
  transform: scale(var(--dock-glyph-s, 0.6));
}

/* ── The bubble's own life once it has landed ──────────────────── */
.land-dock__agent.is-landed .land-dock__shell {
  animation: land-dock-land 0.55s cubic-bezier(0.3, 1.6, 0.5, 1);
}
@keyframes land-dock-land {
  0% {
    transform: scale(1);
  }
  35% {
    transform: scale(1.14);
  }
  65% {
    transform: scale(0.95);
  }
  100% {
    transform: scale(1);
  }
}
.land-dock__ripple {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  border: 2px solid rgba(245, 161, 107, 0.7);
  opacity: 0;
  pointer-events: none;
}
.land-dock__agent.is-landed .land-dock__ripple {
  animation: land-dock-ripple 0.9s ease-out;
}
@keyframes land-dock-ripple {
  from {
    opacity: 0.9;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(1.9);
  }
}
.land-dock__hit {
  position: absolute;
  inset: 0;
  z-index: 5;
  border: 0;
  border-radius: 999px;
  background: none;
  cursor: pointer;
}
.land-dock__hit:focus-visible {
  outline: 2px solid var(--land-text);
  outline-offset: 3px;
}
.land-dock__agent.is-bubble .land-dock__shell {
  transition: transform 0.15s;
}
.land-dock__agent.is-bubble:hover .land-dock__shell {
  transform: scale(1.06);
}
.land-dock__tip {
  position: absolute;
  right: calc(100% + 12px);
  top: 50%;
  transform: translate(6px, -50%);
  white-space: nowrap;
  background: #f3eef6;
  color: #1a1421;
  border-radius: 12px;
  padding: 8px 12px;
  font-size: 13.5px;
  font-weight: 500;
  box-shadow: 0 10px 30px -10px rgba(0, 0, 0, 0.6);
  opacity: 0;
  pointer-events: none;
  transition:
    opacity 0.25s,
    transform 0.25s;
}
.land-dock__tip::after {
  content: '';
  position: absolute;
  right: -5px;
  top: 50%;
  width: 10px;
  height: 10px;
  background: inherit;
  transform: translateY(-50%) rotate(45deg);
  border-radius: 2px;
}
.land-dock__agent.is-bubble.is-tip .land-dock__tip,
.land-dock__agent.is-bubble:not(.is-open):hover .land-dock__tip {
  opacity: 1;
  transform: translate(0, -50%);
}
.land-dock__badge {
  position: absolute;
  right: -2px;
  top: -2px;
  z-index: 6;
  min-width: 20px;
  height: 20px;
  border-radius: 99px;
  background: #fff;
  color: #1a1421;
  font: 700 11px/20px var(--land-font);
  text-align: center;
  padding: 0 5px;
  box-shadow: 0 0 0 2px var(--land-bg);
  transform: scale(0);
  transition: transform 0.25s cubic-bezier(0.3, 1.6, 0.5, 1);
  pointer-events: none;
}
.land-dock__agent.is-bubble.is-unread .land-dock__badge {
  transform: scale(1);
}

/* ── The chat ──────────────────────────────────────────────────── */
/* The same block in the panel and in the window: it fills its home. */
.land-dock__chat {
  height: 100%;
  display: flex;
  flex-direction: column;
  color: var(--foreground);
}
.land-dock__chat > * {
  flex: 1;
  min-height: 0;
}
/* What the chat takes from the theme, and what it takes from the page
   instead. The feed is clear, so the panel's glass is what shows behind the
   messages; the visitor's bubble is light on the dark panel and the agent's
   is a quiet outline; the message box is a dark well with the page's rim. */
.land-dock__chat :deep([data-chat-state]) {
  background: transparent;
}
.land-dock__chat :deep([data-chat-state='empty']) > div {
  width: 100%;
  justify-content: flex-start;
}
.land-dock__chat :deep([data-role='user'] .bg-primary) {
  background: #f3eef6;
  color: #1a1421;
  box-shadow: none;
}
.land-dock__chat :deep(.chat-md.bg-muted) {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--land-border);
  box-shadow: none;
}
.land-dock__chat :deep(.group.rounded-2xl.bg-card) {
  background: rgba(0, 0, 0, 0.25);
  border-color: var(--land-border-2);
  box-shadow: none;
}
.land-dock__chat :deep(.group.rounded-2xl.bg-card:focus-within) {
  border-color: rgba(245, 161, 107, 0.6);
  box-shadow: 0 0 0 3px rgba(245, 161, 107, 0.12);
}

/* The greeting and the questions under it. */
.land-dock__greet {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 16px;
}
.land-dock__greet > :first-child {
  max-width: 84%;
}
.land-dock__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.land-dock__chip {
  border: 1px solid var(--land-border-2);
  background: rgba(255, 255, 255, 0.04);
  border-radius: 999px;
  padding: 8px 14px;
  font: inherit;
  font-size: 13.5px;
  color: var(--land-text);
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.3s var(--land-ease),
    border-color 0.3s var(--land-ease);
}
.land-dock__chip:hover {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(245, 161, 107, 0.45);
}
.land-dock__chip:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}

/* ── The window: the same conversation, in the corner ──────────── */
.land-dock__window {
  --dock-bubble: 60px;
  --dock-gap: 24px;
  position: fixed;
  right: var(--dock-gap);
  bottom: calc(var(--dock-gap) + var(--dock-bubble) + 14px);
  z-index: 60;
  width: 380px;
  height: min(560px, calc(100vh - 140px));
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  overflow: hidden;
  background: rgba(19, 14, 25, 0.92);
  border: 1px solid var(--land-border-2);
  color: var(--land-text);
  text-align: left;
  -webkit-backdrop-filter: blur(18px);
  backdrop-filter: blur(18px);
  box-shadow:
    0 30px 80px -20px rgba(0, 0, 0, 0.85),
    0 0 0 1px rgba(245, 161, 107, 0.08);
  transform-origin: calc(100% - 30px) calc(100% + 44px);
  transform: scale(0.2);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition:
    transform 0.42s cubic-bezier(0.2, 1.25, 0.3, 1),
    opacity 0.2s,
    visibility 0s 0.42s;
}
.land-dock__window.is-on {
  transform: none;
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition:
    transform 0.42s cubic-bezier(0.2, 1.25, 0.3, 1),
    opacity 0.2s,
    visibility 0s;
}
.land-dock__window.is-narrow {
  --dock-bubble: 56px;
  --dock-gap: 16px;
  left: 8px;
  right: 8px;
  width: auto;
  height: min(70vh, 560px);
}
.land-dock__wbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--land-border);
  flex: none;
}
.land-dock__wavatar {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, #3a2a44, #6b4a5e);
  border: 1px solid rgba(245, 161, 107, 0.35);
  color: #fff;
  font-weight: 600;
  flex: none;
}
.land-dock__close {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  border: 1px solid var(--land-border-2);
  background: none;
  color: var(--land-text-2);
  cursor: pointer;
  flex: none;
}
.land-dock__close:hover {
  color: var(--land-text);
}
.land-dock__close:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
.land-dock__wbody {
  flex: 1;
  min-height: 0;
}
.land-dock__foot {
  margin: 0;
  padding: 0 12px 10px;
  font-size: 11.5px;
  text-align: center;
  color: var(--land-text-3);
  flex: none;
}
.land-dock__foot button {
  border: 0;
  background: none;
  padding: 0;
  font: inherit;
  color: var(--land-text-2);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.land-dock__foot button:hover {
  color: var(--land-text);
}
.land-dock__foot button:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
  border-radius: 2px;
}
/* Put aside while the embed panel's preview stands in its place. */
.land-dock__agent.is-held,
.land-dock__window.is-held {
  display: none;
}

@media (max-width: 860px) {
  .land-dock__agent {
    --dock-bubble: 56px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .land-dock__window,
  .land-dock__window.is-on {
    transition: none;
  }
  .land-dock__agent.is-bubble .land-dock__shell,
  .land-dock__tip,
  .land-dock__badge {
    transition: none;
  }
}
</style>
