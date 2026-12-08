<script setup lang="ts">
import {
  EMBED_COLORS,
  EMBED_ICONS,
  EMBED_PINNED_VERSION,
  EMBED_PRESETS,
  embedContrast,
  embedVersionsFor,
  type EmbedColors,
  type EmbedCorners,
  type EmbedFonts,
  type EmbedIcons,
  type EmbedSources,
  type EmbedVersions,
  type IEmbedPreset,
} from '#common/utils/embedSnippet';

/**
 * The fields of the "Put it on your site" panel (RANCH-48), one tab at a
 * time. Every field writes straight into the panel's configuration, so the
 * preview and the code follow each keystroke.
 */
/**
 * The widget's own names, shown beside the field that sets each: code, the
 * same in every language.
 */
const CODE: Record<string, string> = {
  'data-api-url': 'data-api-url',
  'data-agent-id': 'data-agent-id',
  '--bridle-radius': '--bridle-radius',
  '--bridle-font': '--bridle-font',
  'data-fab-icon': 'data-fab-icon',
  'data-title': 'data-title',
  'data-placeholder': 'data-placeholder',
  'data-greeting': 'data-greeting',
  'data-greeting-delay': 'data-greeting-delay',
  'data-suggestions': 'data-suggestions',
  'data-empty-title': 'data-empty-title',
  'data-empty-subtitle': 'data-empty-subtitle',
  'data-empty-avatar': 'data-empty-avatar',
  'data-prompt': 'data-prompt',
  'data-mount': 'data-mount',
  'data-custom-css': 'data-custom-css',
  'data-stylesheet': 'data-stylesheet',
};
/** Sample values in the fields: addresses, selectors and CSS, not prose. */
const SAMPLE = {
  apiUrl: 'https://api.your-ranch.example.com',
  agentId: 'agent-…',
  title: 'Agent Chat',
  placeholder: 'Type a message...',
  avatar: '/avatars/agent.png',
  mount: '#bridle-chat',
  css: '.bridle__panel { border: 1px solid #c5d5ff; }',
  stylesheet: '/css/bridle-overrides.css',
  classes: '.bridle__panel, .bridle__header, .bridle__messages, .bridle__bubble, .bridle__input, .bridle__fab',
};

const emit = defineEmits<{ say: [text: string] }>();

const { config, tab, replay } = useEmbedPanel();
const { t } = useI18n();
const format = useFormat();

// ── Setup ─────────────────────────────────────────────────────
const sources: { value: EmbedSources; label: string }[] = [
  { value: 'cdn', label: 'embed.source_cdn' },
  { value: 'jsdelivr', label: 'embed.source_jsdelivr' },
];
const versions = computed(() => embedVersionsFor(config.value.source));

function setSource(source: EmbedSources) {
  config.value.source = source;
  // An exact version is not something the Bridle CDN keeps.
  if (!embedVersionsFor(source).includes(config.value.version)) config.value.version = 'major';
}
const versionHint = computed(() => `embed.version_${config.value.version}_hint`);

// ── Look ──────────────────────────────────────────────────────
const colors: { key: EmbedColors; label: string; hint: string }[] = [
  { key: '--bridle-primary', label: 'embed.color_primary', hint: 'embed.color_primary_hint' },
  { key: '--bridle-primary-fg', label: 'embed.color_primary_fg', hint: 'embed.color_primary_fg_hint' },
  { key: '--bridle-bg', label: 'embed.color_bg', hint: 'embed.color_bg_hint' },
  { key: '--bridle-fg', label: 'embed.color_fg', hint: 'embed.color_fg_hint' },
  { key: '--bridle-muted', label: 'embed.color_muted', hint: 'embed.color_muted_hint' },
  { key: '--bridle-bubble-bg', label: 'embed.color_bubble', hint: 'embed.color_bubble_hint' },
  { key: '--bridle-border', label: 'embed.color_border', hint: 'embed.color_border_hint' },
];
const fonts: EmbedFonts[] = ['system', 'geist', 'inter', 'serif'];
const icons = Object.keys(EMBED_ICONS) as EmbedIcons[];
const corners: EmbedCorners[] = ['right', 'left'];

