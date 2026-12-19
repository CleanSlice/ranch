<template>
  <!-- The API is being updated (RANCH-84). Over the page rather than in
       place of it: someone who was working finds their page as they left it
       when the API is back. The page behind is inert meanwhile (app.vue). -->
  <div
    v-if="shown"
    class="maint"
    role="dialog"
    aria-modal="true"
    aria-labelledby="maint-title"
  >
    <header class="maint__header">
      <span class="maint__brand">{{ BRAND }}</span>
      <span class="maint__badge">
        <span class="maint__badge-dot maint-dot" aria-hidden="true" />{{
          $t('maintenance.badge')
        }}
      </span>
    </header>

    <main class="maint__main">
      <div class="maint__orbit">
        <svg viewBox="0 0 100 100" aria-hidden="true" class="maint__rings">
          <circle cx="50" cy="50" r="18" stroke="rgba(255,255,255,.14)" />
          <circle cx="50" cy="50" r="31" stroke="rgba(255,255,255,.11)" />
          <circle cx="50" cy="50" r="45" stroke="rgba(255,255,255,.08)" />
        </svg>

        <div
          v-for="ring in RINGS"
          :key="ring.inset"
          :class="ring.spin"
          class="maint__ring"
          :style="{ inset: ring.inset }"
        >
          <button
            v-for="node in ring.nodes"
            :key="node.id"
            type="button"
            class="maint__node"
            :class="[ring.counter, { 'maint__node--lit': lit[node.id] }]"
            :aria-label="$t('maintenance.agent_label')"
            :aria-pressed="lit[node.id] ? 'true' : 'false'"
            :style="{
              left: node.left,
              top: node.top,
              width: `${node.size}px`,
              height: `${node.size}px`,
              margin: `-${node.size / 2}px 0 0 -${node.size / 2}px`,
              borderRadius: `${node.radius}px`,
            }"
            @click="toggle(node.id)"
          />
        </div>

        <span
          v-for="wave in waves"
          :key="wave"
          class="maint__wave maint-wave"
          aria-hidden="true"
        />

        <button
          type="button"
          class="maint__core"
          :aria-label="$t('maintenance.ping_label')"
          @click="ping"
        >
          <!-- The brand mark at the centre, as in the agent's own orbit. -->
          <LandingBrandLogo variant="mark" :size="52" :label="null" />
        </button>
      </div>

      <section class="maint__copy">
        <h1 id="maint-title" class="maint__title">{{ $t('maintenance.title') }}</h1>
        <p class="maint__lede">{{ $t('maintenance.lede') }}</p>

        <div role="status" aria-live="polite" class="maint__status">
          <span
            class="maint__spinner"
            :class="{ 'maint__spinner--busy': maintenance.checking }"
            aria-hidden="true"
          />
          <span class="maint__status-text">
            <span class="maint__status-title">{{
              maintenance.checking
                ? $t('maintenance.status_checking')
                : $t('maintenance.status_waiting')
            }}</span>
            <span class="maint__status-line">{{ statusLine }}</span>
          </span>
        </div>

        <div class="maint__actions">
          <NuxtLink :to="localePath('/')" class="maint__home">
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M19 12H5M11 6l-6 6 6 6" />
            </svg>
            {{ $t('maintenance.home') }}
          </NuxtLink>
          <button
            type="button"
            class="maint__check"
            :disabled="maintenance.checking"
            @click="maintenance.check(true)"
          >
            {{ $t('maintenance.check_now') }}
          </button>
        </div>

        <p class="maint__hint">
          {{
            litCount
              ? $t('maintenance.hint_lit', { lit: litCount, total: NODE_COUNT })
              : $t('maintenance.hint_idle')
          }}
        </p>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
/** The brand is a name, not copy: the same in every language. */
const BRAND = 'RANCH';

interface IOrbitNode {
  id: number;
  left: string;
  top: string;
  size: number;
  radius: number;
}

