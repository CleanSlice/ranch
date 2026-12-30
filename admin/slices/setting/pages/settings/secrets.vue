<script setup lang="ts">
const searchFields = [
  {
    group: 'integrations',
    name: 'brave_api_key',
    label: 'Brave Search API key',
    type: 'password' as const,
    description: 'An agent gets a new key when it is restarted from Ranch.',
  },
];

const fields = [
  {
    group: 'integrations',
    name: 'secret_provider',
    label: 'Secret provider',
    placeholder: 'file or aws',
  },
  {
    group: 'integrations',
    name: 'aws_secret_prefix',
    label: 'AWS Secrets Manager prefix',
    placeholder: 'cleanslice/users',
    description:
      'No trailing "/" — runtime appends it. e.g. "ranch-dreamvention" → secret name "ranch-dreamvention/<userId>".',
  },
];
</script>

<template>
  <div class="space-y-6">
    <SettingForm
      title="Agent secret storage"
      description='Where agents persist user-scoped secrets at runtime. "file" stores them as JSON in the agent pod (dev only); "aws" stores them in AWS Secrets Manager under the configured prefix and reuses the AWS credentials above.'
      :fields="fields"
    />
    <SettingForm
      title="Web search"
      description="The key agents search the web with. Without it their web search is off."
      :fields="searchFields"
    />
  </div>
</template>
