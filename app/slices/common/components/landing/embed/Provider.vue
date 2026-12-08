<script setup lang="ts">
import {
  EMBED_ADVANCED_KEYS,
  EMBED_CONTENT_KEYS,
  EMBED_CONTEXT_KEYS,
  EMBED_LOOK_KEYS,
  embedChangeCount,
  isEmbedChanged,
  type EmbedModes,
} from '#common/utils/embedSnippet';
import type { EmbedTabs, IEmbedCopy } from '#common/composables/useEmbedPanel';

/**
 * The landing's "Put it on your site" panel (RANCH-48): a visitor dresses
 * the Bridle widget as their own site would have it and takes the code.
 *
 * A drawer on the right; on a phone, a sheet from the bottom. The page moves
 * aside so the demo stays in view: it is the preview. Rendered at the page
 * root (`#land-float`), outside the sections, so none of them clips it.
 *
 * The state is `useEmbedPanel`; the code is `embedSnippet.ts`; this
 * component is the frame around the fields and the code.
 */
const props = defineProps<{
  /** The agent in the preview, by name. */
  name: string;
  /** The landing chat's own copy, for the look the panel starts from. */
  copy: IEmbedCopy;
}>();

const { open, config, tab, hide, reset } = useEmbedPanel();
const { t } = useI18n();

const floatEl = ref<HTMLElement | null>(null);
const drawerEl = ref<HTMLElement | null>(null);

const tabs: { key: EmbedTabs; label: string }[] = [
  { key: 'setup', label: 'embed.tab_setup' },
  { key: 'look', label: 'embed.tab_look' },
  { key: 'content', label: 'embed.tab_content' },
  { key: 'context', label: 'embed.tab_context' },
  { key: 'advanced', label: 'embed.tab_advanced' },
];
/** A tab that holds something the visitor has set carries a dot. */
const touched = computed<Record<EmbedTabs, boolean>>(() => ({
  setup: false,
  look: EMBED_LOOK_KEYS.some((key) => isEmbedChanged(config.value, key)),
  content: EMBED_CONTENT_KEYS.some((key) => isEmbedChanged(config.value, key)),
  context: EMBED_CONTEXT_KEYS.some((key) => isEmbedChanged(config.value, key)),
  advanced: EMBED_ADVANCED_KEYS.some((key) => isEmbedChanged(config.value, key)),
}));

const modes: { value: EmbedModes; label: string }[] = [
  { value: 'inline', label: 'embed.preview_inline' },
  { value: 'floating', label: 'embed.preview_floating' },
];
const changes = computed(() => embedChangeCount(config.value));

// ── A word to the visitor ─────────────────────────────────────
const said = ref('');
let saidTimer: ReturnType<typeof setTimeout> | undefined;
function say(text: string) {
  said.value = text;
  clearTimeout(saidTimer);
  saidTimer = setTimeout(() => (said.value = ''), 1900);
}

function onReset() {
  reset(props.copy);
  say(t('embed.reset'));
}

// ── Open and closed ───────────────────────────────────────────
// The page moves aside through a class on <html>: the page, the header and
// the preview in the corner all answer to it (landing.css).
function mark(on: boolean) {
  document.documentElement.classList.toggle('land-embed-open', on);
}
watch(open, (on) => {
  mark(on);
  if (on) void nextTick(() => drawerEl.value?.focus({ preventScroll: true }));
});

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) hide();
}

onMounted(() => {
  floatEl.value = document.getElementById('land-float');
  window.addEventListener('keydown', onKeydown);
  mark(open.value);
});
onBeforeUnmount(() => {
  clearTimeout(saidTimer);
  window.removeEventListener('keydown', onKeydown);
  // Leaving the page with the panel open must not leave the next one shifted.
  mark(false);
  hide();
});
</script>

<template>
  <Teleport v-if="floatEl" :to="floatEl">
    <aside
      ref="drawerEl"
      class="land-embed"
      :class="{ 'is-open': open }"
      :aria-label="$t('embed.region')"
      :inert="!open"
      tabindex="-1"
      data-embed-panel
    >
      <header class="land-embed__head">
        <div class="land-embed__titles">
          <h2 class="land-ink">{{ $t('embed.title') }}</h2>
          <p>{{ $t('embed.lede', { name }) }}</p>
        </div>
        <button
          type="button"
          class="land-embed-icon"
          :title="$t('embed.reset')"
          :aria-label="$t('embed.reset')"
          data-embed-reset
          @click="onReset"
        >
          <Icon name="rotate-ccw" :size="15" />
        </button>
        <button
          type="button"
          class="land-embed-icon"
          :aria-label="$t('embed.close')"
          data-embed-close
          @click="hide"
        >
          <Icon name="x" :size="15" />
        </button>
      </header>

      <div class="land-embed__bar">
        <span class="land-embed__bar-label">{{ $t('embed.preview') }}</span>
        <div class="land-embed-seg" role="group" :aria-label="$t('embed.preview')">
          <button
            v-for="mode in modes"
            :key="mode.value"
            type="button"
            :aria-pressed="config.mode === mode.value"
            :data-embed-mode="mode.value"
            @click="config.mode = mode.value"
          >
            {{ $t(mode.label) }}
          </button>
        </div>
        <span class="land-embed__gap" />
        <span class="land-embed__count" :title="$t('embed.changes_hint')" data-embed-count>
          {{ $t('embed.changes', changes) }}
        </span>
      </div>

      <div class="land-embed__tabs" role="tablist">
        <button
          v-for="entry in tabs"
          :key="entry.key"
          type="button"
          role="tab"
          :aria-selected="tab === entry.key"
          :data-embed-tab-button="entry.key"
          @click="tab = entry.key"
        >
          {{ $t(entry.label) }}
          <span v-if="touched[entry.key]" class="land-embed__dot">
            <span class="sr-only">{{ $t('embed.tab_changed') }}</span>
          </span>
        </button>
      </div>

      <div class="land-embed__body">
        <LandingEmbedForm @say="say" />
      </div>

      <LandingEmbedCode />

      <p v-if="said" class="land-embed__said" role="status">{{ said }}</p>
    </aside>
  </Teleport>