function applyPreset(preset: IEmbedPreset) {
  for (const key of EMBED_COLORS) {
    const value = preset.colors[key];
    if (value) config.value.colors[key] = value;
  }
  config.value.radius = preset.radius;
  emit('say', t('embed.preset_applied', { name: t(`embed.preset_${preset.key}`) }));
}

const contrast = computed(() =>
  embedContrast(config.value.colors['--bridle-primary'], config.value.colors['--bridle-primary-fg']),
);
const contrastText = computed(() =>
  t(contrast.value < 4.5 ? 'embed.contrast_low' : 'embed.contrast_ok', {
    ratio: format.number(Math.round(contrast.value * 10) / 10),
  }),
);

// The bubble's icon, corner and offset mean nothing in the page: touching
// one shows the bubble.
function setIcon(icon: EmbedIcons) {
  config.value.fabIcon = icon;
  config.value.mode = 'floating';
}
function setCorner(corner: EmbedCorners) {
  config.value.corner = corner;
  config.value.mode = 'floating';
}
function setOffset(event: Event) {
  config.value.offset = Number((event.target as HTMLInputElement).value);
  config.value.mode = 'floating';
}

// ── Content ───────────────────────────────────────────────────
const draft = ref('');
function addSuggestion() {
  const text = draft.value.trim();
  if (!text) return;
  config.value.suggestions.push(text);
  draft.value = '';
}
function removeSuggestion(index: number) {
  config.value.suggestions.splice(index, 1);
}
const longSuggestion = computed(() => config.value.suggestions.some((s) => s.length > 40));
const delayText = computed(() =>
  t('embed.delay_value', { seconds: format.number(config.value.greetingDelay / 1000) }),
);
function replayGreeting() {
  if (!config.value.greeting.trim()) {
    emit('say', t('embed.replay_empty'));
    return;
  }
  replay.value += 1;
}

// ── Context ───────────────────────────────────────────────────
const inserts = ['embed.insert_page', 'embed.insert_plan', 'embed.insert_locale', 'embed.insert_section'];
function insert(key: string) {
  const text = t(key);
  const now = config.value.prompt.trim();
  config.value.prompt = now ? `${now} · ${text}` : text;
}

const versionLabel = (version: EmbedVersions) =>
  version === 'pinned' ? EMBED_PINNED_VERSION : t(`embed.version_${version}`);
</script>

