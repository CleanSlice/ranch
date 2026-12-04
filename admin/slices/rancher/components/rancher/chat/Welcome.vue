<script setup lang="ts">
// The first screen of the Rancher's chat (RANCH-31). After setup the page
// used to open on an empty box that said "Start a conversation with the
// agent": the person had just created something and was not told what it is
// for. A suggestion is put into the message box and not sent: they read what
// they are about to ask, and send it themselves.
//
// It says "ready" only when the Rancher can be talked to. The chat's header
// shows the connection beside it, and the two must not disagree.
defineProps<{
  /** Puts a text into the message box. */
  fill: (text: string) => void;
  /** The Rancher is running and this chat is connected to it. */
  online: boolean;
}>();

const { t } = useI18n();
const suggestions = computed(() => [
  t('rancher.welcome.s1'),
  t('rancher.welcome.s2'),
  t('rancher.welcome.s3'),
]);
</script>

<template>
  <div
    class="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-2 text-center"
    data-rancher-welcome
    :data-rancher-online="online ? 'true' : 'false'"
  >
    <div>
      <p class="text-base font-medium text-foreground">
        {{ online ? t('rancher.welcome.title') : t('rancher.welcome.titleStarting') }}
      </p>
      <p class="mt-1 text-sm text-muted-foreground">
        {{ online ? t('rancher.welcome.text') : t('rancher.welcome.textStarting') }}
      </p>
    </div>
    <div class="flex w-full flex-col gap-2">
      <button
        v-for="text in suggestions"
        :key="text"
        type="button"
        class="rounded-lg border bg-background px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted"
        data-suggestion
        @click="fill(text)"
      >
        {{ text }}
      </button>
    </div>
    <NuxtLink
      to="/agents/create"
      class="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
      data-action="create-agent-myself"
    >
      {{ t('rancher.welcome.manual') }}
    </NuxtLink>
  </div>
</template>
