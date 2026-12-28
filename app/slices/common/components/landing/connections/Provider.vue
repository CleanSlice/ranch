<script setup lang="ts">
import { MODEL_PROVIDERS } from '#common/utils/modelProviders';

interface IPart {
  /** Key of the name under `connections`. */
  key: string;
  icon: string;
  /** Names of products and protocols: the same in every language. */
  detail?: string;
}

const ways: IPart[] = [
  { key: 'way_chat', icon: 'message-square' },
  { key: 'way_widget', icon: 'globe' },
  { key: 'way_link', icon: 'link' },
  { key: 'way_telegram', icon: 'send' },
  { key: 'way_systems', icon: 'waypoints', detail: 'A2A, HTTP API' },
];
const agents = ['agent_support', 'agent_documents', 'agent_research'];
const works: IPart[] = [
  { key: 'with_model', icon: 'brain-circuit', detail: MODEL_PROVIDERS.join(', ') },
  { key: 'with_knowledge', icon: 'book-open' },
  { key: 'with_skills', icon: 'graduation-cap' },
  { key: 'with_tools', icon: 'wrench', detail: 'MCP' },
];
const gains: IPart[] = [
  { key: 'gain_logs', icon: 'scroll-text' },
  { key: 'gain_usage', icon: 'chart-column' },
  { key: 'gain_limits', icon: 'gauge' },
];

/** Where a line goes: how many rows or columns from the middle its card stands,
 *  when its light sets out, and how many cards lie between it and the hub on a
 *  phone. */
function line(i: number, count: number, start: number, before?: number) {
  const from = i - (count - 1) / 2;
  return {
    class: { 'is-after': from > 0 },
    style: { '--n': Math.abs(from), '--before': before, '--start': `${start}s` },
  };
}

const rootEl = ref<HTMLElement | null>(null);
useFxPause(rootEl);
const paused = ref(false);
</script>

