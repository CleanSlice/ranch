<script setup lang="ts">
// Where an MCP client sends a person to sign in (RANCH-123). No console
// chrome: the person came from another program and goes straight back.
definePageMeta({ layout: false });
</script>

<template>
  <McpConnectionSignInProvider />
</template>
