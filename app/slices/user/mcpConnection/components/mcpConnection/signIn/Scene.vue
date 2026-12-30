<script setup lang="ts">
/**
 * The picture above the consent card (RANCH-123): the client on the left,
 * this Ranch on the right, and the line between them. A dot travels the
 * line while the question is open; the line closes with a tick when the
 * person agreed and stays broken with a cross when nothing was given.
 * Decoration only: every state is also said in the heading below.
 */
defineProps<{
  /** Two letters for the client's tile. */
  initials: string;
  /** Under the client's tile: its host, or that it is this computer. */
  clientLabel: string;
  /** Under the Ranch tile: this console's host. */
  ranchLabel: string;
  state: 'open' | 'joined' | 'broken';
  /** The client itself is what is wrong: its tile is outlined in red. */
  alarm?: boolean;
}>();
</script>

<template>
  <div class="scene" :data-state="state" aria-hidden="true">
    <span class="scene__side">
      <span class="scene__tile scene__tile--client" :class="{ 'scene__tile--alarm': alarm }">
        {{ initials }}
      </span>
      <span class="scene__label">{{ clientLabel }}</span>
    </span>
    <span class="scene__wire">
      <span class="scene__line" />
      <span v-if="state === 'open'" class="scene__dot" />
      <span v-else class="scene__badge" :class="{ 'scene__badge--alarm': alarm }">
        <svg
          v-if="state === 'joined'"
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path class="scene__tick" d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
        <svg
          v-else
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </span>
    </span>
    <span class="scene__side">
      <span class="scene__tile scene__tile--ranch">
        <LandingBrandLogo variant="mark" :size="26" :label="null" />
      </span>
      <span class="scene__label">{{ ranchLabel }}</span>
    </span>
  </div>
</template>

<style scoped>
.scene {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  margin-bottom: 22px;
}
.scene__side {
  width: 118px;
  text-align: center;
}
.scene__tile {
  display: inline-grid;
  place-items: center;
  width: 56px;
  height: 56px;
  box-sizing: border-box;
  border-radius: 18px;
  font-size: 18px;
  font-weight: 600;
  transition: border-color 0.3s ease;
}
.scene__tile--client {
  background: #2a2131;
  border: 1.5px solid rgba(255, 255, 255, 0.22);
}
.scene__tile--alarm {
  border-color: #e8685c;
}
.scene__tile--ranch {
  background: #0f0b13;
  border: 1.5px solid rgba(245, 161, 107, 0.6);
}
.scene__label {
  display: block;
  margin-top: 8px;
  font-size: 13px;
  color: #ab9faf;
  overflow-wrap: anywhere;
}
.scene__wire {
  position: relative;
  flex: none;
  width: 104px;
  height: 56px;
}
.scene__line {
  position: absolute;
  left: 0;
  right: 0;
  top: 27px;
  height: 0;
  border-top: 2px dashed rgba(201, 161, 228, 0.55);
  transition: border-color 0.35s ease;
}
.scene[data-state='joined'] .scene__line {
  border-top: 2px solid #4cc38a;
  transform-origin: left center;
  animation: scene-join 0.45s cubic-bezier(0.2, 0.7, 0.2, 1) both;
}
.scene[data-state='broken'] .scene__line {
  border-top-color: #5d5264;
}
.scene__dot {
  position: absolute;
  top: 24.5px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #f5a16b;
  animation: scene-hop 1.8s cubic-bezier(0.45, 0, 0.55, 1) infinite alternate;
}
.scene__badge {
  position: absolute;
  left: 50%;
  top: 28px;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: #8d8194;
  color: #120c18;
  box-shadow: 0 0 0 6px #17111c;
  transform: translate(-50%, -50%);
  animation: scene-pop 0.4s cubic-bezier(0.2, 1.3, 0.4, 1) 0.15s both;
}
.scene[data-state='joined'] .scene__badge {
  background: #4cc38a;
}
.scene__badge--alarm {
  background: #e8685c;
}
.scene__tick {
  stroke-dasharray: 22;
  stroke-dashoffset: 22;
  animation: scene-draw 0.35s ease-out 0.4s forwards;
}
@keyframes scene-hop {
  from {
    left: 0;
  }
  to {
    left: calc(100% - 7px);
  }
}
@keyframes scene-join {
  from {
    transform: scaleX(0);
  }
}
@keyframes scene-pop {
  from {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.5);
  }
}
@keyframes scene-draw {
  to {
    stroke-dashoffset: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .scene *,
  .scene__line {
    animation: none !important;
    transition: none !important;
  }
  .scene__tick {
    stroke-dashoffset: 0;
  }
  .scene__dot {
    left: calc(50% - 3.5px);
  }
}
</style>