// Three rings at the design's insets, each turning its own way at its own
// pace; the nodes turn back against their ring so they stay upright.
const RINGS: { inset: string; spin: string; counter: string; nodes: IOrbitNode[] }[] = [
  {
    inset: '32%',
    spin: 'maint-r1',
    counter: 'maint-k1',
    nodes: [{ id: 1, left: '50%', top: '0', size: 38, radius: 12 }],
  },
  {
    inset: '19%',
    spin: 'maint-r2',
    counter: 'maint-k2',
    nodes: [
      { id: 2, left: '100%', top: '50%', size: 34, radius: 11 },
      { id: 3, left: '6%', top: '74%', size: 30, radius: 10 },
    ],
  },
  {
    inset: '5%',
    spin: 'maint-r3',
    counter: 'maint-k3',
    nodes: [
      { id: 4, left: '22%', top: '9%', size: 28, radius: 9 },
      { id: 5, left: '88%', top: '80%', size: 26, radius: 9 },
    ],
  },
];
const NODE_COUNT = 5;
const WAVE_MS = 1700;

const { t } = useI18n();
const localePath = useLocalePath();
const maintenance = useMaintenanceStore();
const shown = useMaintenanceShown();

// A one-second clock for the countdown, running only while the screen is up.
const now = ref(Date.now());
let clock: ReturnType<typeof setInterval> | null = null;
watch(
  shown,
  (isShown) => {
    if (clock) clearInterval(clock);
    clock = null;
    if (!isShown || !import.meta.client) return;
    now.value = Date.now();
    clock = setInterval(() => (now.value = Date.now()), 1000);
  },
  { immediate: true },
);

const secondsLeft = computed(() => {
  const at = maintenance.nextCheckAt;
  if (!at) return 0;
  return Math.max(0, Math.ceil((at - now.value) / 1000));
});

const statusLine = computed(() => {
  if (maintenance.checking) return t('maintenance.status_request');
  const next = t('maintenance.next_check', { seconds: secondsLeft.value });
  return maintenance.checks
    ? `${next} · ${t('maintenance.checks', { count: maintenance.checks })}`
    : next;
});

// While waiting: light the agents, send a pulse from the core.
const lit = reactive<Record<number, boolean>>({});
const litCount = computed(() => Object.values(lit).filter(Boolean).length);
function toggle(id: number) {
  lit[id] = !lit[id];
}

const waves = ref<number[]>([]);
let waveTimer: ReturnType<typeof setTimeout> | null = null;
function ping() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  waves.value = [...waves.value, Date.now()].slice(-3);
  if (waveTimer) clearTimeout(waveTimer);
  waveTimer = setTimeout(() => (waves.value = []), WAVE_MS);
}

// The page behind keeps scrolling otherwise, and its scrollbar stands next
// to the screen's own: one scrollbar while the screen is up, the screen's.
function lockPageScroll(locked: boolean) {
  if (!import.meta.client) return;
  document.documentElement.style.overflow = locked ? 'hidden' : '';
}
watch(shown, lockPageScroll, { immediate: true });

onBeforeUnmount(() => {
  if (clock) clearInterval(clock);
  if (waveTimer) clearTimeout(waveTimer);
  lockPageScroll(false);
});
</script>

<style scoped>
.maint {
  position: fixed;
  inset: 0;
  z-index: 200;
  overflow-x: hidden;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  background: radial-gradient(
    ellipse 70% 60% at 50% 42%,
    #2a1c31 0%,
    #140e18 55%,
    #0b080e 100%
  );
  color: #f6f1f5;
  font-family: 'Geist', system-ui, sans-serif;
}

.maint__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 22px 28px;
}
.maint__brand {
  font-family: 'Unbounded', sans-serif;
  font-weight: 600;
  font-size: 15px;
  letter-spacing: 0.12em;
}
.maint__badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(233, 160, 107, 0.35);
  background: rgba(233, 160, 107, 0.08);
  font-family: 'Geist Mono', monospace;
  font-size: 12px;
  letter-spacing: 0.06em;
  color: #f3bd92;
}
.maint__badge-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #e9a06b;
}

.maint__main {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 56px;
  padding: 8px 28px 48px;
}

