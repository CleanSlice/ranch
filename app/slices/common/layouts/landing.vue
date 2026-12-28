<template>
  <div class="landing" @animationend="onLandingAnimationEnd">
    <LandingHeaderProvider />
    <main>
      <slot />
    </main>
    <LandingFooterProvider />
    <!-- Same session-ended dialog as the console layout: a signed-in visitor
         can be on the landing page when the token runs out (CLEAN-72). -->
    <AuthSessionEndedProvider />
    <!-- Where the demo chat goes once it leaves the hero (RANCH-47): the
         flying panel, the bubble and its window. Inside `.landing` for the
         page's tokens, outside every section so none of them clips it. -->
    <div id="land-float" />
    <!-- The product video (RANCH-60): here and not in a page, so its mini
         player stays while the visitor goes from one page to the next. -->
    <LandingVideoProvider />
  </div>
</template>

<script setup lang="ts">
useLandingChrome();

// The scheme's script comes late on the landing itself. From the install guide
// the landing would wait for it, so it is fetched once this page is idle.
onNuxtReady(() => import('#common/components/landing/connections/Provider.vue'));
</script>
