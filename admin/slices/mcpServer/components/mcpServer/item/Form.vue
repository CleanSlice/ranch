<script setup lang="ts">
import type { IMcpServerData, ICreateMcpServerData, McpServerAuthTypes, McpServerTransportTypes } from '#mcpServer/stores/mcpServer';

const props = defineProps<{
  initialValues?: IMcpServerData;
  submitting?: boolean;
  /** Shown to look at, not to change: no Save (CLEAN-271). The caller disables the fields. */
  readOnly?: boolean;
  submitLabel?: string;
}>();

const emit = defineEmits<{
  submit: [values: ICreateMcpServerData];
  cancel: [];
}>();

const isEdit = computed(() => !!props.initialValues);
const isBuiltIn = computed(() => props.initialValues?.builtIn ?? false);

// A stored credential is write-only (CLEAN-275): the field is never filled
// with it. Left empty it keeps the stored one, typed into it replaces it, and
// "Remove credential" clears it on save.
const authValueSet = computed(() => props.initialValues?.authValueSet ?? false);
const removeCredential = ref(false);
const needsCredential = computed(
  () => form.authType !== 'none' && form.authType !== 'oauth',
);

function authValueToSend(): string | null | undefined {
  // A type that takes no credential leaves none behind.
  if (!needsCredential.value) return authValueSet.value ? null : undefined;
  const typed = form.authValue.trim();
  if (typed) return typed;
  if (removeCredential.value && authValueSet.value) return null;
  return isEdit.value ? undefined : null;
}

const form = reactive<{
  name: string;
  description: string;
  url: string;
  transport: McpServerTransportTypes;
  authType: McpServerAuthTypes;
  authValue: string;
  enabled: boolean;
}>({
  name: props.initialValues?.name ?? '',
  description: props.initialValues?.description ?? '',
  url: props.initialValues?.url ?? '',
  transport: props.initialValues?.transport ?? 'streamableHttp',
  authType: props.initialValues?.authType ?? 'none',
  authValue: '',
  enabled: props.initialValues?.enabled ?? true,
});

const errors = reactive<Partial<Record<'name' | 'url', string>>>({});

function validate(): boolean {
  errors.name = form.name.trim() ? undefined : 'Name is required';
  errors.url = form.url.trim() ? undefined : 'URL is required';
  return !errors.name && !errors.url;
}

function onSubmit() {
  if (!validate()) return;
  emit('submit', {
    name: form.name.trim(),
    description: form.description.trim() || null,
    url: form.url.trim(),
    transport: form.transport,
    authType: form.authType,
    authValue: authValueToSend(),
    enabled: form.enabled,
  });
}
</script>

