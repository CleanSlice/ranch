<script setup lang="ts">
import { isChannelTokenShape } from '#agentChannel/utils/channelTokenShape';
import { MESSENGER_COPY } from '#agentChannel/utils/messengerCopy';
import { MESSENGERS } from '#agentChannel/utils/messengers';
import { satelliteAt } from '#onboarding/utils/wizard';
import type { ITemplateCard } from '#template/domain/templateCard.types';

/**
 * What stands on the agent's orbit: the messenger the person connects here,
 * and what the template brings. The bot token is checked for its shape only;
 * the API asks Telegram about it once there is an agent to keep it for.
 */
const props = defineProps<{
  template: ITemplateCard;
  ini: string;
  errorKey: string | null;
}>();
const emit = defineEmits<{ next: []; back: [] }>();
/** Empty while no bot is connected. Never stored in the browser. */
const token = defineModel<string>({ required: true });

const telegram = MESSENGERS[0];
const copy = MESSENGER_COPY[telegram.type];
const names = { name: telegram.name, provider: copy.provider, command: telegram.guideCommand };

type Filter = 'all' | 'channels' | 'tools';
const filter = ref<Filter>('all');

// What the template brings, already the agent's.
const tools = computed(() =>
  (
    [
      { id: 'skills', count: props.template.skills, icon: 'graduation-cap', color: '#c9a1e4' },
      { id: 'tool_servers', count: props.template.mcpServers, icon: 'plug', color: '#7fd6a8' },
      { id: 'knowledge_bases', count: props.template.knowledgeBases, icon: 'book-open', color: '#9fb8f0' },
    ] as const
  ).filter((tool) => tool.count > 0),
);
const filters = computed<Filter[]>(() => (tools.value.length ? ['all', 'channels', 'tools'] : []));

const draft = ref('');
const expanded = ref(false);
const plus = ref<HTMLButtonElement | null>(null);
const misshaped = computed(() => draft.value.trim() !== '' && !isChannelTokenShape(draft.value.trim()));

function open() {
  expanded.value = true;
  void nextTick(() => document.getElementById('ob-token')?.focus());
}
function close() {
  expanded.value = false;
  draft.value = '';
  void nextTick(() => plus.value?.focus());
}
function connect() {
  const typed = draft.value.trim();
  if (!isChannelTokenShape(typed)) return;
  token.value = typed;
  close();
}

const { t } = useI18n();
const satellites = computed(() => {
  const on = [
    ...(token.value ? [{ id: 'telegram', name: telegram.name, icon: null, color: '#f5a16b' }] : []),
    ...tools.value.map((tool) => ({
      id: tool.id,
      name: t(`details.${tool.id}`, { count: tool.count }, tool.count),
      icon: tool.icon,
      color: tool.color,
    })),
  ];
  return on.map((sat, i) => ({ ...sat, ...satelliteAt(i, on.length) }));
});
</script>

