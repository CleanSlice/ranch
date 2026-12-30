<script setup lang="ts">
interface IMenuItem {
  title: string;
  description?: string;
  to: string;
}

const items: IMenuItem[] = [
  { title: 'Organization', description: 'Name shown across the admin UI.', to: '/settings/organization' },
  { title: 'Agents', description: 'What Users get, and agent-to-agent.', to: '/settings/agents' },
  { title: 'Authentication', description: 'Self-service registration toggle.', to: '/settings/auth' },
  { title: 'GitHub', description: 'Personal Access Token for private images.', to: '/settings/github' },
  { title: 'Growth', description: 'Sources for the Growth page: GitHub, site analytics, npm.', to: '/settings/growth' },
  { title: 'Bridle', description: 'Chat hub URL agents connect to.', to: '/settings/bridle' },
  { title: 'Knowledge', description: 'External RAG / knowledge service.', to: '/settings/knowledge' },
  { title: 'Rancher', description: 'API URL the admin agent calls for ranch_* tools.', to: '/settings/rancher' },
  { title: 'MCP', description: 'Connect external agents to this Ranch as an MCP server.', to: '/settings/mcp' },
  { title: 'Storage', description: 'S3 / MinIO persistence.', to: '/settings/storage' },
  { title: 'Secrets', description: 'Where agents store user secrets, and the web search key.', to: '/settings/secrets' },
  { title: 'Internal hosts', description: 'Hosts inside your network that Ranch may call.', to: '/settings/internal-hosts' },
  { title: 'Notifications', description: 'Where the team is told when an agent goes down.', to: '/settings/notifications' },
];
</script>

<template>
  <nav class="flex flex-col gap-1">
    <NuxtLink
      v-for="item in items"
      :key="item.to"
      :to="item.to"
      class="group rounded-md border border-transparent px-3 py-2 text-sm transition-colors hover:bg-muted"
      active-class="border-border bg-muted"
    >
      <span class="block font-medium">{{ item.title }}</span>
      <span
        v-if="item.description"
        class="block text-xs text-muted-foreground"
      >
        {{ item.description }}
      </span>
    </NuxtLink>
  </nav>
</template>
