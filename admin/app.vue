<template>
  <!-- Route changes show the same bar as the app console, lavender to
       copper (CLEAN-249, CLEAN-286). -->
  <NuxtLoadingIndicator
    color="linear-gradient(90deg, #c9a1e4, #f5a16b)"
    :height="2"
  />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