<template>
  <div>
    <h1 tabindex="-1" class="ob-h1--lede">{{ $t('onboarding.connect.title') }}</h1>
    <p class="ob-lede">{{ $t('onboarding.connect.lede') }}</p>
    <div class="ob-cols">
      <div>
        <div v-if="filters.length" role="group" class="ob-filters" :aria-label="$t('onboarding.connect.filter')">
          <button v-for="f in filters" :key="f" type="button" :aria-pressed="filter === f" @click="filter = f">
            {{ $t(`onboarding.connect.filter_${f}`) }}
          </button>
        </div>

        <section v-if="filter !== 'tools'" class="ob-group">
          <h2>{{ $t('onboarding.connect.channels') }}</h2>
          <div class="ob-row" :class="{ 'is-open': expanded }">
            <div class="ob-row__line">
              <span aria-hidden="true" class="ob-row__mark" style="border-color: #f5a16b"><AgentChannelMark :type="telegram.type" :size="18" /></span>
              <span class="ob-row__text">
                <strong>{{ telegram.name }}</strong>
                <span>{{ $t('onboarding.connect.telegram_what') }}</span>
              </span>
              <span v-if="token" class="ob-row__on"><i />{{ $t('onboarding.connect.at_launch') }}</span>
              <button
                v-else-if="!expanded"
                ref="plus"
                type="button"
                class="ob-row__add"
                :aria-label="$t('onboarding.connect.add', { name: telegram.name })"
                @click="open"
              >
                <Icon name="plus" :size="19" />
              </button>
            </div>
            <form v-if="expanded" class="ob-row__form" novalidate @submit.prevent="connect" @keydown.esc="close">
              <ol>
                <li v-for="step in copy.guide" :key="step">{{ $t(step, names) }}</li>
              </ol>
              <a :href="telegram.guideUrl" target="_blank" rel="noopener noreferrer">
                {{ $t(copy.guideLink, names) }}
                <span class="sr-only">{{ $t('channel.opens_new_tab') }}</span>
              </a>
              <input
                id="ob-token"
                v-model="draft"
                type="password"
                autocomplete="new-password"
                class="ob-field"
                :data-secret-field="telegram.field"
                :aria-label="$t(copy.fieldLabel)"
                :placeholder="copy.tokenSample"
                :aria-invalid="misshaped ? 'true' : undefined"
                :aria-describedby="misshaped ? 'ob-token-error' : undefined"
              />
              <p v-if="misshaped" id="ob-token-error" class="ob-error ob-error--field">{{ $t(copy.fieldMisshaped) }}</p>
              <div class="ob-row__buttons">
                <button type="submit" class="ob-primary ob-primary--small" :aria-disabled="!draft.trim() || misshaped">{{ $t('onboarding.connect.submit') }}</button>
                <button type="button" class="ob-ghost ob-ghost--small" @click="close">{{ $t('onboarding.connect.cancel') }}</button>
              </div>
            </form>
          </div>
          <div v-for="soon in ['Slack', 'Discord']" :key="soon" class="ob-row">
            <div class="ob-row__line">
              <span aria-hidden="true" class="ob-row__mark is-off">{{ soon.slice(0, 2) }}</span>
              <span class="ob-row__text">
                <strong>{{ soon }}</strong>
                <span>{{ $t(`onboarding.connect.${soon.toLowerCase()}_what`) }}</span>
              </span>
              <span class="ob-row__soon">{{ $t('onboarding.connect.soon') }}</span>
            </div>
          </div>
        </section>

        <section v-if="tools.length && filter !== 'channels'" class="ob-group">
          <h2>{{ $t('onboarding.connect.tools', { template: template.name }) }}</h2>
          <div v-for="tool in tools" :key="tool.id" class="ob-row">
            <div class="ob-row__line">
              <span aria-hidden="true" class="ob-row__mark" :style="{ borderColor: tool.color }"><Icon :name="tool.icon" :size="17" /></span>
              <span class="ob-row__text">
                <strong>{{ $t(`details.${tool.id}`, { count: tool.count }, tool.count) }}</strong>
                <span>{{ $t(`onboarding.connect.${tool.id}_what`) }}</span>
              </span>
              <span class="ob-row__on"><i />{{ $t('onboarding.connect.included') }}</span>
            </div>
          </div>
        </section>
      </div>

      <aside class="ob-aside ob-aside--dock">
        <div
          role="img"
          class="ob-dock"
          :aria-label="
            satellites.length
              ? $t('onboarding.connect.orbit_label', { names: satellites.map((s) => s.name).join(', ') })
              : $t('onboarding.connect.orbit_empty_label')
          "
        >
          <div class="ob-dock__ring" />
          <span class="ob-node ob-dock__hub">{{ ini }}</span>
          <span
            v-for="s in satellites"
            :key="s.id"
            class="ob-node ob-dock__sat"
            :style="{ left: `calc(50% + ${s.x}px)`, top: `calc(50% + ${s.y}px)`, borderColor: s.color }"
          >
            <Icon v-if="s.icon" :name="s.icon" :size="16" />
            <AgentChannelMark v-else :type="telegram.type" :size="17" />
          </span>
        </div>
        <section aria-live="polite">
          <h2>{{ satellites.length ? $t('onboarding.connect.connected', { count: satellites.length }) : $t('onboarding.connect.nothing') }}</h2>
          <p v-if="!satellites.length" class="ob-note">{{ $t('onboarding.connect.nothing_note') }}</p>
          <ul class="ob-sats">
            <li v-for="s in satellites" :key="s.id">
              <span>{{ s.name }}</span>
              <button
                v-if="s.id === 'telegram'"
                type="button"
                class="ob-ghost ob-ghost--small"
                :aria-label="$t('onboarding.connect.remove_name', { name: s.name })"
                @click="token = ''"
              >
                {{ $t('onboarding.connect.remove') }}
              </button>
            </li>
          </ul>
        </section>
      </aside>
    </div>
    <div class="ob-actions">
      <p v-if="errorKey" role="alert" class="ob-error">{{ $t(errorKey) }}</p>
      <button type="button" class="ob-ghost" @click="emit('back')">{{ $t('onboarding.back') }}</button>
      <button type="button" class="ob-primary" @click="emit('next')">{{ $t('onboarding.connect.launch') }}</button>
    </div>
  </div>
</template>
