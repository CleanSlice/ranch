<script setup lang="ts">
import type { ITemplateCard } from '#template/domain/templateCard.types';

/** What a template brings, as counts: the console is told nothing more of it. */
defineProps<{ template: ITemplateCard }>();
</script>

<template>
  <div class="ob-chips">
    <span v-if="template.skills" class="ob-chip">{{ $t('details.skills', { count: template.skills }, template.skills) }}</span>
    <span v-if="template.mcpServers" class="ob-chip">{{ $t('details.tool_servers', { count: template.mcpServers }, template.mcpServers) }}</span>
    <span v-if="template.knowledgeBases" class="ob-chip">{{ $t('details.knowledge_bases', { count: template.knowledgeBases }, template.knowledgeBases) }}</span>
    <span v-if="!template.skills && !template.mcpServers && !template.knowledgeBases" class="ob-chip">{{ $t('onboarding.template.no_extras') }}</span>
  </div>
</template>
