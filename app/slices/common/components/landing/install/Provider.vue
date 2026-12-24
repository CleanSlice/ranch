<script setup lang="ts">
import {
  DEPLOY_GUIDE_URL,
  localAddresses,
} from '#common/utils/installSetup';
import { repoLink } from '#common/utils/githubStars';

const addresses = localAddresses();
const adminUrl = addresses.find((a) => a.key === 'admin')!.url;
const consoleUrl = addresses.find((a) => a.key === 'console')!.url;
/** A tool's name, the same in every language: `ranch dev` stops without it. */
const K3D = 'k3d';

/**
 * The admin panel's "New agent" page, template and model key chosen. The admin
 * panel is English only, so one picture serves every language. Set this to null
 * and the step shows its four sub-steps as a list instead.
 */
interface IShotFile {
  pattern: string;
  locales: string[];
  width: number;
  height: number;
}
const ADMIN_SHOT = {
  pattern: '/landing/install/admin-new-agent.{locale}.webp',
  locales: ['en'],
  width: 2160,
  height: 1350,
} as IShotFile | null;
</script>

<template>
  <div class="land-inst">
    <!-- Intro, with step 01 beside it: the command is the first thing to copy -->
    <section class="land-inst__hero land-wrap" :aria-label="$t('install.eyebrow')">
      <div class="land-inst__intro">
        <p class="land-eyebrow land-enter" style="--enter-delay: 60ms">
          <span class="land-num">00</span>{{ $t('install.eyebrow') }}
        </p>
        <h1 class="land-inst__title land-ink">{{ $t('install.title') }}</h1>
        <p class="land-lede">{{ $t('install.lede') }}</p>
        <ul class="land-inst__needs land-enter" style="--enter-delay: 200ms" :aria-label="$t('install.needs_label')">
          <li><Icon name="package" :size="14" />Bun</li>
          <li><Icon name="container" :size="14" />Docker</li>
          <li><Icon name="boxes" :size="14" />{{ K3D }}</li>
          <li><Icon name="hard-drive-download" :size="14" />{{ $t('install.needs_models') }}</li>
        </ul>
        <LandingInstallAgent class="land-enter" style="--enter-delay: 250ms" />
        <div class="land-enter" style="--enter-delay: 300ms">
          <a :href="repoLink('closing')" target="_blank" rel="noopener" class="land-btn land-btn--ghost" @click="trackEvent('github_clicked', { place: 'closing' })">
            <Icon name="github" :size="16" />{{ $t('install.cta_repo') }}
          </a>
        </div>
      </div>

      <div class="land-inst__first land-enter land-enter--stage" style="--enter-delay: 260ms; --enter-dur: 900ms">
        <span class="land-inst__n" aria-hidden="true">01</span>
        <h2 class="land-inst__h">{{ $t('install.step1_title') }}</h2>
        <p>{{ $t('install.step1_body') }}</p>
        <LandingInstallCommand />
        <p class="land-inst__aside"><Icon name="info" :size="14" />{{ $t('install.step1_note') }}</p>
      </div>
    </section>

    <ol class="land-inst__steps land-wrap" start="2">

      <!-- 02 · ranch dev: "did it start?" -->
      <li class="land-inst__step" data-reveal>
        <div class="land-inst__text">
          <span class="land-inst__n" aria-hidden="true">02</span>
          <h2 class="land-inst__h">
            <i18n-t scope="global" keypath="install.step2_title" tag="span">
              <template #cmd><code>ranch dev</code></template>
            </i18n-t>
          </h2>
          <p>{{ $t('install.step2_body') }}</p>
          <p>{{ $t('install.step2_slow') }}</p>
          <p>{{ $t('install.step2_runtime') }}</p>
          <dl class="land-inst__addr">
            <div v-for="a in addresses" :key="a.key">
              <dt>{{ $t(`install.address_${a.key}`) }}</dt>
              <dd><a :href="a.url" target="_blank" rel="noopener nofollow">{{ a.url.replace('http://', '') }}</a></dd>
            </div>
          </dl>
        </div>
        <div class="land-inst__visual">
          <figure class="land-shot-q">
            <figcaption><span aria-hidden="true" />{{ $t('install.q_started') }}</figcaption>
            <LandingInstallTerminal />
            <p>{{ $t('install.terminal_note') }}</p>
          </figure>
        </div>
      </li>

      <!-- 03 · admin panel: "what next?" -->
      <li class="land-inst__step" data-reveal>
        <div class="land-inst__text">
          <span class="land-inst__n" aria-hidden="true">03</span>
          <h2 class="land-inst__h">{{ $t('install.step3_title') }}</h2>
          <p>
            <i18n-t scope="global" keypath="install.step3_body" tag="span">
              <template #url><a :href="adminUrl" target="_blank" rel="noopener nofollow" class="land-inst__link">{{ adminUrl.replace('http://', '') }}</a></template>
            </i18n-t>
          </p>
        </div>
        <div class="land-inst__visual">
          <LandingInstallShot
            v-if="ADMIN_SHOT"
            v-bind="ADMIN_SHOT"
            :question="$t('install.q_next')"
            :alt="$t('install.admin_alt')"
          />
          <figure v-else class="land-shot-q">
            <figcaption><span aria-hidden="true" />{{ $t('install.q_next') }}</figcaption>
            <ol class="land-inst__todo land-card">
              <li v-for="n in 3" :key="n">
                <span class="land-inst__todo-n">{{ n }}</span>
                <span>
                  <b>{{ $t(`install.step3_item${n}_title`) }}</b>
                  {{ $t(`install.step3_item${n}_body`) }}
                </span>
              </li>
            </ol>
          </figure>
        </div>
      </li>

      <!-- 04 · console: "what do I get?" -->
      <li class="land-inst__step land-inst__step--stack" data-reveal>
        <div class="land-inst__text">
          <span class="land-inst__n" aria-hidden="true">04</span>
          <h2 class="land-inst__h">{{ $t('install.step4_title') }}</h2>
          <p>
            <i18n-t scope="global" keypath="install.step4_body" tag="span">
              <template #url><a :href="consoleUrl" target="_blank" rel="noopener nofollow" class="land-inst__link">{{ consoleUrl.replace('http://', '') }}</a></template>
            </i18n-t>
          </p>
        </div>
        <div class="land-inst__visual">
          <LandingInstallShot
            pattern="/landing/install/console-sources.{locale}.webp"
            :locales="['en', 'ru']"
            :width="2160"
            :height="1350"
            :question="$t('install.q_get')"
            :alt="$t('install.console_alt')"
            :note="$t('install.console_note')"
          />
        </div>
      </li>
    </ol>

    <!-- After -->
    <section class="land-inst__after land-wrap" data-reveal>
      <h2 class="land-inst__h">{{ $t('install.after_title') }}</h2>
      <div class="land-inst__after-grid">
        <div class="land-inst__cell land-card">
          <code>ranch down</code>
          <p>{{ $t('install.after_down') }}</p>
        </div>
        <div class="land-inst__cell land-card">
          <code>ranch status</code>
          <p>{{ $t('install.after_status') }}</p>
        </div>
        <a :href="DEPLOY_GUIDE_URL" target="_blank" rel="noopener" class="land-inst__cell land-inst__cell--link land-card">
          <span class="land-inst__cell-h">{{ $t('install.after_deploy_title') }}<Icon name="arrow-up-right" :size="15" /></span>
          <p>{{ $t('install.after_deploy_body') }}</p>
        </a>
      </div>
    </section>
  </div>