<template>
  <div class="land-embed-form" :data-embed-tab="tab">
    <!-- Setup: where the widget is installed and who may talk to it. -->
    <template v-if="tab === 'setup'">
      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_ranch') }}</h3>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.api_label') }}
            <code>{{ CODE['data-api-url'] }}</code>
          </span>
          <input
            v-model="config.apiUrl"
            class="land-embed-form__input"
            type="url"
            :placeholder="SAMPLE.apiUrl"
            data-embed-field="apiUrl"
          />
          <span class="land-embed-form__hint">{{ $t('embed.api_hint') }}</span>
        </label>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.agent_label') }}
            <code>{{ CODE['data-agent-id'] }}</code>
          </span>
          <input
            v-model="config.agentId"
            class="land-embed-form__input"
            type="text"
            :placeholder="SAMPLE.agentId"
            data-embed-field="agentId"
          />
          <span class="land-embed-form__hint">{{ $t('embed.agent_hint') }}</span>
        </label>
      </section>

      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_access') }}</h3>
        <div class="land-embed-form__access">
          <button
            type="button"
            class="land-embed-form__card"
            :aria-pressed="config.access === 'public'"
            data-embed-access="public"
            @click="config.access = 'public'"
          >
            <b>{{ $t('embed.access_public') }}</b>
            <span>{{ $t('embed.access_public_text') }}</span>
          </button>
          <button
            type="button"
            class="land-embed-form__card"
            :aria-pressed="config.access === 'private'"
            data-embed-access="private"
            @click="config.access = 'private'"
          >
            <b>{{ $t('embed.access_private') }}</b>
            <span>{{ $t('embed.access_private_text') }}</span>
          </button>
        </div>
        <p class="land-embed-form__hint">
          {{ $t(config.access === 'public' ? 'embed.access_public_hint' : 'embed.access_private_hint') }}
        </p>
      </section>

      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_source') }}</h3>
        <div class="land-embed-form__field">
          <span class="land-embed-form__label">{{ $t('embed.source_label') }}</span>
          <div class="land-embed-seg" role="group" :aria-label="$t('embed.source_label')">
            <button
              v-for="source in sources"
              :key="source.value"
              type="button"
              :aria-pressed="config.source === source.value"
              :data-embed-source="source.value"
              @click="setSource(source.value)"
            >
              {{ $t(source.label) }}
            </button>
          </div>
          <span class="land-embed-form__hint">{{ $t('embed.source_hint') }}</span>
        </div>
        <div class="land-embed-form__field">
          <span class="land-embed-form__label">{{ $t('embed.version_label') }}</span>
          <div class="land-embed-seg" role="group" :aria-label="$t('embed.version_label')">
            <button
              v-for="version in versions"
              :key="version"
              type="button"
              :aria-pressed="config.version === version"
              :data-embed-version="version"
              @click="config.version = version"
            >
              {{ versionLabel(version) }}
            </button>
          </div>
          <span class="land-embed-form__hint">{{ $t(versionHint) }}</span>
        </div>
      </section>
    </template>

    <!-- Look: the widget's colours, shape and bubble. -->
    <template v-else-if="tab === 'look'">
      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_presets') }}</h3>
        <div class="land-embed-form__pills">
          <button
            v-for="preset in EMBED_PRESETS"
            :key="preset.key"
            type="button"
            class="land-embed-form__pill"
            :data-embed-preset="preset.key"
            @click="applyPreset(preset)"
          >
            <i :style="{ background: preset.colors['--bridle-primary'] }" />
            {{ $t(`embed.preset_${preset.key}`) }}
          </button>
        </div>
      </section>

      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_colors') }}</h3>
        <div class="land-embed-form__swatches">
          <label v-for="color in colors" :key="color.key" class="land-embed-form__swatch" :title="$t(color.hint)">
            <input
              v-model="config.colors[color.key]"
              type="color"
              :aria-label="$t(color.label)"
              :data-embed-color="color.key"
            />
            <span>
              <b>{{ $t(color.label) }}</b>
              <code>{{ config.colors[color.key] }}</code>
            </span>
          </label>
        </div>
        <p
          class="land-embed-form__hint"
          :class="{ 'is-warn': contrast < 4.5 }"
          data-embed-contrast
        >
          {{ contrastText }}
        </p>
        <p class="land-embed-form__hint">{{ $t('embed.scheme_hint') }}</p>
      </section>

      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_shape') }}</h3>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.radius_label') }}
            <code>{{ CODE['--bridle-radius'] }}</code>
          </span>
          <span class="land-embed-form__range">
            <input v-model.number="config.radius" type="range" min="0" max="24" data-embed-field="radius" />
            <output>{{ $t('embed.pixels', { value: config.radius }) }}</output>
          </span>
        </label>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.font_label') }}
            <code>{{ CODE['--bridle-font'] }}</code>
          </span>
          <select v-model="config.font" class="land-embed-form__input" data-embed-field="font">
            <option v-for="font in fonts" :key="font" :value="font">{{ $t(`embed.font_${font}`) }}</option>
          </select>
        </label>
      </section>

      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_bubble') }}</h3>
        <div class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.icon_label') }}
            <code>{{ CODE['data-fab-icon'] }}</code>
          </span>
          <div class="land-embed-form__icons">
            <button
              v-for="icon in icons"
              :key="icon"
              type="button"
              :aria-pressed="config.fabIcon === icon"
              :aria-label="$t(`embed.icon_${icon}`)"
              :data-embed-icon="icon"
              @click="setIcon(icon)"
            >
              <!-- The shapes are constants of this app, not anyone's input. -->
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                v-html="EMBED_ICONS[icon]"
              />
            </button>
          </div>
        </div>
        <div class="land-embed-form__row">
          <div class="land-embed-form__field">
            <span class="land-embed-form__label">{{ $t('embed.corner_label') }}</span>
            <div class="land-embed-seg" role="group" :aria-label="$t('embed.corner_label')">
              <button
                v-for="corner in corners"
                :key="corner"
                type="button"
                :aria-pressed="config.corner === corner"
                :data-embed-corner="corner"
                @click="setCorner(corner)"
              >
                {{ $t(`embed.corner_${corner}`) }}
              </button>
            </div>
          </div>
          <label class="land-embed-form__field">
            <span class="land-embed-form__label">{{ $t('embed.offset_label') }}</span>
            <span class="land-embed-form__range">
              <input
                type="range"
                min="12"
                max="120"
                :value="config.offset"
                data-embed-field="offset"
                @input="setOffset"
              />
              <output>{{ $t('embed.pixels', { value: config.offset }) }}</output>
            </span>
          </label>
        </div>
        <p class="land-embed-form__hint">{{ $t('embed.bubble_hint') }}</p>
      </section>
    </template>

    <!-- Content: what the widget says before the agent does. -->
    <template v-else-if="tab === 'content'">
      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_panel') }}</h3>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.title_label') }}
            <code>{{ CODE['data-title'] }}</code>
          </span>
          <input
            v-model="config.title"
            class="land-embed-form__input"
            type="text"
            :placeholder="SAMPLE.title"
            data-embed-field="title"
          />
        </label>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.placeholder_label') }}
            <code>{{ CODE['data-placeholder'] }}</code>
          </span>
          <input
            v-model="config.placeholder"
            class="land-embed-form__input"
            type="text"
            :placeholder="SAMPLE.placeholder"
            data-embed-field="placeholder"
          />
          <span class="land-embed-form__hint">{{ $t('embed.placeholder_hint') }}</span>
        </label>
      </section>

      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_first') }}</h3>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.greeting_label') }}
            <code>{{ CODE['data-greeting'] }}</code>
          </span>
          <textarea
            v-model="config.greeting"
            class="land-embed-form__input"
            :placeholder="$t('embed.greeting_ph')"
            data-embed-field="greeting"
          />
          <span class="land-embed-form__hint">{{ $t('embed.greeting_hint') }}</span>
        </label>
        <div class="land-embed-form__field">
          <label class="land-embed-form__field">
            <span class="land-embed-form__label">
              {{ $t('embed.delay_label') }}
              <code>{{ CODE['data-greeting-delay'] }}</code>
            </span>
            <span class="land-embed-form__range">
              <input
                v-model.number="config.greetingDelay"
                type="range"
                min="0"
                max="6000"
                step="250"
                data-embed-field="greetingDelay"
              />
              <output>{{ delayText }}</output>
            </span>
          </label>
          <button type="button" class="land-embed-form__small" data-embed-replay @click="replayGreeting">
            {{ $t('embed.replay') }}
          </button>
        </div>
        <div class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.suggestions_label') }}
            <code>{{ CODE['data-suggestions'] }}</code>
          </span>
          <div class="land-embed-form__chips">
            <span v-for="(suggestion, index) in config.suggestions" :key="`${index}-${suggestion}`">
              {{ suggestion }}
              <button
                type="button"
                :aria-label="$t('embed.suggestion_remove', { text: suggestion })"
                @click="removeSuggestion(index)"
              >
                <Icon name="x" :size="11" />
              </button>
            </span>
            <input
              v-model="draft"
              type="text"
              :placeholder="$t('embed.suggestions_ph')"
              :aria-label="$t('embed.suggestions_ph')"
              data-embed-field="suggestion"
              @keydown.enter.prevent="addSuggestion"
            />
          </div>
          <span class="land-embed-form__hint" :class="{ 'is-warn': longSuggestion }">
            {{ $t(longSuggestion ? 'embed.suggestions_long' : 'embed.suggestions_hint') }}
          </span>
        </div>
      </section>

      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_empty') }}</h3>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.empty_title_label') }}
            <code>{{ CODE['data-empty-title'] }}</code>
          </span>
          <input
            v-model="config.emptyTitle"
            class="land-embed-form__input"
            type="text"
            :placeholder="$t('embed.empty_title_ph')"
            data-embed-field="emptyTitle"
          />
        </label>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.empty_subtitle_label') }}
            <code>{{ CODE['data-empty-subtitle'] }}</code>
          </span>
          <input
            v-model="config.emptySubtitle"
            class="land-embed-form__input"
            type="text"
            :placeholder="$t('embed.empty_subtitle_ph')"
            data-embed-field="emptySubtitle"
          />
        </label>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.empty_avatar_label') }}
            <code>{{ CODE['data-empty-avatar'] }}</code>
          </span>
          <input
            v-model="config.emptyAvatar"
            class="land-embed-form__input"
            type="text"
            :placeholder="SAMPLE.avatar"
            data-embed-field="emptyAvatar"
          />
        </label>
      </section>
    </template>

    <!-- Context: what the page tells the agent. -->
    <template v-else-if="tab === 'context'">
      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_context') }}</h3>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.prompt_label') }}
            <code>{{ CODE['data-prompt'] }}</code>
          </span>
          <textarea
            v-model="config.prompt"
            class="land-embed-form__input land-embed-form__input--mono"
            :placeholder="$t('embed.prompt_ph')"
            data-embed-field="prompt"
          />
          <span class="land-embed-form__hint">{{ $t('embed.prompt_hint') }}</span>
        </label>
        <div class="land-embed-form__pills">
          <button
            v-for="key in inserts"
            :key="key"
            type="button"
            class="land-embed-form__pill"
            @click="insert(key)"
          >
            <Icon name="plus" :size="12" />
            {{ $t(key) }}
          </button>
        </div>
      </section>
    </template>

    <!-- Advanced: where the chat is mounted and what reaches its shadow root. -->
    <template v-else>
      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_place') }}</h3>
        <label v-if="config.mode === 'inline'" class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.mount_label') }}
            <code>{{ CODE['data-mount'] }}</code>
          </span>
          <input
            v-model="config.mount"
            class="land-embed-form__input"
            type="text"
            :placeholder="SAMPLE.mount"
            data-embed-field="mount"
          />
          <span class="land-embed-form__hint">{{ $t('embed.mount_hint') }}</span>
        </label>
        <p v-else class="land-embed-form__hint">{{ $t('embed.mount_floating') }}</p>
      </section>

      <section class="land-embed-form__group">
        <h3>{{ $t('embed.group_shadow') }}</h3>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.css_label') }}
            <code>{{ CODE['data-custom-css'] }}</code>
          </span>
          <textarea
            v-model="config.customCss"
            class="land-embed-form__input land-embed-form__input--mono"
            :placeholder="SAMPLE.css"
            data-embed-field="customCss"
          />
          <code class="land-embed-form__hint">{{ SAMPLE.classes }}</code>
        </label>
        <label class="land-embed-form__field">
          <span class="land-embed-form__label">
            {{ $t('embed.stylesheet_label') }}
            <code>{{ CODE['data-stylesheet'] }}</code>
          </span>
          <input
            v-model="config.stylesheet"
            class="land-embed-form__input"
            type="text"
            :placeholder="SAMPLE.stylesheet"
            data-embed-field="stylesheet"
          />
          <span class="land-embed-form__hint">{{ $t('embed.stylesheet_hint') }}</span>
        </label>
      </section>
    </template>
  </div>