<template>
  <!-- What an agent is connected to (RANCH-117). The lines are borders of boxes
       sized from the card they start at, so they meet their cards at any width,
       in any language and before a script runs. Paused as it comes from the
       server; useFxPause brings the lights once the section is on screen. -->
  <section ref="rootEl" class="land-conn" data-fx-paused>
    <div class="land-wrap">
      <header class="land-conn__head">
        <p class="land-eyebrow" data-reveal>
          <span class="land-num">03</span>{{ $t('connections.eyebrow') }}
        </p>
        <h2 class="land-h2 land-reveal--blur" data-reveal style="--reveal-delay: 80ms">{{ $t('connections.title') }}</h2>
        <button
          type="button"
          class="land-conn__pause"
          data-conn-pause
          :aria-label="$t(paused ? 'connections.resume' : 'connections.pause')"
          @click="paused = !paused"
        >
          <Icon :name="paused ? 'play' : 'pause'" :size="16" aria-hidden="true" />
        </button>
      </header>

      <div class="land-conn__scheme" :data-fx-paused="paused || undefined">
        <div class="land-conn__group land-conn__group--ways">
          <h3 class="land-conn__title" data-reveal>{{ $t('connections.ways') }}</h3>
          <ul class="land-conn__cards" data-reveal>
            <li v-for="(part, i) in ways" :key="part.key" class="land-conn__card">
              <span class="land-conn__trace land-fx" v-bind="line(i, ways.length, i * 1.4, ways.length - 1 - i)" aria-hidden="true"><i /></span>
              <span class="land-conn__icon"><Icon :name="part.icon" :size="18" aria-hidden="true" /></span>
              <span class="land-conn__name">
                {{ $t(`connections.${part.key}`) }}
                <span v-if="part.detail" class="land-conn__detail">{{ part.detail }}</span>
              </span>
            </li>
          </ul>
        </div>

        <div class="land-conn__hub" data-reveal style="--reveal-delay: 120ms">
          <h3 class="land-conn__mark"><LandingBrandLogo variant="full" :size="44" /></h3>
          <ul class="land-conn__agents">
            <li v-for="key in agents" :key="key">{{ $t(`connections.${key}`) }}</li>
          </ul>
          <p class="land-conn__note">{{ $t('connections.hub_note') }}</p>
        </div>

        <div class="land-conn__group land-conn__group--works">
          <h3 class="land-conn__title" data-reveal style="--reveal-delay: 200ms">{{ $t('connections.works') }}</h3>
          <ul class="land-conn__cards" data-reveal style="--reveal-delay: 200ms">
            <li v-for="(part, i) in works" :key="part.key" class="land-conn__card">
              <span class="land-conn__trace land-fx" v-bind="line(i, works.length, i * 1.7 + 0.9, i)" aria-hidden="true"><i /></span>
              <span class="land-conn__icon"><Icon :name="part.icon" :size="18" aria-hidden="true" /></span>
              <span class="land-conn__name">
                {{ $t(`connections.${part.key}`) }}
                <span v-if="part.detail" class="land-conn__detail">{{ part.detail }}</span>
              </span>
            </li>
          </ul>
        </div>

        <div class="land-conn__group land-conn__group--gains" data-reveal style="--reveal-delay: 120ms">
          <h3 class="land-conn__title">{{ $t('connections.gains') }}</h3>
          <ul class="land-conn__gains">
            <li v-for="(part, i) in gains" :key="part.key" class="land-conn__gain">
              <span class="land-conn__trace land-fx" v-bind="line(i, gains.length, i * 2.1 + 1.6)" aria-hidden="true"><i /></span>
              <span class="land-conn__round"><Icon :name="part.icon" :size="20" aria-hidden="true" /></span>
              {{ $t(`connections.${part.key}`) }}
            </li>
          </ul>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.land-conn {
  --conn-line: #6b4a40;
  --conn-face: linear-gradient(180deg, #2b2032, #1c1523);
  --conn-raise:
    inset 0 1px 0 rgba(255, 255, 255, 0.13),
    inset 0 0 0 1px rgba(255, 255, 255, 0.05),
    0 4px 0 #120c17,
    0 22px 30px -16px rgba(0, 0, 0, 0.8);
  padding: clamp(5rem, 10vw, 8rem) 0;
  /* Laid out when the reader comes near, so the first screen does not wait for
     it. The height stands in until then and is a little under the real one: a
     link to the next section then stops above its heading, never past it. */
  content-visibility: auto;
  contain-intrinsic-size: auto 1330px;
}
.land-conn__head {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1.1rem;
  margin-bottom: clamp(3rem, 6vw, 4.5rem);
}
.land-conn__head .land-h2 {
  max-width: 52rem;
}

/* ── The scheme ──────────────────────────────────────────────────────
   One column and a rail on its left below 64em, three columns from there. */
.land-conn__scheme {
  --gap: 0.75rem;
  --rail: 1.25rem;
  --indent: 2.75rem;
  /* The space between two groups. */
  --apart: 2.25rem;
  isolation: isolate;
  display: grid;
  gap: var(--apart);
  max-width: 34rem;
  margin-inline: auto;
}
.land-conn__group {
  padding-left: var(--indent);
}
.land-conn__title {
  margin: 0 0 1rem;
  font-weight: 600;
  line-height: 1.35;
}
.land-conn__cards,
.land-conn__agents,
.land-conn__gains {
  list-style: none;
  margin: 0;
  padding: 0;
}
.land-conn__cards {
  display: grid;
  grid-auto-rows: 1fr;
  gap: var(--gap);
}
/* No stacking context here, nor in a trace: every line, at z-index -2, goes
   behind every light, at -1, and both go behind the cards. */
.land-conn__card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.85rem;
  min-height: 4rem;
  padding: 0.7rem 1rem;
  border-radius: 1rem;
  background: var(--conn-face);
  box-shadow: var(--conn-raise);
}
.land-conn__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 2.35rem;
  height: 2.35rem;
  border-radius: 0.7rem;
  background: rgba(245, 161, 107, 0.1);
  box-shadow: inset 0 0 0 1px rgba(245, 161, 107, 0.2);
  color: var(--land-orange);
}
.land-conn__name {
  min-width: 0;
  font-size: 0.95rem;
  font-weight: 600;
  line-height: 1.35;
}
.land-conn__detail {
  display: block;
  font-family: var(--land-mono);
  font-size: 0.78rem;
  font-weight: 400;
  color: var(--land-text-2);
}