.maint__orbit {
  position: relative;
  width: min(520px, 100%);
  aspect-ratio: 1 / 1;
  flex: none;
}
.maint__rings {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.maint__rings circle {
  fill: none;
  stroke-width: 0.25;
  stroke-dasharray: 1 1.4;
}
/* A ring is a square box as large as its orbit, and the outer ones lie over
   the inner ones: the box lets clicks through, only its agents take them.
   Otherwise the outer ring swallows every click on an inner agent. */
.maint__ring {
  position: absolute;
  pointer-events: none;
}
.maint__node {
  position: absolute;
  pointer-events: auto;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: linear-gradient(135deg, #4a3356, #1a1421);
  box-shadow: none;
  cursor: pointer;
  transition:
    background 0.4s,
    border-color 0.4s,
    box-shadow 0.4s;
}
.maint__node:hover {
  border-color: #e9a06b;
}
.maint__node--lit {
  background: linear-gradient(135deg, #e9a06b, #a4593a);
  box-shadow: 0 0 22px rgba(233, 160, 107, 0.55);
}
.maint__wave {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 30%;
  aspect-ratio: 1 / 1;
  border-radius: 50%;
  border: 1.5px solid rgba(233, 160, 107, 0.6);
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.maint__core {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 104px;
  height: 104px;
  border-radius: 50%;
  border: 1px solid rgba(233, 160, 107, 0.6);
  background: radial-gradient(circle at 40% 35%, #3a2840, #1d1522);
  color: #e9a06b;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  box-shadow: 0 0 60px rgba(233, 160, 107, 0.18);
}

.maint__copy {
  flex: 1 1 380px;
  max-width: 460px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.maint__title {
  margin: 0;
  font-family: 'Unbounded', 'Geist', sans-serif;
  font-weight: 600;
  font-size: 40px;
  line-height: 1.12;
  letter-spacing: -0.02em;
}
.maint__lede {
  margin: 0;
  font-size: 17px;
  line-height: 1.6;
  color: #c9bdcc;
}
.maint__status {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(23, 17, 28, 0.8);
}
.maint__spinner {
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 50%;
  border: 2px solid rgba(233, 160, 107, 0.25);
  border-top-color: #e9a06b;
}
.maint__spinner--busy {
  animation: maint-spin 0.9s linear infinite;
}
.maint__status-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.maint__status-title {
  font-size: 15px;
  font-weight: 500;
}
.maint__status-line {
  font-family: 'Geist Mono', monospace;
  font-size: 12.5px;
  color: #ab9faf;
}
.maint__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.maint__home {
  height: 50px;
  padding: 0 24px;
  border-radius: 999px;
  background: #e9a06b;
  color: #1a1220;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 15.5px;
  font-weight: 600;
  text-decoration: none;
}
.maint__home:hover {
  background: #f3bd92;
}
.maint__check {
  height: 50px;
  padding: 0 22px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: transparent;
  color: #f6f1f5;
  font: 500 15px 'Geist', sans-serif;
  cursor: pointer;
}
.maint__check:disabled {
  cursor: progress;
  opacity: 0.7;
}
.maint__hint {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: #8f8494;
  text-wrap: pretty;
}

.maint button:focus-visible,
.maint a:focus-visible {
  outline: 2px solid #e9a06b;
  outline-offset: 3px;
}

/* Motion is decorative: rings turn, nodes stay upright, the badge blinks. */
.maint-r1 {
  animation: maint-spin 38s linear infinite;
}
.maint-r2 {
  animation: maint-spin-r 56s linear infinite;
}
.maint-r3 {
  animation: maint-spin 80s linear infinite;
}
.maint-k1 {
  animation: maint-spin-r 38s linear infinite;
}
.maint-k2 {
  animation: maint-spin 56s linear infinite;
}
.maint-k3 {
  animation: maint-spin-r 80s linear infinite;
}
.maint-wave {
  animation: maint-pulse 1.6s ease-out forwards;
}
.maint-dot {
  animation: maint-blink 1.2s steps(2) infinite;
}

@keyframes maint-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes maint-spin-r {
  to {
    transform: rotate(-360deg);
  }
}
@keyframes maint-pulse {
  0% {
    transform: translate(-50%, -50%) scale(0.6);
    opacity: 0.7;
  }
  100% {
    transform: translate(-50%, -50%) scale(2.6);
    opacity: 0;
  }
}
@keyframes maint-blink {
  50% {
    opacity: 0.25;
  }
}

@media (prefers-reduced-motion: reduce) {
  .maint-r1,
  .maint-r2,
  .maint-r3,
  .maint-k1,
  .maint-k2,
  .maint-k3,
  .maint-wave,
  .maint-dot,
  .maint__spinner--busy {
    animation: none;
  }
}
</style>
