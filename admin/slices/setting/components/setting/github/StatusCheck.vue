<script setup lang="ts">
import { IconCheck, IconAlertCircle, IconRefresh } from '@tabler/icons-vue';
import { formatClock } from '#common/utils/format';
import type { IGithubTokenCheck } from '#setting/stores/setting';

const settingStore = useSettingStore();

// Fetch settings once so the button knows whether a PAT is stored. If the
// form was just edited but not saved, the user has to Save first — we
// don't reach into the form's local refs from here.
// Not waited for (RANCH-40). Whether a PAT is stored is known once this has
// answered, or when the store already holds settings from this session.
const { status } = useAsyncData(
  'admin-settings-github-check',
  () => settingStore.fetchAll(),
  { lazy: true },
);
const loaded = computed(
  () => status.value === 'success' || settingStore.settings.length > 0,
);

// The PAT is write-only (CLEAN-275): this page knows only whether one is
// stored. The API asks GitHub with it and answers with what GitHub said.
const patSet = computed(() => settingStore.isSet('integrations', 'github_pat'));
const expectedUsername = computed(() => {
  const v = settingStore.get('integrations', 'github_username')?.value;
  return typeof v === 'string' ? v.trim() : '';
});

const checking = ref(false);
const result = ref<IGithubTokenCheck | null>(null);

function resetLabel(iso: string): string {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? iso : formatClock(at);
}

async function runCheck() {
  if (!patSet.value) {
    result.value = {
      ok: false,
      status: 0,
      login: null,
      name: null,
      type: null,
      scopes: [],
      rateLimit: null,
      usernameMatches: null,
      error:
        'No GitHub PAT saved yet. Fill the field above and click Save changes first.',
    };
    return;
  }

  checking.value = true;
  result.value = null;
  try {
    result.value = await settingStore.checkGithubToken();
  } catch (err) {
    result.value = {
      ok: false,
      status: 0,
      login: null,
      name: null,
      type: null,
      scopes: [],
      rateLimit: null,
      usernameMatches: null,
      error: (err as Error).message,
    };
  } finally {
    checking.value = false;
  }
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>Health check</CardTitle>
      <CardDescription>
        Validate the saved PAT: the API calls
        <code>GET https://api.github.com/user</code> with it and reports what
        GitHub answered. The token itself is never sent back to the browser.
      </CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-4">
      <div class="flex items-center gap-3">
        <Button :disabled="checking || !loaded" @click="runCheck">
          <IconRefresh class="size-4" :class="checking ? 'animate-spin' : ''" />
          {{ checking ? 'Checking…' : 'Check GitHub status' }}
        </Button>
        <span v-if="loaded && !patSet" class="text-xs text-muted-foreground">
          Save a PAT above first.
        </span>
      </div>

      <div
        v-if="result?.ok"
        class="rounded-md border border-emerald-500/40 bg-emerald-500/5 p-4 text-sm"
      >
        <div class="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-400">
          <IconCheck class="size-4" />
          Connected as
          <a
            class="underline"
            :href="`https://github.com/${result.login ?? ''}`"
            target="_blank"
            rel="noopener"
            >@{{ result.login }}</a
          >
          <Badge v-if="result.type" variant="outline" class="text-xs">
            {{ result.type }}
          </Badge>
        </div>
        <dl class="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-xs">
          <template v-if="result.name">
            <dt class="text-muted-foreground">Display name</dt>
            <dd>{{ result.name }}</dd>
          </template>
          <template v-if="result.scopes.length">
            <dt class="text-muted-foreground">Token scopes</dt>
            <dd class="font-mono text-[11px]">{{ result.scopes.join(', ') }}</dd>
          </template>
          <template v-else>
            <dt class="text-muted-foreground">Token scopes</dt>
            <dd class="text-muted-foreground">
              none reported — likely a fine-grained PAT (permissions don't surface as scopes)
            </dd>
          </template>
          <template v-if="result.rateLimit">
            <dt class="text-muted-foreground">Rate limit</dt>
            <dd>
              {{ result.rateLimit.remaining }} / {{ result.rateLimit.limit }} ·
              resets at {{ resetLabel(result.rateLimit.resetAt) }}
            </dd>
          </template>
        </dl>
        <p
          v-if="result.usernameMatches === false"
          class="mt-3 rounded border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400"
        >
          ⚠ Stored <code>github_username</code> doesn't match the token owner.
          Saved as <code>{{ expectedUsername }}</code>, token belongs to
          <code>{{ result.login }}</code>.
        </p>
      </div>

      <div
        v-else-if="result"
        class="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm"
      >
        <div class="flex items-center gap-2 font-medium text-destructive">
          <IconAlertCircle class="size-4" />
          {{
            result.status === 401
              ? 'Bad credentials'
              : result.status === 403
                ? 'Forbidden (rate limited or token revoked)'
                : result.status === 0
                  ? 'Not checked'
                  : `HTTP ${result.status}`
          }}
        </div>
        <p class="mt-2 text-xs text-muted-foreground">{{ result.error }}</p>
        <p
          v-if="result.rateLimit"
          class="mt-2 text-xs text-muted-foreground"
        >
          Rate limit: {{ result.rateLimit.remaining }} /
          {{ result.rateLimit.limit }}, resets at
          {{ resetLabel(result.rateLimit.resetAt) }}
        </p>
      </div>
    </CardContent>
  </Card>
</template>