/* Above the lines, which run on behind it. */
.land-conn__hub {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1.35rem;
  padding: 2rem 1.25rem 1.6rem;
  border-radius: 1.6rem;
  background:
    var(--land-grain),
    radial-gradient(90% 70% at 50% 0%, rgba(245, 161, 107, 0.2), rgba(245, 161, 107, 0) 70%),
    #241a2a;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.2),
    inset 0 0 0 1px rgba(245, 161, 107, 0.16),
    0 6px 0 #120c17,
    0 30px 60px -24px rgba(245, 161, 107, 0.4);
  text-align: center;
}
.land-conn__mark {
  margin: 0;
  line-height: 0;
}
.land-conn__agents {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}
.land-conn__agents li {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.4rem 0.7rem;
  border-radius: 999px;
  background: #17111d;
  box-shadow: inset 0 0 0 1px var(--land-border);
  font-size: 0.82rem;
  font-weight: 500;
}
.land-conn__agents li::before {
  content: '';
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 999px;
  background: var(--land-ok);
}
.land-conn__note {
  margin: 0;
  max-width: 17rem;
  font-size: 0.85rem;
  line-height: 1.5;
  color: var(--land-text-2);
  text-wrap: balance;
}

.land-conn__gains {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--gap);
}
.land-conn__gain {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.7rem;
  font-size: 0.85rem;
  line-height: 1.35;
  text-align: center;
}
.land-conn__round {
  display: grid;
  place-items: center;
  width: 3.25rem;
  height: 3.25rem;
  border-radius: 999px;
  background: var(--conn-face);
  box-shadow: var(--conn-raise);
  color: var(--land-orange);
}

/* ── Lines ───────────────────────────────────────────────────────────
   A trace has up to two corners: across, down, across. ::before is its first
   half, ::after the second, and --x and --y say where they meet. With both at
   0 only the second is left: down, then across. --up: 1 turns a trace upside
   down and rtl from right to left. No transform does it: Chrome puts a flipped
   line between pixels, pale and two pixels wide. */
.land-conn__trace {
  --x: 0px;
  --y: 0px;
  --up: 0;
  --down: calc(1 - var(--up));
  --r: 0.9rem;
  position: absolute;
  pointer-events: none;
  /* Safari 27 would take a light for its scroll anchor and scroll after it. */
  overflow-anchor: none;
}
.land-conn__trace::before,
.land-conn__trace::after {
  content: '';
}
.land-conn__trace::before,
.land-conn__trace::after,
.land-conn__trace i {
  position: absolute;
  z-index: -2;
  min-height: 1px;
  border: 0 solid var(--conn-line);
}
.land-conn__trace::before {
  inset-block: calc(var(--up) * (100% - var(--y))) calc(var(--down) * (100% - var(--y)));
  inset-inline: 0 calc(100% - var(--x) - 1px);
}
.land-conn__trace::after {
  inset-block: calc(var(--down) * var(--y)) calc(var(--up) * var(--y));
  inset-inline: var(--x) 0;
}
.land-conn__trace::before {
  display: none;
  border-block-width: calc(var(--down) * 1px) calc(var(--up) * 1px);
  border-inline-end-width: 1px;
  border-start-end-radius: calc(var(--down) * var(--r));
  border-end-end-radius: calc(var(--up) * var(--r));
}
.land-conn__trace::after {
  border-block-width: calc(var(--up) * 1px) calc(var(--down) * 1px);
  border-inline-start-width: 1px;
  border-end-start-radius: calc(var(--down) * var(--r));
  border-start-start-radius: calc(var(--up) * var(--r));
}
/* On a phone every line of a group is drawn from the hub's edge along the
   rail; they lie on one another. The rail goes on behind the hub for as long
   as a heading can be high. */
.land-conn__card .land-conn__trace {
  left: calc(var(--rail) - var(--indent));
  width: calc(var(--indent) - var(--rail));
  bottom: 50%;
  height: calc(50% + var(--before) * (100% + var(--gap)) + 7rem);
}
.land-conn__group--ways .land-conn__trace {
  top: 50%;
  height: calc(50% + var(--before) * (100% + var(--gap)) + var(--apart) + 1rem);
  --up: 1;
}
.land-conn__gain .land-conn__trace {
  right: 50%;
  bottom: calc(100% - 1.625rem);
  width: calc(100% + var(--gap));
  --r: 0px;
}
.land-conn__gain:first-child .land-conn__trace {
  --r: 0.9rem;
  left: calc(var(--rail) - var(--indent));
  width: auto;
  height: 10rem;
}

