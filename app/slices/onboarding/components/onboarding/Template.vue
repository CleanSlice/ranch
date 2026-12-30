<script setup lang="ts">
import type { ITemplateCard } from '#template/domain/templateCard.types';
import { templateCover } from '#template/utils/templateCover';

/** What the first agent will do: one of the templates offered to the person. */
const props = defineProps<{
  templates: readonly ITemplateCard[];
  errorKey: string | null;
}>();
const emit = defineEmits<{ next: []; back: [] }>();
const picked = defineModel<string | null>({ required: true });

const template = computed(() => props.templates.find((t) => t.id === picked.value) ?? null);

/** The console's own colour and icon of a template, on the cover's two orbits. */
const cards = computed(() =>
  props.templates.map((t) => {
    const { main, icon, x } = templateCover(t.id, t.useCase);
    // Each template has its own light; here it says where its dots stand.
    const outer = (x * Math.PI) / 180;
    const inner = outer + 2.4;
    return {
      ...t,
      color: main,
      icon,
      x1: 120 + 92 * Math.cos(outer),
      y1: 48 + 46 * Math.sin(outer),
      x2: 120 + 46 * Math.cos(inner),
      y2: 48 + 24 * Math.sin(inner),
    };
  }),
);
</script>

<template>
  <form @submit.prevent="template && emit('next')">
    <h1 tabindex="-1">{{ $t('onboarding.template.title') }}</h1>
    <div class="ob-cols">
      <div class="ob-tpls" role="group" :aria-label="$t('onboarding.template.group')">
        <button
          v-for="t in cards"
          :key="t.id"
          type="button"
          class="ob-tpl"
          :aria-pressed="t.id === picked"
          @click="picked = t.id"
        >
          <svg viewBox="0 0 240 96" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
            <g fill="none" :stroke="t.color">
              <ellipse cx="120" cy="48" rx="46" ry="24" stroke-opacity=".55" stroke-dasharray="2 5" />
              <ellipse cx="120" cy="48" rx="92" ry="46" stroke-opacity=".35" stroke-dasharray="2 5" />
            </g>
            <circle :cx="t.x1" :cy="t.y1" r="4" :fill="t.color" />
            <circle :cx="t.x2" :cy="t.y2" r="3" :fill="t.color" fill-opacity=".6" />
            <rect x="99" y="27" width="42" height="42" rx="13" fill="#2b2032" :stroke="t.color" stroke-width="1.5" />
            <path :d="t.icon" transform="translate(109 37) scale(.92)" fill="none" stroke="#f8f5fa" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span class="ob-tpl__text">
            <span class="ob-tpl__name">{{ t.name }}</span>
            <span class="ob-tpl__what">{{ t.description }}</span>
          </span>
        </button>
      </div>
      <aside v-if="template" aria-live="polite" class="ob-aside">
        <section v-if="template.exampleQuestions.length">
          <h2>{{ $t('onboarding.template.ask') }}</h2>
          <ul class="ob-asks">
            <li v-for="q in template.exampleQuestions.slice(0, 3)" :key="q">{{ q }}</li>
          </ul>
        </section>
        <section>
          <h2>{{ $t('onboarding.template.inside') }}</h2>
          <OnboardingInside :template="template" />
        </section>
        <section v-if="template.needs.length">
          <h2>{{ $t('onboarding.template.needs') }}</h2>
          <p v-for="need in template.needs" :key="need" class="ob-note">{{ need }}</p>
        </section>
      </aside>
    </div>
    <div class="ob-actions">
      <p v-if="errorKey" role="alert" class="ob-error">{{ $t(errorKey) }}</p>
      <button type="button" class="ob-ghost" @click="emit('back')">{{ $t('onboarding.back') }}</button>
      <button type="submit" class="ob-primary" :aria-disabled="!template">
        {{ $t('onboarding.next') }}<Icon name="arrow-right" :size="17" />
      </button>
    </div>
  </form>
</template>
