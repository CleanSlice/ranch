<script setup lang="ts">
import { Button } from '#theme/components/ui/button';
import { Label } from '#theme/components/ui/label';
import { Textarea } from '#theme/components/ui/textarea';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#theme/components/ui/card';
import { formatClockSeconds } from '#common/utils/format';
import { createFormSeed } from '#common/utils/formSeed';
import {
  OWNER_ONLY_INTERNAL_HOSTS_TEXT,
  settingLockedFor,
} from '#setting/utils/ownerOnlySettings';
import {
  INTERNAL_HOSTS_GROUP,
  INTERNAL_HOSTS_NAME,
  internalHostsOf,
  internalHostsText,
} from '#setting/utils/internalHosts';

// The exception list of the outside-address rule (RANCH-79). The API calls an
// address somebody gave it only when it is a public https address; a host
// named here it may call all the same. The list is the Owner's: anybody else
// sees it and cannot change it, and the API refuses the write either way.

const settingStore = useSettingStore();
// Not waited for (RANCH-40): the page is on screen at once, and the field
// takes the saved list when the answer arrives, see below.
const { status, refresh: reload } = useAsyncData(
  'admin-settings-internal-hosts',
  () => settingStore.fetchAll(),
  { lazy: true },
);
const loaded = computed(
  () => status.value === 'success' || settingStore.settings.length > 0,
);

const authStore = useAuthStore();
const locked = computed(() =>
  settingLockedFor(authStore.user?.role, INTERNAL_HOSTS_GROUP, INTERNAL_HOSTS_NAME),
);

function loadInitial(): string {
  return internalHostsText(
    settingStore.get(INTERNAL_HOSTS_GROUP, INTERNAL_HOSTS_NAME)?.value,
  );
}

const text = ref<string>(loadInitial());
// The field is drawn from what the store holds now, which may be nothing
// yet. When the answer arrives it takes the saved list, once, unless the
// operator has already typed in it.
const drawn = text.value;
const seed = createFormSeed<string>();
watch(
  status,
  (now) => {
    if (now !== 'success' || !seed.shouldSeed('internal-hosts')) return;
    if (text.value === drawn) text.value = loadInitial();
    seed.markSeeded('internal-hosts');
  },
  { immediate: true },
);

const saving = ref(false);
const savedAt = ref<string | null>(null);
const errorMessage = ref<string | null>(null);

async function onSave() {
  if (locked.value) return;
  saving.value = true;
  errorMessage.value = null;
  savedAt.value = null;
  try {
    const saved = await settingStore.upsert(
      INTERNAL_HOSTS_GROUP,
      INTERNAL_HOSTS_NAME,
      internalHostsOf(text.value),
      'json',
    );
    // The API stores one spelling of each host (lower case, once): the field
    // shows what is stored, not what was typed.
    text.value = internalHostsText(saved.value);
    savedAt.value = formatClockSeconds(new Date());
  } catch (err: unknown) {
    // A refused entry comes back as a sentence that names it: shown as
    // received.
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    errorMessage.value = e?.response?.data?.message ?? e?.message ?? 'Save failed';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-6" :data-load-state="loaded ? 'shown' : 'loading'">
    <Card>
      <CardHeader>
        <CardTitle>Internal hosts</CardTitle>
        <CardDescription>
          Ranch calls an address somebody gives it only when it is a public
          https address: a knowledge page or a sitemap, a tool server, the card
          of an outside agent, a template repository. A host named here is
          inside your own network, and Ranch may call it all the same, over
          http as well.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl gap-4">
        <div class="grid gap-2">
          <Label for="internal-hosts">Hosts, one per line</Label>
          <Textarea
            id="internal-hosts"
            v-model="text"
            :rows="8"
            :disabled="locked"
            :placeholder="'wiki.example.com\n10.0.0.7:9000'"
            class="font-mono text-sm"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            data-internal-hosts
          />
          <p class="text-xs text-muted-foreground">
            A host name or an address, with a port when only that port is
            meant. No <code>https://</code>, no path, no <code>*</code>. A
            host with a port covers that port alone; a host without one
            covers every port.
          </p>
          <p class="text-xs text-muted-foreground">
            The list covers addresses a person types. An address that a
            fetched document names (the interface on an agent’s card, a page
            in a sitemap) is covered only when that document came from the
            same listed host.
          </p>
          <p class="text-xs text-muted-foreground/70">security/internal_hosts</p>
        </div>
      </CardContent>
    </Card>

    <AccessNote v-if="locked" data-settings-owner-only>
      {{ OWNER_ONLY_INTERNAL_HOSTS_TEXT }}
    </AccessNote>

    <div class="flex flex-wrap items-center gap-3">
      <!-- No save before the saved list is known (RANCH-40): it would write
           the field as drawn over whatever is stored. -->
      <Button v-if="!locked" :disabled="saving || !loaded" @click="onSave">
        {{ saving ? 'Saving…' : 'Save changes' }}
      </Button>
      <span
        v-if="!loaded && status === 'error'"
        role="alert"
        class="flex items-center gap-2 text-xs text-destructive"
        data-load-state="failed"
      >
        The saved list could not be loaded.
        <button type="button" class="font-medium underline underline-offset-2" @click="reload()">
          Try again
        </button>
      </span>
      <span v-else-if="!loaded" class="text-xs text-muted-foreground">Loading saved list…</span>
      <span v-if="savedAt" class="text-xs text-muted-foreground">
        Saved at {{ savedAt }}
      </span>
      <span v-if="errorMessage" role="alert" class="text-xs text-destructive" data-internal-hosts-error>
        {{ errorMessage }}
      </span>
    </div>
  </div>
</template>