/* 1024 px, in em: with larger text in the browser three columns need more. */
@media (min-width: 64em) {
  .land-conn {
    contain-intrinsic-size: auto 790px;
  }
  .land-conn__scheme {
    --gutter: clamp(5rem, 9vw, 8.5rem);
    /* The space between two lines where they reach the hub. */
    --step: 0.8rem;
    grid-template-columns: minmax(0, 1fr) 19rem minmax(0, 1fr);
    column-gap: var(--gutter);
    row-gap: 0;
    --apart: 2.5rem;
    max-width: none;
  }
  /* Headings share one row and cards the next, so both lists and the hub have
     one middle, whatever a heading's height. */
  .land-conn__group--ways,
  .land-conn__group--works {
    display: contents;
  }
  .land-conn__group > .land-conn__title {
    grid-row: 1;
    align-self: end;
  }
  .land-conn__group > .land-conn__cards {
    grid-row: 2;
  }
  .land-conn__group--ways > * {
    grid-column: 1;
  }
  .land-conn__group--works > * {
    grid-column: 3;
  }
  .land-conn__hub {
    grid-area: 2 / 2;
    align-self: center;
  }
  .land-conn__group--gains {
    grid-area: 3 / 2;
    padding: var(--apart) 0 0;
  }
  /* From behind the middle of the hub down to the owner's heading. */
  .land-conn__scheme::before {
    content: '';
    grid-area: 2 / 2;
    align-self: end;
    justify-self: center;
    height: 50%;
    margin-bottom: calc(-1 * var(--apart));
    border-left: 1px solid var(--conn-line);
  }

  /* Outer lines bend nearer the hub, so none crosses another. */
  .land-conn__cards .land-conn__trace {
    --x: calc(var(--gutter) * (0.3 + 0.16 * var(--n)));
    --y: 50%;
    left: 100%;
    top: 50%;
    width: var(--gutter);
    height: calc(var(--n) * (100% + var(--gap) - var(--step)));
    /* None where the line is straight. */
    --r: min(0.9rem, var(--n) * 2rem);
    --up: 0;
  }
  .land-conn__cards .land-conn__trace::before {
    display: block;
  }
  .land-conn__cards .land-conn__trace.is-after {
    top: auto;
    bottom: 50%;
    --up: 1;
  }
  .land-conn__group--works .land-conn__trace {
    left: auto;
    right: 100%;
    direction: rtl;
    --side: -1;
  }

  /* The owner's heading is a stop on the way down from the hub. */
  .land-conn__group--gains .land-conn__title {
    position: relative;
    width: fit-content;
    margin: 0 auto 1.75rem;
    padding: 0 1rem;
    border-radius: 999px;
    border: 1px solid var(--conn-line);
    background: #17111d;
    font-size: 0.9rem;
    line-height: 2.25rem;
    white-space: nowrap;
  }
  .land-conn__gains {
    margin-inline: -1rem;
  }
  .land-conn__gain .land-conn__trace,
  .land-conn__gain:first-child .land-conn__trace {
    left: 50%;
    bottom: 100%;
    --r: min(0.9rem, var(--n) * 2rem);
    width: calc(var(--n) * (100% + var(--gap)));
    height: 2.875rem;
    --up: 1;
  }
  .land-conn__gain .land-conn__trace.is-after {
    left: auto;
    right: 50%;
    direction: rtl;
    --side: -1;
  }
}

/* ── Lights ──────────────────────────────────────────────────────────
   One per line, going from who asks to what answers: a round glow follows the
   line, and its box is cut to a band along it, so the light bends with it. It
   comes from behind one end and leaves behind the other. Behind the far end the
   way goes on unseen until it is about 87.5rem long, whatever the line: so all
   lights go at one speed, about 12.5rem a second. The way is open and nothing ever stands
   past its end, where some browsers start again from its beginning.
   The band is half a pixel wider than the line on each side: a browser may put
   the line itself that far away. One that lacks any part of this shows the
   lines and no lights. */
