<script setup lang="ts">
import { Button } from '#theme/components/ui/button';
import { Checkbox } from '#theme/components/ui/checkbox';
import { Label } from '#theme/components/ui/label';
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
  OWNER_ONLY_REGISTRATION_TEXT,
  settingLockedFor,
} from '#setting/utils/ownerOnlySettings';

const settingStore = useSettingStore();
// Not waited for (RANCH-40): the page is on screen at once, and the switch
// takes the saved value when the answer arrives, see below.
const { status, refresh: reload } = useAsyncData('admin-settings-auth', () => settingStore.fetchAll(), {
  lazy: true,
});
// The saved value is known once the request has answered, or when the store
// already holds settings from another page of this session.
const loaded = computed(
  () => status.value === 'success' || settingStore.settings.length > 0,
);

const SETTING_GROUP = 'auth';
const SETTING_KEY = 'registration_enabled';

// Whether strangers may make accounts here is the Owner's to decide
// (RANCH-79). Anybody else sees the switch as it is set and cannot move it;
// the API refuses the write either way.
const authStore = useAuthStore();
const locked = computed(() =>
  settingLockedFor(authStore.user?.role, SETTING_GROUP, SETTING_KEY),
);

function loadInitial(): boolean {
  const v = settingStore.get(SETTING_GROUP, SETTING_KEY)?.value;
  return v === true || v === 'true';
}

const registrationEnabled = ref<boolean>(loadInitial());
// The switch is drawn from what the store holds now, which may be nothing
// yet. When the answer arrives it takes the saved value, once, unless the
// operator has already moved it.
const drawn = registrationEnabled.value;
const seed = createFormSeed<string>();
watch(
  status,
  (now) => {
    if (now !== 'success' || !seed.shouldSeed('auth')) return;
    if (registrationEnabled.value === drawn) registrationEnabled.value = loadInitial();
    seed.markSeeded('auth');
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
  try {
    await settingStore.upsert(
      SETTING_GROUP,
      SETTING_KEY,
      registrationEnabled.value ? 'true' : 'false',
      'string',
    );
    savedAt.value = formatClockSeconds(new Date());
  } catch (err: unknown) {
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
        <CardTitle>Authentication</CardTitle>
        <CardDescription>
          Controls who can sign in and create accounts on the public app.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl gap-4">
        <label class="flex items-start gap-3" for="auth-registration">
          <Checkbox
            id="auth-registration"
            :model-value="registrationEnabled"
            :disabled="locked"
            @update:model-value="(v: boolean | 'indeterminate') => (registrationEnabled = v === true)"
          />
          <div class="grid gap-1">
            <Label for="auth-registration" class="cursor-pointer">
              Allow self-service registration
            </Label>
            <p class="text-xs text-muted-foreground">
              When enabled, anyone can create a User account via the
              <code>/register</code> page. New accounts get the
              <code>User</code> role by default — promote to Admin/Owner here
              afterwards.
            </p>
            <p class="text-xs text-muted-foreground/70">auth/registration_enabled</p>
          </div>
        </label>
      </CardContent>
    </Card>

    <AccessNote v-if="locked" data-settings-owner-only>
      {{ OWNER_ONLY_REGISTRATION_TEXT }}
    </AccessNote>

    <div class="flex items-center gap-3">
      <!-- No save before the saved value is known (RANCH-40): it would write
           the switch as drawn over whatever is stored. -->
      <Button v-if="!locked" :disabled="saving || !loaded" @click="onSave">
        {{ saving ? 'Saving…' : 'Save changes' }}
      </Button>
      <span
        v-if="!loaded && status === 'error'"
        role="alert"
        class="flex items-center gap-2 text-xs text-destructive"
        data-load-state="failed"
      >
        The saved value could not be loaded.
        <button type="button" class="font-medium underline underline-offset-2" @click="reload()">
          Try again
        </button>
      </span>
      <span v-else-if="!loaded" class="text-xs text-muted-foreground">Loading saved value…</span>
      <span v-if="savedAt" class="text-xs text-muted-foreground">
        Saved at {{ savedAt }}
      </span>
      <span v-if="errorMessage" class="text-xs text-destructive">
        {{ errorMessage }}
      </span>
    </div>
  </div>
</template>