</template>

<style scoped>
.land-inst {
  position: relative;
  padding: clamp(7.5rem, 12vw, 10rem) 0 clamp(5rem, 9vw, 7rem);
  background:
    radial-gradient(50% 32% at 50% 0%, rgba(201, 161, 228, 0.12), rgba(201, 161, 228, 0) 70%),
    radial-gradient(40% 30% at 85% 40%, rgba(245, 161, 107, 0.06), rgba(245, 161, 107, 0) 70%);
}

/* Intro */
.land-inst__hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 3rem;
  align-items: center;
  margin-bottom: clamp(4.5rem, 9vw, 7rem);
}
@media (min-width: 1024px) {
  .land-inst__hero {
    grid-template-columns: minmax(0, 6fr) minmax(0, 5fr);
    gap: 3.5rem;
  }
}
.land-inst__intro {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1.2rem;
  min-width: 0;
}
/* Step 01 as a lit card beside the intro */
.land-inst__first {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  min-width: 0;
  padding: 1.5rem;
  border: 1px solid var(--land-border);
  border-radius: 1.5rem;
  background:
    radial-gradient(70% 60% at 100% 0%, rgba(245, 161, 107, 0.12), rgba(245, 161, 107, 0) 70%),
    linear-gradient(180deg, rgba(37, 27, 43, 0.55), rgba(19, 14, 25, 0.85));
  box-shadow: var(--land-rim), 0 40px 80px -50px rgba(0, 0, 0, 0.9);
}
.land-inst__first > p {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.55;
  color: var(--land-text-2);
}
.land-inst__title {
  margin: 0;
  max-width: 18ch;
  font-family: var(--land-display);
  font-size: clamp(2rem, 1rem + 3.4vw, 3.4rem);
  line-height: 1.06;
  letter-spacing: -0.025em;
  font-weight: 700;
  text-wrap: balance;
}
.land-inst__hero .land-lede {
  max-width: 40rem;
}
.land-inst__needs {
  list-style: none;
  margin: 0.2rem 0 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.land-inst__needs li {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.4rem 0.8rem;
  border: 1px solid var(--land-border);
  border-radius: 999px;
  background: rgba(19, 14, 25, 0.5);
  font-family: var(--land-mono);
  font-size: 0.76rem;
  color: var(--land-text-2);
}
.land-inst__needs li :deep(svg) {
  color: var(--land-orange);
}

/* Steps: text on the left, the answer on the right, on one rail of numbers */
.land-inst__steps {
  list-style: none;
  padding: 0;
  margin-block: 0;
  display: flex;
  flex-direction: column;
  gap: clamp(3.5rem, 7vw, 6rem);
}
.land-inst__step {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.75rem;
  align-items: start;
}
@media (min-width: 1024px) {
  .land-inst__step {
    grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
    gap: 3.5rem;
  }
  /* The console screenshot needs the full width to be readable. */
  .land-inst__step--stack {
    grid-template-columns: minmax(0, 1fr);
    gap: 2rem;
  }
  .land-inst__step--stack .land-inst__text p {
    max-width: 44rem;
  }
}
.land-inst__text {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  min-width: 0;
}
.land-inst__text p {
  margin: 0;
  font-size: 0.98rem;
  line-height: 1.6;
  color: var(--land-text-2);
  max-width: 34rem;
}
.land-inst__n {
  font-family: var(--land-pixel);
  font-size: 1.5rem;
  line-height: 1;
  color: var(--land-orange);
}
.land-inst__h {
  margin: 0;
  font-size: clamp(1.25rem, 1.05rem + 0.6vw, 1.6rem);
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.25;
}
.land-inst__h code,
.land-inst__text p code {
  font-family: var(--land-mono);
  font-size: 0.92em;
  color: var(--land-orange);
}
.land-inst__first .land-inst__aside,
.land-inst__aside {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  font-size: 0.86rem !important;
  color: var(--land-text-3) !important;
}
.land-inst__aside :deep(svg) {
  flex: none;
  margin-top: 0.2rem;
}
.land-inst__link {
  font-family: var(--land-mono);
  font-size: 0.92em;
  color: var(--land-orange);
  text-decoration: none;
  border-bottom: 1px solid rgba(245, 161, 107, 0.35);
}
.land-inst__link:hover {
  border-bottom-color: var(--land-orange);
}
.land-inst__visual {
  min-width: 0;
}

/* The three addresses as a plain list next to the terminal */
.land-inst__addr {
  margin: 0.4rem 0 0;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--land-border);
  max-width: 34rem;
}
.land-inst__addr div {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  min-height: 2.75rem;
  border-bottom: 1px solid var(--land-border);
}
.land-inst__addr dt {
  font-size: 0.9rem;
  color: var(--land-text-2);
}
.land-inst__addr dd {
  margin: 0;
}
.land-inst__addr a {
  font-family: var(--land-mono);
  font-size: 0.85rem;
  color: var(--land-text);
  text-decoration: none;
}
.land-inst__addr a:hover {
  color: var(--land-orange);
}

