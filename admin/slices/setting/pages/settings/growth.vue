<script setup lang="ts">
// Where the Growth page collects from (RANCH-89). The two keys are secrets:
// the API stores them write-only and never sends them back.
const github = [
  {
    group: 'growth',
    name: 'github_repo',
    label: 'Repository',
    placeholder: 'owner/name',
    description: 'Whose stars are counted.',
  },
  {
    group: 'growth',
    name: 'github_token',
    label: 'GitHub token',
    type: 'password' as const,
    placeholder: 'ghp_…',
    description:
      'Needs push access to read traffic (visitors, referrers). Empty: the GitHub PAT from Settings → GitHub is used, and traffic stays "Not connected" if it cannot read it.',
  },
];

const site = [
  {
    group: 'growth',
    name: 'posthog_host',
    label: 'Analytics host',
    placeholder: 'https://analytics.example.com',
    description: 'The analytics server. Pasting any page address of it works too: only the server is kept.',
  },
  {
    group: 'growth',
    name: 'posthog_project_id',
    label: 'Project id',
    placeholder: '1',
    description: 'The number after /project/ in the analytics address. Pasting any address of the project works too.',
  },
  {
    group: 'growth',
    name: 'posthog_api_key',
    label: 'Personal API key',
    type: 'password' as const,
    placeholder: 'phx_…',
    description: 'A personal API key (phx_…) with Query: read on that project, from Personal settings. Not the project token (phc_…).',
  },
  {
    group: 'growth',
    name: 'site_host',
    label: 'Site host',
    placeholder: 'example.com',
    description: 'Only page views on this host are counted. A full address works too: only the host is kept.',
  },
];

const other = [
  { group: 'growth', name: 'npm_package', label: 'npm package', placeholder: '@example/example-cli' },
  {
    group: 'growth',
    name: 'run_at',
    label: 'Nightly run',
    placeholder: '00:40',
    description: "HH:MM in the goal's time zone. Default 00:40.",
  },
];
</script>

<template>
  <div class="flex flex-col gap-6">
    <SettingForm title="Growth · GitHub" description="Stars, visitors and referrers of the repository." :fields="github" />
    <SettingForm title="Growth · Site analytics" description="Visitors, clicks to GitHub and landing events." :fields="site" />
    <SettingForm title="Growth · npm and schedule" :fields="other" />
  </div>
</template>
