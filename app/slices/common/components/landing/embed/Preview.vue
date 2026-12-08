<script setup lang="ts">
import { EMBED_FONTS, EMBED_ICONS } from '#common/utils/embedSnippet';

/**
 * What the widget will look like, while the "Put it on your site" panel is
 * open (RANCH-48). It stands where the landing's chat stands (inline mode),
 * or in the corner as a bubble with its window, and follows every field of
 * the panel.
 *
 * A stand-in, not the widget: it is drawn here from the configuration, and
 * its replies are canned. The real chat is put aside while this shows.
 */
const props = defineProps<{
  /** The agent's state in words, as the landing's chat says it. */
  status: string;
}>();

const { config, replay } = useEmbedPanel();
const { t } = useI18n();

interface IPreviewMessage {
  id: number;
  mine: boolean;
  text: string;
}

const messages = ref<IPreviewMessage[]>([]);
const typing = ref(false);
const greeted = ref(true);
/** The bubble's window is open. */
const shown = ref(true);
const draft = ref('');
const feedEl = ref<HTMLElement | null>(null);
let seq = 0;

const floating = computed(() => config.value.mode === 'floating');
/** The attribute this preview stands for, as the snippet writes it. */
const modeCode = computed(() => `data-mode="${config.value.mode}"`);

const vars = computed(() => ({
  '--w-primary': config.value.colors['--bridle-primary'],
  '--w-primary-fg': config.value.colors['--bridle-primary-fg'],
  '--w-bg': config.value.colors['--bridle-bg'],
  '--w-fg': config.value.colors['--bridle-fg'],
  '--w-muted': config.value.colors['--bridle-muted'],
  '--w-bubble': config.value.colors['--bridle-bubble-bg'],
  '--w-border': config.value.colors['--bridle-border'],
  '--w-radius': `${config.value.radius}px`,
  '--w-font': EMBED_FONTS[config.value.font],
  '--w-offset': `${config.value.offset}px`,
}));

const initial = computed(() => (config.value.title.trim() || 'A').charAt(0).toUpperCase());
const avatarBroken = ref(false);
watch(
  () => config.value.emptyAvatar,
  () => (avatarBroken.value = false),
);
const avatar = computed(() => (avatarBroken.value ? '' : config.value.emptyAvatar.trim()));

const rich = computed(
  () => !!(config.value.emptyTitle || config.value.emptySubtitle || config.value.emptyAvatar),
);
const greeting = computed(() => (greeted.value ? config.value.greeting.trim() : ''));
const idle = computed(() => !messages.value.length && !typing.value);
const showEmpty = computed(() => idle.value && rich.value && !greeting.value);
const showChips = computed(() => idle.value && config.value.suggestions.length > 0);
const showStart = computed(() => idle.value && !greeting.value && !showEmpty.value && !showChips.value);

/** Text with `code` in backticks, as spans: no markup is ever built. */
function parts(text: string): { text: string; code: boolean }[] {
  return text
    .split('`')
    .map((part, index) => ({ text: part, code: index % 2 === 1 }))
    .filter((part) => part.text);
}

// The landing's own three questions have answers; anything else gets a line
// that says this is a preview.
const canned = computed<Record<string, string>>(() => ({
  [t('stage.starter_can')]: t('embed.reply_can'),
  // The commands are code: they go in as they are typed, in any language.
  [t('stage.starter_run')]: t('embed.reply_run', { install: 'bun add -g @cleanslice/ranch', start: 'ranch dev' }),
  [t('stage.starter_where')]: t('embed.reply_where'),
}));

