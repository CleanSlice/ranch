<script setup lang="ts">
import type { IAgentData } from '#agent/stores/agent';

defineProps<{
  agent: IAgentData | null;
  origin: string;
}>();

// Effect settings from the landing tokens; the border beam pauses while the
// hero is off screen or the tab is hidden.
const fx = useFxTokens();
const fxRoot = ref<HTMLElement | null>(null);
useFxPause(fxRoot);
</script>

<template>
  <div ref="fxRoot" class="land-stage" data-dock-scene>
    <div class="land-stage__glow" aria-hidden="true" />
    <!-- Two pools of dot-matrix light the panel stands in: lavender on the
         cold side of the scene, copper on the sunrise side. Static. -->
    <span class="land-dots land-stage__dots land-stage__dots--cold" aria-hidden="true" />
    <span class="land-dots land-stage__dots land-stage__dots--warm" aria-hidden="true" />

    <!-- The demo is the chat and nothing else (RANCH-35): one dark panel in
         the page's own colours. A visitor meets the agent, not its template
         id, its CPU tiles or buttons they cannot press. The panel is the
         dock: it leaves this place for the corner as the page scrolls on
         (RANCH-47). -->
    <LandingAgentDock v-if="agent" :agent="agent" />

    <!-- No public agent for this origin: the same panel, saying so. -->
    <div v-else class="land-stage__panel">
      <BorderBeam :duration="fx.borderBeamSeconds" :border-width="1.25" :size="220" />
      <div class="land-stage__empty">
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
  /* Goes out as the panel leaves for the corner (set by the dock). */
  opacity: var(--dock-glow, 1);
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

/* The panel that says there is no agent: dark glass over the hero's scene.
   The panel with the chat is the dock's (`agent/Dock.vue`). */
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