<template>
  <form class="flex flex-col gap-6" @submit.prevent="onSubmit">
    <Card>
      <CardHeader>
        <CardTitle>Connection</CardTitle>
        <CardDescription>
          Where the runtime connects and how it authenticates. Use
          <code>${RANCH_API_TOKEN}</code> as the auth value to substitute the agent's
          service token at runtime.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-2xl gap-4">
        <div class="grid gap-2">
          <Label for="mcp-name">Name</Label>
          <Input
            id="mcp-name"
            v-model="form.name"
            placeholder="GitHub MCP"
            :disabled="submitting || isBuiltIn"
            :aria-invalid="!!errors.name"
          />
          <p v-if="isBuiltIn" class="text-xs text-muted-foreground">
            Built-in entry — name is locked.
          </p>
          <p v-if="errors.name" class="text-xs text-destructive">{{ errors.name }}</p>
        </div>

        <div class="grid gap-2">
          <Label for="mcp-description">Description</Label>
          <Input
            id="mcp-description"
            v-model="form.description"
            placeholder="What this server provides"
            :disabled="submitting"
          />
        </div>

        <div class="grid gap-2">
          <Label for="mcp-url">URL</Label>
          <Input
            id="mcp-url"
            v-model="form.url"
            placeholder="https://example.com/mcp"
            :disabled="submitting || isBuiltIn"
            :aria-invalid="!!errors.url"
          />
          <p v-if="isBuiltIn" class="text-xs text-muted-foreground">
            Built-in entry — URL is locked (managed by the API itself).
          </p>
          <p v-else class="text-xs text-muted-foreground">
            A public <code>https</code> address. A server inside your own network is accepted once the Owner lists its host under
            <NuxtLink to="/settings/internal-hosts" class="font-medium underline underline-offset-2 hover:text-foreground">Settings &rarr; Internal hosts</NuxtLink>.
          </p>
          <p v-if="errors.url" class="text-xs text-destructive">{{ errors.url }}</p>
        </div>

        <div class="grid gap-2">
          <Label for="mcp-transport">Transport</Label>
          <Select v-model="form.transport" :disabled="submitting || isBuiltIn">
            <SelectTrigger id="mcp-transport">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="streamableHttp">Streamable HTTP (preferred)</SelectItem>
              <SelectItem value="sse">SSE (legacy)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Auth</CardTitle>
        <CardDescription>
          How the runtime authenticates. Bearer puts the value in the
          <code>Authorization</code> header.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-2xl gap-4">
        <div class="grid gap-2">
          <Label for="mcp-authType">Auth type</Label>
          <Select v-model="form.authType" :disabled="submitting || isBuiltIn">
            <SelectTrigger id="mcp-authType">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              <SelectItem value="bearer">Bearer token</SelectItem>
              <SelectItem value="header">Custom header</SelectItem>
              <SelectItem value="oauth">OAuth (connect from the chat)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <!-- OAuth stores no credential here: the person logs in at the
             provider from a chat, and the token lands on the agent (CLEAN-75). -->
        <p v-if="form.authType === 'oauth'" class="text-xs text-muted-foreground">
          No credential to enter. Each agent connects through the chat: it offers a
          <code>«name»__connect</code> tool that hands the person a login link, or an operator
          runs <code>start_mcp_oauth</code> from the Rancher chat. The provider must publish
          OAuth metadata at <code>/.well-known/oauth-authorization-server</code>.
        </p>

        <div v-if="needsCredential" class="grid gap-2">
          <div class="flex items-center justify-between gap-2">
            <Label for="mcp-authValue">
              {{ form.authType === 'bearer' ? 'Token' : 'Header (Header-Name: value)' }}
            </Label>
            <SecretState v-if="isEdit" :set="authValueSet && !removeCredential" />
          </div>
          <!-- The colon form is what the runtime parses (mcp.gateway.ts
               buildAuthHeaders) and what the API DTO documents; the JSON
               spelling this label used to show was never read by the agent. -->
          <Input
            id="mcp-authValue"
            v-model="form.authValue"
            :placeholder="
              isEdit && authValueSet && !removeCredential
                ? 'Set · replace'
                : isEdit
                  ? 'Not set'
                  : form.authType === 'bearer'
                    ? '${RANCH_API_TOKEN}  or  ghp_...'
                    : 'X-Token: ...'
            "
            type="password"
            autocomplete="new-password"
            data-secret-field="authValue"
            :disabled="submitting || isBuiltIn"
          />
          <div
            v-if="isEdit && authValueSet && !isBuiltIn && !readOnly"
            class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
          >
            <template v-if="removeCredential">
              <span data-secret-removal="pending">The stored credential is removed on save.</span>
              <Button type="button" variant="link" size="sm" class="h-auto p-0 text-xs" @click="removeCredential = false">
                Keep it
              </Button>
            </template>
            <template v-else>
              <span>Leave empty to keep the stored credential; a new one replaces it.</span>
              <Button
                type="button"
                variant="link"
                size="sm"
                class="h-auto p-0 text-xs text-destructive"
                data-action="remove-secret"
                :disabled="submitting"
                @click="removeCredential = true; form.authValue = ''"
              >
                Remove credential
              </Button>
            </template>
          </div>
          <p class="text-xs text-muted-foreground">
            Use <code>${RANCH_API_TOKEN}</code> to inject the agent's service token at runtime.
          </p>
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Enabled</CardTitle>
        <CardDescription>
          When off, agents skip this server even if their template attaches it.
          Useful to globally pause a flaky MCP without detaching everywhere.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-2xl gap-2">
        <label for="mcp-enabled" class="flex items-start gap-3 text-sm">
          <Checkbox
            id="mcp-enabled"
            :model-value="form.enabled"
            :disabled="submitting"
            @update:model-value="(v: boolean | 'indeterminate') => (form.enabled = v === true)"
          />
          <span>
            <span class="font-medium">Enabled</span>
            <span class="block text-xs text-muted-foreground">
              Built-in servers respect this flag too — disable to globally turn off the Ranch MCP.
            </span>
          </span>
        </label>
      </CardContent>
    </Card>

    <div v-if="!readOnly" class="flex items-center gap-3">
      <Button type="submit" :disabled="submitting">
        {{ submitting ? 'Saving…' : (submitLabel ?? (isEdit ? 'Save changes' : 'Create MCP server')) }}
      </Button>
      <Button type="button" variant="ghost" @click="emit('cancel')">Cancel</Button>
    </div>
  </form>
</template>
