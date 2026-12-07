<template>
  <div ref="fxRoot" class="land-stage">
    <div class="land-stage__glow" aria-hidden="true" />
    <!-- Two pools of dot-matrix light the panel stands in: lavender on the
         cold side of the scene, copper on the sunrise side. Static. -->
    <span class="land-dots land-stage__dots land-stage__dots--cold" aria-hidden="true" />
    <span class="land-dots land-stage__dots land-stage__dots--warm" aria-hidden="true" />

    <!-- The demo is the chat and nothing else (RANCH-35): one dark panel in
         the page's own colours. A visitor meets the agent, not its template
         id, its CPU tiles or buttons they cannot press. -->
    <div class="land-stage__panel">
      <!-- The hero's one looping effect: a slow copper light around the panel
           edge, so the eye is led to the demo (effects contract #1). -->
      <BorderBeam :duration="fx.borderBeamSeconds" :border-width="1.25" :size="220" />

      <template v-if="agent">
        <header class="land-stage__bar">
          <span class="land-stage__avatar" aria-hidden="true">{{ initial }}</span>
          <div class="land-stage__who">
            <b class="land-stage__name">{{ agent.name }}</b>
            <span class="land-stage__online" :class="`is-${status}`">
              {{ statusLabel }} · {{ $t('stage.agent_line') }}
            </span>
          </div>
        </header>

        <!-- The real Bridle chat, in the dark theme the page is in. Its
             colours come from the theme tokens; the few it should not take
             are set on this box (see the styles). -->
        <div class="land-stage__chat">
          <BridleChatProvider :agent-id="agent.id" :title="agent.name" :show-header="false">
            <!-- No empty field: the agent's side opens with a greeting and
                 three questions a visitor can send with one press. -->
            <template #empty="{ send }">
              <div class="land-stage__greet" data-stage-greeting>
                <BridleChatBubble>{{ $t('stage.greeting', { name: agent.name }) }}</BridleChatBubble>
                <div class="land-stage__chips">
                  <button
                    v-for="key in starters"
                    :key="key"
                    type="button"
                    class="land-stage__chip"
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
      </template>

      <div v-else class="land-stage__empty">
        <LandingBrandLogo variant="symbol" :size="40" mono :label="null" class="land-stage__empty-icon" />
        <p class="land-stage__empty-title">{{ $t('hero.no_agent_title') }}</p>
        <p class="land-stage__empty-text">{{ $t('hero.no_agent_lede', { origin }) }}</p>
      </div>
    </div>

    <!-- Where the agent runs, as a caption under the window: what the side
         column used to say in tiles. -->
    <p v-if="agent" class="land-stage__under" data-stage-under>
      <i>{{ $t('stage.where') }}</i>
      <span>{{ $t('stage.where_pod') }}</span>
      <span>{{ agent.resources.cpu }} · {{ agent.resources.memory }}</span>
      <a class="land-stage__link" href="#how">{{ $t('stage.how_link') }} →</a>
    </p>
  </div>
</template>

<script setup lang="ts">
import type { IAgentData } from '#agent/stores/agent';

const props = defineProps<{
  agent: IAgentData | null;
  origin: string;
}>();

const { t, te } = useI18n();

// Effect settings from the landing tokens; the border beam pauses while the
// hero is off screen or the tab is hidden.
const fx = useFxTokens();
const fxRoot = ref<HTMLElement | null>(null);
useFxPause(fxRoot);

const initial = computed(() => (props.agent?.name ?? 'R').trim().charAt(0).toUpperCase());

// Status vocabulary is the console's (`status.*` keys live in the agent slice).
const status = computed(() => props.agent?.status ?? 'running');
const statusLabel = computed(() => {
  const key = `status.${status.value}`;
  return te(key) ? t(key) : status.value;
});

// Questions any agent of a Ranch can answer. They are the page's own copy
// until an agent can carry its own.
const starters = ['stage.starter_can', 'stage.starter_run', 'stage.starter_where'];
</script>

<style scoped>
.land-stage {
  position: relative;
}
.land-stage__glow {
  position: absolute;
  left: 10%;
  right: 10%;
  top: -12%;
  height: 50%;
  border-radius: 999px;
  background: radial-gradient(50% 50% at 50% 50%, rgba(245, 161, 107, 0.32) 0%, rgba(245, 161, 107, 0) 70%);
  filter: blur(34px);
  pointer-events: none;
}
.land-stage__dots {
  width: 44%;
  height: 78%;
}
.land-stage__dots--cold {
  left: -11%;
  bottom: -20%;
  --dots-color: rgba(201, 161, 228, 0.95);
  --dots-opacity: 0.5;
}
.land-stage__dots--warm {
  right: -11%;
  top: -22%;
  --dots-color: rgba(245, 161, 107, 0.95);
  --dots-opacity: 0.6;
}
/* Stacked layout: the halos stay tucked against the panel, clear of the
   buttons above it and the step labels below. */
@media (max-width: 899px) {
  .land-stage__dots {
    width: 70%;
    height: 40%;
  }
  .land-stage__dots--warm {
    top: -6%;
  }
  .land-stage__dots--cold {
    bottom: -6%;
  }
}

/* The panel: dark glass over the hero's scene. */
.land-stage__panel {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-radius: 22px;
  background: rgba(19, 14, 25, 0.74);
  border: 1px solid var(--land-border-2);
  color: var(--land-text);
  text-align: left;
  box-shadow:
    var(--land-rim),
    0 30px 80px -30px rgba(0, 0, 0, 0.8);
  -webkit-backdrop-filter: blur(18px);
  backdrop-filter: blur(18px);
  overflow: hidden;
}

/* Bar: who the visitor is talking to. */
.land-stage__bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--land-border);
  flex: none;
}
.land-stage__avatar {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: linear-gradient(135deg, #3a2a44, #6b4a5e);
  border: 1px solid rgba(245, 161, 107, 0.35);
  color: #fff;
  font-weight: 600;
  flex: none;
}
.land-stage__who {
  flex: 1;
  min-width: 0;
}
.land-stage__name {
  display: block;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.land-stage__online {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  color: var(--land-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.land-stage__online::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #9a92a3;
  box-shadow: 0 0 0 3px rgba(154, 146, 163, 0.15);
  flex: none;
}
.land-stage__online.is-running::before {
  background: #5fd39a;
  box-shadow: 0 0 0 3px rgba(95, 211, 154, 0.15);
}
.land-stage__online.is-deploying::before,
.land-stage__online.is-pending::before {
  background: var(--land-orange);
  box-shadow: 0 0 0 3px rgba(245, 161, 107, 0.2);
}
.land-stage__online.is-failed::before {
  background: #e5645b;
  box-shadow: 0 0 0 3px rgba(229, 100, 91, 0.15);
}

/* The chat. A height of its own: a long conversation scrolls inside the
   panel and never makes the hero as tall as its history. */
.land-stage__chat {
  height: 440px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  color: var(--foreground);
}
.land-stage__chat > * {
  flex: 1;
  min-height: 0;
}
/* What the chat takes from the theme, and what it takes from the page
   instead. The feed is clear, so the panel's glass is what shows behind the
   messages; the visitor's bubble is light on the dark panel and the agent's
   is a quiet outline; the message box is a dark well with the page's rim. */
.land-stage__chat :deep([data-chat-state]) {
  background: transparent;
}
.land-stage__chat :deep([data-chat-state='empty']) > div {
  width: 100%;
  justify-content: flex-start;
}
.land-stage__chat :deep([data-role='user'] .bg-primary) {
  background: #f3eef6;
  color: #1a1421;
  box-shadow: none;
}
.land-stage__chat :deep(.chat-md.bg-muted) {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--land-border);
  box-shadow: none;
}
.land-stage__chat :deep(.group.rounded-2xl.bg-card) {
  background: rgba(0, 0, 0, 0.25);
  border-color: var(--land-border-2);
  box-shadow: none;
}
.land-stage__chat :deep(.group.rounded-2xl.bg-card:focus-within) {
  border-color: rgba(245, 161, 107, 0.6);
  box-shadow: 0 0 0 3px rgba(245, 161, 107, 0.12);
}

/* The greeting and the questions under it. */
.land-stage__greet {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 16px;
}
.land-stage__greet > :first-child {
  max-width: 84%;
}
.land-stage__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.land-stage__chip {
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
.land-stage__chip:hover {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(245, 161, 107, 0.45);
}
.land-stage__chip:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}

/* No public agent for this origin: the same panel, saying so. */
.land-stage__empty {
  min-height: 320px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 2rem;
  gap: 0.4rem;
}
.land-stage__empty-icon {
  color: var(--land-text-3);
  margin-bottom: 0.5rem;
}
.land-stage__empty-title {
  margin: 0;
  font-weight: 600;
  font-size: 0.95rem;
}
.land-stage__empty-text {
  margin: 0;
  max-width: 24rem;
  font-size: 0.8rem;
  line-height: 1.5;
  color: var(--land-text-2);
}

/* The caption under the window. */
.land-stage__under {
  position: relative;
  margin: 14px 0 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  justify-content: center;
  align-items: baseline;
  font-size: 12.5px;
  color: var(--land-text-3);
}
.land-stage__under i {
  font-style: normal;
  color: var(--land-text-2);
}
.land-stage__under span {
  font-family: var(--land-mono);
}
.land-stage__link {
  color: var(--land-text-2);
  text-decoration: none;
  font-size: 13px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.2);
  transition: color 0.3s var(--land-ease);
}
.land-stage__link:hover {
  color: var(--land-text);
}
.land-stage__link:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 3px;
  border-radius: 2px;
}
</style>