</template>

<style scoped>
.land-embed-form {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.land-embed-form__group {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.land-embed-form__group h3 {
  margin: 0;
  font: 500 11px/1 var(--land-mono);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--land-text-3);
}
.land-embed-form__field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.land-embed-form__label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 550;
}
.land-embed-form__label code {
  margin-left: auto;
  font: 400 11px/1 var(--land-mono);
  color: var(--land-text-3);
  white-space: nowrap;
}
.land-embed-form__hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--land-text-3);
}
code.land-embed-form__hint {
  font-family: var(--land-mono);
  font-size: 11.5px;
}
.land-embed-form__hint.is-warn {
  color: #f3c26b;
}
.land-embed-form__input {
  width: 100%;
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid var(--land-border-2);
  border-radius: 10px;
  padding: 8px 11px;
  outline: 0;
  font: inherit;
  font-size: 14px;
  color: var(--land-text);
}
.land-embed-form__input::placeholder {
  color: var(--land-text-3);
}
.land-embed-form__input:focus {
  border-color: rgba(245, 161, 107, 0.6);
  box-shadow: 0 0 0 3px rgba(245, 161, 107, 0.12);
}
select.land-embed-form__input option {
  background: #130e19;
}
textarea.land-embed-form__input {
  resize: vertical;
  min-height: 70px;
  font-size: 13.5px;
  line-height: 1.5;
}
.land-embed-form__input--mono {
  font-family: var(--land-mono);
  font-size: 12.5px;
}
.land-embed-form__row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.land-embed-form__access {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.land-embed-form__card {
  text-align: left;
  border: 1px solid var(--land-border-2);
  background: rgba(0, 0, 0, 0.2);
  border-radius: 12px;
  padding: 10px 12px;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.land-embed-form__card b {
  display: block;
  font-size: 13.5px;
}
.land-embed-form__card span {
  font-size: 12px;
  color: var(--land-text-3);
}
.land-embed-form__card[aria-pressed='true'] {
  border-color: var(--land-orange);
  box-shadow: 0 0 0 3px rgba(245, 161, 107, 0.12);
  background: rgba(245, 161, 107, 0.06);
}
.land-embed-form__pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.land-embed-form__pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  border: 1px solid var(--land-border-2);
  background: rgba(0, 0, 0, 0.2);
  border-radius: 99px;
  padding: 5px 11px 5px 6px;
  font: inherit;
  font-size: 12.5px;
  color: inherit;
  cursor: pointer;
}
.land-embed-form__pill i {
  width: 16px;
  height: 16px;
  border-radius: 99px;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.2);
}
.land-embed-form__pill:hover {
  border-color: rgba(245, 161, 107, 0.5);
}
.land-embed-form__swatches {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.land-embed-form__swatch {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid var(--land-border);
  border-radius: 10px;
  padding: 5px 8px;
  cursor: pointer;
}
.land-embed-form__swatch input {
  width: 26px;
  height: 26px;
  border: 0;
  padding: 0;
  background: none;
  cursor: pointer;
  flex: none;
}
.land-embed-form__swatch input::-webkit-color-swatch-wrapper {
  padding: 0;
}
.land-embed-form__swatch input::-webkit-color-swatch {
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 7px;
}
.land-embed-form__swatch span {
  min-width: 0;
}
.land-embed-form__swatch b {
  display: block;
  font-size: 12.5px;
  font-weight: 550;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.land-embed-form__swatch code {
  font: 11px/1 var(--land-mono);
  color: var(--land-text-3);
}
.land-embed-form__range {
  display: flex;
  align-items: center;
  gap: 10px;
}
.land-embed-form__range input {
  flex: 1;
  min-width: 0;
  accent-color: var(--land-orange);
}
.land-embed-form__range output {
  min-width: 44px;
  text-align: right;
  font: 12px/1 var(--land-mono);
  color: var(--land-text-2);
}
.land-embed-form__icons {
  display: flex;
  gap: 6px;
}
.land-embed-form__icons button {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  border: 1px solid var(--land-border-2);
  background: rgba(0, 0, 0, 0.2);
  color: var(--land-text-2);
  cursor: pointer;
}
.land-embed-form__icons button[aria-pressed='true'] {
  border-color: var(--land-orange);
  color: var(--land-orange);
  box-shadow: 0 0 0 3px rgba(245, 161, 107, 0.12);
}
.land-embed-form__icons svg {
  width: 19px;
  height: 19px;
}
.land-embed-form__small {
  align-self: flex-start;
  border: 1px solid var(--land-border-2);
  background: rgba(255, 255, 255, 0.04);
  border-radius: 9px;
  padding: 5px 11px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 550;
  color: inherit;
  cursor: pointer;
}
.land-embed-form__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid var(--land-border-2);
  border-radius: 10px;
  padding: 6px;
}
.land-embed-form__chips span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: rgba(255, 255, 255, 0.07);
  border-radius: 99px;
  padding: 3px 4px 3px 10px;
  font-size: 12.5px;
}
.land-embed-form__chips span button {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 99px;
  background: none;
  color: var(--land-text-3);
  cursor: pointer;
}
.land-embed-form__chips input {
  flex: 1;
  min-width: 120px;
  border: 0;
  background: none;
  outline: 0;
  padding: 3px 4px;
  font: inherit;
  font-size: 13px;
  color: inherit;
}
.land-embed-form :is(button, input, select, textarea):focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
</style>