function toEnd() {
  void nextTick(() => {
    const el = feedEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}

let replyTimer: ReturnType<typeof setTimeout> | undefined;
function ask(text: string) {
  const question = text.trim();
  if (!question || typing.value) return;
  messages.value.push({ id: (seq += 1), mine: true, text: question });
  typing.value = true;
  toEnd();
  clearTimeout(replyTimer);
  replyTimer = setTimeout(() => {
    typing.value = false;
    messages.value.push({
      id: (seq += 1),
      mine: false,
      text: canned.value[question] ?? t('embed.preview_reply'),
    });
    toEnd();
  }, 800);
}

function submit() {
  ask(draft.value);
  draft.value = '';
}

// "Replay greeting": the chat empties, the dots run for the set delay, the
// greeting lands.
let greetTimer: ReturnType<typeof setTimeout> | undefined;
watch(replay, () => {
  clearTimeout(greetTimer);
  clearTimeout(replyTimer);
  messages.value = [];
  greeted.value = false;
  shown.value = true;
  typing.value = true;
  greetTimer = setTimeout(
    () => {
      typing.value = false;
      greeted.value = true;
    },
    Number(config.value.greetingDelay) || 400,
  );
});

// Going to the corner opens the window, so the change is seen.
watch(floating, (on) => {
  if (on) shown.value = true;
  toEnd();
});

onBeforeUnmount(() => {
  clearTimeout(replyTimer);
  clearTimeout(greetTimer);
});
</script>

<template>
  <div class="land-embed-preview" data-embed-preview :data-embed-mode="config.mode">
    <span class="land-embed-preview__tag" aria-hidden="true">
      {{ $t('embed.preview_tag') }}
      · <code>{{ modeCode }}</code>
      <template v-if="!floating"> · <code>{{ config.mount }}</code></template>
    </span>

    <!-- In the corner: the chat's place in the page says where it went. -->
    <p v-if="floating" class="land-embed-preview__moved">{{ $t('embed.preview_moved') }}</p>

    <Teleport to="#land-float" :disabled="!floating">
      <div
        class="land-embed-w"
        :class="[floating ? 'is-floating' : 'is-inline', `is-${config.corner}`, { 'is-closed': floating && !shown }]"
        :style="vars"
        data-embed-widget
      >
        <div v-show="!floating || shown" class="land-embed-w__panel">
          <header class="land-embed-w__head">
            <span class="land-embed-w__avatar" aria-hidden="true">
              <img v-if="avatar" :src="avatar" alt="" @error="avatarBroken = true" />
              <template v-else>{{ initial }}</template>
            </span>
            <div class="land-embed-w__who">
              <b data-embed-title>{{ config.title }}</b>
              <small>{{ props.status }}</small>
            </div>
            <button
              v-if="floating"
              type="button"
              class="land-embed-w__x"
              :aria-label="$t('embed.preview_close')"
              @click="shown = false"
            >
              <Icon name="x" :size="14" />
            </button>
          </header>

          <div ref="feedEl" class="land-embed-w__feed">
            <div v-if="greeting" class="land-embed-w__bubble" data-embed-greeting>
              <template v-for="(part, index) in parts(greeting)" :key="index">
                <code v-if="part.code">{{ part.text }}</code>
                <template v-else>{{ part.text }}</template>
              </template>
            </div>
            <div v-if="showEmpty" class="land-embed-w__empty">
              <b v-if="config.emptyTitle">{{ config.emptyTitle }}</b>
              <small v-if="config.emptySubtitle">{{ config.emptySubtitle }}</small>
            </div>
            <div v-if="showChips" class="land-embed-w__chips" :class="{ 'is-centre': rich && !greeting }">
              <button
                v-for="(suggestion, index) in config.suggestions"
                :key="`${index}-${suggestion}`"
                type="button"
                data-embed-chip
                @click="ask(suggestion)"
              >
                {{ suggestion }}
              </button>
            </div>
            <p v-if="showStart" class="land-embed-w__start">{{ $t('embed.preview_start') }}</p>
            <div
              v-for="message in messages"
              :key="message.id"
              class="land-embed-w__bubble"
              :class="{ 'is-mine': message.mine }"
              data-embed-message
            >
              <template v-if="message.mine">{{ message.text }}</template>
              <template v-for="(part, index) in parts(message.text)" v-else :key="index">
                <code v-if="part.code">{{ part.text }}</code>
                <template v-else>{{ part.text }}</template>
              </template>
            </div>
            <span v-if="typing" class="land-embed-w__typing" aria-hidden="true"><i /><i /><i /></span>
          </div>

          <form class="land-embed-w__input" @submit.prevent="submit">
            <span class="land-embed-w__clip" aria-hidden="true"><Icon name="paperclip" :size="17" /></span>
            <input
              v-model="draft"
              type="text"
              :placeholder="config.placeholder"
              :aria-label="$t('embed.preview_message')"
              data-embed-input
            />
            <button type="submit" class="land-embed-w__send" :aria-label="$t('embed.preview_send')">
              <Icon name="arrow-right" :size="17" />
            </button>
          </form>
        </div>

        <button
          v-if="floating"
          type="button"
          class="land-embed-w__fab"
          :aria-label="$t('embed.preview_bubble')"
          :aria-expanded="shown"
          data-embed-fab
          @click="shown = !shown"
        >
          <Icon v-if="shown" name="x" :size="22" />
          <!-- The shapes are constants of this app, not anyone's input. -->
          <svg
            v-else
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            v-html="EMBED_ICONS[config.fabIcon]"
          />
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* Laid over the chat's place in the hero. */
.land-embed-preview {
  position: absolute;
  inset: 0;
}
.land-embed-preview__tag {
  position: absolute;
  left: 0;
  top: -24px;
  font: 11.5px/1 var(--land-mono);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--land-orange);
  white-space: nowrap;
}
.land-embed-preview__tag code {
  font: inherit;
  text-transform: none;
}
.land-embed-preview__moved {
  position: absolute;
  inset: 0;
  margin: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  border: 1px dashed rgba(245, 161, 107, 0.45);
  border-radius: 22px;
  background: rgba(9, 7, 13, 0.55);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  font-size: 13px;
  text-align: center;
  color: var(--land-text-2);
}

/* ── The stand-in widget ───────────────────────────────────────── */
.land-embed-w {
  font-family: var(--w-font);
  text-align: left;
}
.land-embed-w.is-inline {
  position: absolute;
  inset: 0;
}
.land-embed-w.is-floating {
  position: fixed;
  right: calc(var(--w-offset) + var(--land-embed-drawer, 0px));
  bottom: calc(var(--w-offset) + var(--land-embed-sheet, 0px));
  z-index: 52;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 14px;
  transition:
    right 0.45s cubic-bezier(0.2, 0.8, 0.2, 1),
    left 0.45s cubic-bezier(0.2, 0.8, 0.2, 1),
    bottom 0.25s;
}
.land-embed-w.is-floating.is-left {
  right: auto;
  left: var(--w-offset);
  align-items: flex-start;
}
.land-embed-w__panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: color-mix(in srgb, var(--w-bg) 85%, transparent);
  -webkit-backdrop-filter: blur(18px);
  backdrop-filter: blur(18px);
  color: var(--w-fg);
  border: 1px solid var(--w-border);
  border-radius: var(--w-radius);
  box-shadow: 0 30px 80px -30px rgba(0, 0, 0, 0.8);
}
.land-embed-w.is-floating .land-embed-w__panel {
  width: min(380px, calc(100vw - 32px));
  height: min(540px, calc(100vh - 140px - var(--land-embed-sheet, 0px)));
  transform-origin: bottom right;
  animation: land-embed-pop 0.3s cubic-bezier(0.2, 1.2, 0.3, 1);
}
.land-embed-w.is-floating.is-left .land-embed-w__panel {
  transform-origin: bottom left;
}
@keyframes land-embed-pop {
  from {
    opacity: 0;
    transform: scale(0.7) translateY(16px);
  }
}
.land-embed-w__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--w-border);
  flex: none;
}
.land-embed-w__avatar {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: calc(var(--w-radius) * 0.7);
  background: var(--w-bubble);
  font-weight: 600;
  overflow: hidden;
  flex: none;
}
.land-embed-w__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.land-embed-w__who {
  flex: 1;
  min-width: 0;
}
.land-embed-w__who b {
  display: block;
  font-size: 15px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.land-embed-w__who small {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--w-muted);
}
.land-embed-w__who small::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 99px;
  background: #5fd39a;
}
.land-embed-w__x {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--w-muted);
  cursor: pointer;
  flex: none;
}
.land-embed-w__feed {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px 20px;
  font-size: 14px;
}
.land-embed-w__bubble {
  align-self: flex-start;
  max-width: 84%;
  padding: 10px 14px;
  border-radius: var(--w-radius);
  background: var(--w-bubble);
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.land-embed-w__bubble.is-mine {
  align-self: flex-end;
  background: var(--w-primary);
  color: var(--w-primary-fg);
}
.land-embed-w__bubble code {
  font-family: var(--land-mono);
  font-size: 0.88em;
  background: rgba(255, 255, 255, 0.1);
  padding: 1px 5px;
  border-radius: 5px;
}
.land-embed-w__typing {
  align-self: flex-start;
  display: inline-flex;
  gap: 4px;
  padding: 12px 14px;
  border-radius: var(--w-radius);
  background: var(--w-bubble);
}
.land-embed-w__typing i {
  width: 6px;
  height: 6px;
  border-radius: 99px;
  background: var(--w-muted);
  animation: land-embed-dot 1s infinite;
}
.land-embed-w__typing i:nth-child(2) {
  animation-delay: 0.15s;
}
.land-embed-w__typing i:nth-child(3) {
  animation-delay: 0.3s;
}
@keyframes land-embed-dot {
  0%,
  80%,
  100% {
    opacity: 0.3;
  }
  40% {
    opacity: 1;
    transform: translateY(-3px);
  }
}
.land-embed-w__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 0;
  text-align: center;
}
.land-embed-w__empty b {
  font-size: 16px;
}
.land-embed-w__empty small {
  color: var(--w-muted);
}
.land-embed-w__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.land-embed-w__chips.is-centre {
  justify-content: center;
}
.land-embed-w__chips button {
  border: 1px solid var(--w-border);
  background: transparent;
  color: var(--w-fg);
  border-radius: 999px;
  padding: 7px 13px;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.land-embed-w__chips button:hover {
  border-color: var(--w-primary);
}
.land-embed-w__start {
  margin: auto;
  font-size: 13px;
  color: var(--w-muted);
}
.land-embed-w__input {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px 14px;
  border-top: 1px solid var(--w-border);
  flex: none;
}
.land-embed-w__clip {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--w-muted);
  flex: none;
}
.land-embed-w__input input {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--w-border);
  background: rgba(0, 0, 0, 0.18);
  border-radius: calc(var(--w-radius) * 0.8);
  padding: 10px 12px;
  outline: 0;
  font: inherit;
  font-size: 14px;
  color: var(--w-fg);
}
.land-embed-w__input input::placeholder {
  color: var(--w-muted);
}
.land-embed-w__input input:focus {
  border-color: var(--w-primary);
}
.land-embed-w__send {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: calc(var(--w-radius) * 0.7);
  background: var(--w-primary);
  color: var(--w-primary-fg);
  cursor: pointer;
  flex: none;
}
.land-embed-w__fab {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border: 0;
  border-radius: 999px;
  background: var(--w-primary);
  color: var(--w-primary-fg);
  box-shadow: 0 30px 80px -30px rgba(0, 0, 0, 0.8);
  cursor: pointer;
  flex: none;
}
.land-embed-w__fab svg {
  width: 24px;
  height: 24px;
}
.land-embed-w :is(button, input):focus-visible {
  outline: 2px solid var(--w-primary);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .land-embed-w.is-floating,
  .land-embed-w.is-floating .land-embed-w__panel,
  .land-embed-w__typing i {
    transition: none;
    animation: none;
  }
}
</style>
