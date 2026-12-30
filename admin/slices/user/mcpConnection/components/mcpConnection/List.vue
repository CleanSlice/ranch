<script setup lang="ts">
import {
  maskedClientKey,
  isMcpConnectionExpired,
  type IMcpConnectionData,
} from '#mcpConnection/domain';
import { Button } from '#theme/components/ui/button';
import { Badge } from '#theme/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#theme/components/ui/table';
import { formatDateTime } from '#common/utils/format';

/**
 * Connections as rows (RANCH-121): the person's own, or everybody's when
 * `accountOf` is given, which adds the column that says whose each one is.
 * An expired row stays, marked, and offers Remove where a live one offers
 * Revoke: the request is the same, the word says what it still does.
 */
defineProps<{
  items: IMcpConnectionData[];
  /** The name to show for an account id; with it the Account column is drawn. */
  accountOf?: (userId: string) => string;
}>();

defineEmits<{
  (event: 'remove', item: IMcpConnectionData): void;
}>();

function formatDate(value: string | null): string {
  if (!value) return '—';
  return formatDateTime(value) || value;
}
</script>

<template>
  <div v-if="items.length">
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Label</TableHead>
          <TableHead v-if="accountOf">Account</TableHead>
          <TableHead>Key</TableHead>
          <TableHead>Created</TableHead>
          <TableHead>Last used</TableHead>
          <TableHead>Ends</TableHead>
          <TableHead class="text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow
          v-for="item in items"
          :key="item.id"
          :data-connection="item.id"
          :data-expired="isMcpConnectionExpired(item) ? '' : undefined"
        >
          <TableCell class="max-w-70 font-medium">
            <span class="block truncate" :title="item.label">{{ item.label }}</span>
            <!-- Signed in through the browser (RANCH-123): the same connection. -->
            <span
              v-if="item.kind === 'browser'"
              class="block truncate text-xs text-muted-foreground"
              data-via-browser
            >
              Signed in through the browser<template v-if="item.clientHost"> · {{ item.clientHost }}</template>
            </span>
          </TableCell>
          <TableCell v-if="accountOf" class="max-w-60 truncate text-muted-foreground">
            {{ accountOf(item.userId) }}
          </TableCell>
          <TableCell>
            <code class="text-xs text-muted-foreground">{{ maskedClientKey(item.prefix) }}</code>
          </TableCell>
          <TableCell class="text-xs text-muted-foreground">
            {{ formatDate(item.createdAt) }}
          </TableCell>
          <TableCell class="text-xs text-muted-foreground">
            {{ item.lastUsedAt ? formatDate(item.lastUsedAt) : 'Never' }}
          </TableCell>
          <TableCell class="text-xs text-muted-foreground">
            <span class="flex flex-wrap items-center gap-2">
              {{ formatDate(item.expiresAt) }}
              <Badge v-if="isMcpConnectionExpired(item)" variant="outline">Expired</Badge>
            </span>
          </TableCell>
          <TableCell>
            <div class="flex justify-end">
              <Button
                size="sm"
                variant="ghost"
                class="text-destructive hover:text-destructive"
                @click="$emit('remove', item)"
              >
                {{ isMcpConnectionExpired(item) ? 'Remove' : 'Revoke' }}
              </Button>
            </div>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>

  <div
    v-else
    class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground"
  >
    <slot name="empty">No connections.</slot>
  </div>
</template>
