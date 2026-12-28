<script setup lang="ts">
import { repoLink, type RepoLinkPlace } from '#common/utils/githubStars';

defineProps<{
  /** Where the button stands: counted with the click and passed on to GitHub. */
  place: RepoLinkPlace;
  look: 'main' | 'second';
  /** The header's size. */
  bar?: boolean;
}>();
</script>

<template>
  <!-- The way to the repository, the same button wherever the landing offers it. -->
  <a
    :href="repoLink(place)"
    target="_blank"
    rel="noopener"
    class="land-btn"
    :class="[`land-btn--${look}`, { 'land-btn--bar': bar }]"
    @click="trackEvent('github_clicked', { place })"
  >
    <LandingBrandMark name="github" :size="18" />
    <!-- One line of text: the smaller digits stand on the words' baseline. -->
    <span><slot>{{ $t('hero.cta_star') }}</slot><LandingGithubCount /></span>
  </a>
</template>