/* A visual with its question, for the terminal and the list (Shot has its own) */
.land-shot-q {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.land-shot-q > figcaption {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  font-family: var(--land-mono);
  font-size: 0.74rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--land-text-2);
}
.land-shot-q > figcaption span {
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 999px;
  background: var(--land-orange);
  box-shadow: 0 0 10px rgba(245, 161, 107, 0.8);
}
.land-shot-q > p {
  margin: 0;
  font-size: 0.8rem;
  color: var(--land-text-3);
}

/* Step 3 until its screenshot exists: the four things to do, in order */
.land-inst__todo {
  list-style: none;
  margin: 0;
  padding: 0.5rem 1.25rem;
  display: flex;
  flex-direction: column;
}
.land-inst__todo li {
  display: flex;
  gap: 1rem;
  padding: 1rem 0;
  font-size: 0.92rem;
  line-height: 1.55;
  color: var(--land-text-2);
}
.land-inst__todo li + li {
  border-top: 1px dashed var(--land-border-2);
}
.land-inst__todo b {
  display: block;
  margin-bottom: 0.15rem;
  font-weight: 600;
  color: var(--land-text);
}
.land-inst__todo-n {
  flex: none;
  display: grid;
  place-items: center;
  width: 1.8rem;
  height: 1.8rem;
  border-radius: 0.6rem;
  border: 1px solid rgba(245, 161, 107, 0.4);
  background: rgba(245, 161, 107, 0.08);
  font-family: var(--land-pixel);
  font-size: 0.9rem;
  color: var(--land-orange);
}

/* After */
.land-inst__after {
  margin-top: clamp(4rem, 8vw, 6.5rem);
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}
.land-inst__after-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
}
@media (min-width: 768px) {
  .land-inst__after-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
.land-inst__cell {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1.2rem 1.25rem 1.3rem;
  color: inherit;
  text-decoration: none;
}
.land-inst__cell code {
  font-family: var(--land-mono);
  font-size: 0.95rem;
  color: var(--land-orange);
}
.land-inst__cell p {
  margin: 0;
  font-size: 0.88rem;
  line-height: 1.5;
  color: var(--land-text-2);
}
.land-inst__cell-h {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-weight: 600;
}
.land-inst__cell--link {
  transition: border-color 0.3s var(--land-ease), transform 0.4s var(--land-ease);
}
.land-inst__cell--link:hover {
  border-color: rgba(245, 161, 107, 0.45);
  transform: translateY(-2px);
}
.land-inst__cell--link:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 3px;
}
</style>