.land-conn__trace i,
.land-conn__pause {
  display: none;
}
@supports (offset-path: shape(from 0 0, hline to 1px)) and (clip-path: shape(from 0 0, hline to 1px)) {
  /* Firefox paints nothing in a box without a width, and the owner's middle
     line has none. */
  .land-conn__trace i {
    inset: 0;
    min-width: 1px;
    z-index: -1;
    transform: scale(var(--side, 1), calc(1 - 2 * var(--up)));
    clip-path: shape(
      from -0.5px 0,
      vline to calc(100% - var(--r)),
      arc to var(--r) calc(100% + 0.5px) of calc(var(--r) + 0.5px) ccw,
      hline to 100%,
      vline to calc(100% - 1.5px),
      hline to var(--r),
      arc to 1.5px calc(100% - var(--r)) of max(0px, var(--r) - 1.5px) cw,
      vline to 0,
      close
    );
  }
  .land-conn__trace i::after {
    --glow: 1.5rem;
    content: '';
    position: absolute;
    width: calc(var(--glow) * 2);
    height: calc(var(--glow) * 2);
    background: radial-gradient(closest-side, #fff3ea 25%, var(--land-orange) 60%, rgba(245, 161, 107, 0));
    offset-path: shape(
      from 0 calc(-1 * var(--glow)),
      vline to calc(100% - var(--r)),
      arc to var(--r) 100% of var(--r) ccw,
      hline to 40rem,
      vline by calc(46rem - 100%)
    );
    animation: land-conn-run 7s linear var(--start) infinite;
  }
  /* The line is written from its other end, so its light is on it at the end of
     its cycle. Four seconds earlier, it sets out within three seconds of its
     --start. */
  .land-conn__group--ways .land-conn__trace i::after {
    animation-direction: reverse;
    animation-delay: calc(var(--start) - 4s);
  }
  @media (min-width: 64em) {
    .land-conn__cards .land-conn__trace i {
      clip-path: shape(
        from 0 -0.5px,
        hline to calc(var(--x) + 1px - var(--r)),
        arc to calc(var(--x) + 1.5px) var(--r) of calc(var(--r) + 0.5px) cw,
        vline to calc(100% - var(--r)),
        arc to calc(var(--x) + var(--r)) calc(100% - 1.5px) of max(0px, var(--r) - 1.5px) ccw,
        hline to 100%,
        vline to calc(100% + 0.5px),
        hline to calc(var(--x) + var(--r)),
        arc to calc(var(--x) - 0.5px) calc(100% - var(--r)) of calc(var(--r) + 0.5px) cw,
        vline to var(--r),
        arc to calc(var(--x) + 1px - var(--r)) 1.5px of max(0px, var(--r) - 1.5px) ccw,
        hline to 0,
        close
      );
    }
    .land-conn__cards .land-conn__trace i::after {
      offset-path: shape(
        from calc(-1 * var(--glow)) 0,
        hline to calc(var(--x) - var(--r)),
        arc to var(--x) var(--r) of var(--r) cw,
        vline to calc(100% - var(--r)),
        arc to calc(var(--x) + var(--r)) 100% of var(--r) ccw,
        hline to 40rem,
        vline by calc(46rem - 100%)
      );
    }
    .land-conn__group--ways .land-conn__trace i::after {
      animation-direction: normal;
      animation-delay: var(--start);
    }
    .land-conn__group--works .land-conn__trace i::after,
    .land-conn__gain .land-conn__trace i::after {
      animation-direction: reverse;
      animation-delay: calc(var(--start) - 4s);
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .land-conn__trace i {
      display: block;
    }
    .land-conn__pause {
      display: grid;
    }
  }
  /* None while the section is off screen: a light at rest still costs a layer. */
  .land-conn[data-fx-paused] .land-conn__trace i {
    display: none;
  }
}
@keyframes land-conn-run {
  from {
    offset-distance: 0%;
  }
  to {
    offset-distance: 100%;
  }
}

.land-conn__pause {
  position: absolute;
  top: -0.9rem;
  right: 0;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  border: 0;
  border-radius: 999px;
  background: none;
  box-shadow: inset 0 0 0 1px var(--land-border-2);
  color: var(--land-text-2);
  cursor: pointer;
}
.land-conn__pause:hover {
  color: var(--land-text);
}
.land-conn__pause:focus-visible {
  outline: 2px solid var(--land-text);
  outline-offset: 3px;
}

/* A contrast theme drops the shadows that make the edges and the faces that
   hide the lines. The lights would stay, in colours the reader did not choose:
   without them there is nothing to pause either. */
@media (forced-colors: active) {
  .land-conn__card,
  .land-conn__hub,
  .land-conn__round,
  .land-conn__agents li {
    border: 1px solid CanvasText;
    background: Canvas;
  }
  .land-conn .land-conn__trace i,
  .land-conn__pause {
    display: none;
  }
}
</style>