</template>

<style scoped>
.land-embed {
  position: fixed;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 55;
  width: 452px;
  max-width: 100vw;
  display: flex;
  flex-direction: column;
  background: rgba(19, 14, 25, 0.82);
  -webkit-backdrop-filter: blur(22px);
  backdrop-filter: blur(22px);
  border-left: 1px solid var(--land-border-2);
  box-shadow: -30px 0 80px -30px rgba(0, 0, 0, 0.85);
  color: var(--land-text);
  font-size: 15px;
  text-align: left;
  transform: translateX(102%);
  visibility: hidden;
  transition:
    transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1),
    visibility 0s 0.45s;
  outline: 0;
}
.land-embed.is-open {
  transform: none;
  visibility: visible;
  transition:
    transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1),
    visibility 0s;
}
/* A thread of copper down the panel's edge. */
.land-embed::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 10%;
  bottom: 10%;
  width: 1px;
  background: linear-gradient(180deg, transparent, rgba(245, 161, 107, 0.7), transparent);
  pointer-events: none;
}
.land-embed__head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 18px 18px 8px;
  flex: none;
}
.land-embed__titles {
  flex: 1;
  min-width: 0;
}
.land-embed__titles h2 {
  margin: 0;
  font: 700 17px/1.2 var(--land-display);
}
.land-embed__titles p {
  margin: 4px 0 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--land-text-3);
}
.land-embed__bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 18px 12px;
  flex: none;
}
.land-embed__bar-label {
  font-size: 12px;
  color: var(--land-text-3);
}
.land-embed__gap {
  flex: 1;
}
.land-embed__count {
  white-space: nowrap;
  font: 600 11.5px/1 var(--land-font);
  color: var(--land-orange);
  background: rgba(245, 161, 107, 0.12);
  border-radius: 99px;
  padding: 5px 9px;
}
.land-embed__tabs {
  display: flex;
  justify-content: space-between;
  gap: 2px;
  padding: 0 12px;
  border-bottom: 1px solid var(--land-border);
  /* Five tabs fit, in the longer language too; should a sixth come, the row
     moves sideways without a bar. */
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  flex: none;
}
.land-embed__tabs::-webkit-scrollbar {
  display: none;
}
.land-embed__tabs button {
  position: relative;
  border: 0;
  background: none;
  padding: 8px 6px 11px;
  font: inherit;
  font-size: 13.5px;
  font-weight: 550;
  color: var(--land-text-2);
  white-space: nowrap;
  cursor: pointer;
}
.land-embed__tabs button[aria-selected='true'] {
  color: var(--land-text);
}
.land-embed__tabs button[aria-selected='true']::after {
  content: '';
  position: absolute;
  left: 4px;
  right: 4px;
  bottom: 0;
  height: 2px;
  border-radius: 2px;
  background: var(--land-orange);
  box-shadow: 0 0 10px var(--land-orange);
}
.land-embed__tabs button:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: -2px;
}
.land-embed__dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-left: 5px;
  border-radius: 99px;
  background: var(--land-orange);
  vertical-align: 2px;
}
.land-embed__body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 18px 20px;
}
.land-embed__said {
  position: absolute;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  margin: 0;
  background: #f3eef6;
  color: #1a1421;
  border-radius: 11px;
  padding: 9px 14px;
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
  box-shadow: 0 12px 30px -10px rgba(0, 0, 0, 0.6);
  pointer-events: none;
}

/* A phone: a sheet from the bottom, the page above it. */
@media (max-width: 720px) {
  .land-embed {
    top: auto;
    width: 100vw;
    height: 60vh;
    border-left: 0;
    border-top: 1px solid var(--land-border-2);
    border-radius: 18px 18px 0 0;
    transform: translateY(102%);
  }
  .land-embed::before {
    display: none;
  }
  /* Five tabs across a phone. */
  .land-embed__tabs {
    padding: 0 6px;
  }
  .land-embed__tabs button {
    padding: 8px 3px 11px;
    font-size: 12.5px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .land-embed,
  .land-embed.is-open {
    transition: none;
  }
}
</style>
