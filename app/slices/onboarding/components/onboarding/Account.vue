<script setup lang="ts">
import type { IAuthUser } from '#auth/domain';

/** Who the person is: their name, and what their first agent should know. */
const props = defineProps<{
  user: IAuthUser | null;
  me: string;
  /** Off when no agent will be made: nobody would read it. */
  withAbout: boolean;
  busy: boolean;
  errorKey: string | null;
}>();
const emit = defineEmits<{ next: [] }>();

const first = defineModel<string>('first', { required: true });
const last = defineModel<string>('last', { required: true });
const about = defineModel<string>('about', { required: true });

const full = computed(() => `${first.value} ${last.value}`.trim());
const labelKey = computed(() => {
  if (props.busy) return 'onboarding.account.saving';
  if (!first.value.trim()) return 'onboarding.account.missing_first';
  if (!last.value.trim()) return 'onboarding.account.missing_last';
  return 'onboarding.next';
});
const ready = computed(() => labelKey.value === 'onboarding.next');
</script>

<template>
  <form novalidate @submit.prevent="ready && emit('next')">
    <h1 tabindex="-1">{{ $t('onboarding.account.title') }}</h1>
    <div class="ob-cols">
      <div class="ob-stack">
        <div class="ob-names">
          <div>
            <label for="ob-first">{{ $t('onboarding.account.first') }}</label>
            <!-- 120 characters for the whole name, as the API holds it. -->
            <input id="ob-first" v-model="first" class="ob-field" maxlength="59" autocomplete="given-name" :placeholder="$t('onboarding.account.first_placeholder')" />
          </div>
          <div>
            <label for="ob-last">{{ $t('onboarding.account.last') }}</label>
            <input id="ob-last" v-model="last" class="ob-field" maxlength="59" autocomplete="family-name" :placeholder="$t('onboarding.account.last_placeholder')" />
          </div>
        </div>
        <div>
          <label for="ob-mail">{{ $t('onboarding.account.email') }}</label>
          <div class="ob-mail">
            <input id="ob-mail" :value="user?.email" readonly class="ob-field" aria-describedby="ob-mail-hint" />
            <Icon name="lock" :size="17" />
          </div>
          <p id="ob-mail-hint" class="ob-note">{{ $t('onboarding.account.email_hint') }}</p>
        </div>
        <div v-if="withAbout">
          <label for="ob-about">
            {{ $t('onboarding.account.about') }} <span class="ob-optional">{{ $t('onboarding.account.optional') }}</span>
          </label>
          <!-- The agent's USER.md holds about 1400 characters, the template's own words included. -->
          <textarea id="ob-about" v-model="about" class="ob-field" maxlength="1000" :placeholder="$t('onboarding.account.about_placeholder')" />
        </div>
      </div>
      <aside class="ob-aside">
        <section>
          <h2>{{ $t('onboarding.account.profile') }}</h2>
          <div class="ob-profile">
            <span class="ob-profile__me">{{ me }}</span>
            <span class="ob-profile__text">
              <span class="ob-profile__name">{{ full || $t('onboarding.account.profile_name') }}</span>
              <span class="ob-note">{{ $t(`onboarding.account.role_${user?.role ?? 'User'}`) }}</span>
            </span>
          </div>
        </section>
        <section v-if="withAbout">
          <h2>{{ $t('onboarding.account.why_title') }}</h2>
          <p class="ob-note">{{ $t('onboarding.account.why') }}</p>
        </section>
      </aside>
    </div>
    <div class="ob-actions">
      <p v-if="errorKey" role="alert" class="ob-error">{{ $t(errorKey) }}</p>
      <button type="submit" class="ob-primary" :aria-disabled="!ready">{{ $t(labelKey) }}</button>
    </div>
  </form>
</template>
