<script setup lang="ts">
// Imported by name: in a file called Table.vue a bare <Table> is this
// component itself, not the theme's.
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#theme/components/ui/table';

/**
 * The placeholder of a table that is on its way (RANCH-40). It is the real
 * table with the real column headings and grey bars for cells, so the page
 * does not move when the rows arrive and the operator can see what is coming.
 */
const props = withDefaults(
  defineProps<{
    /** The headings of the table this stands in for, in order. '' for a column without one. */
    columns: string[];
    rows?: number;
  }>(),
  { rows: 5 },
);

// Bar widths by column, so a row does not read as a set of equal blocks.
const WIDTHS = ['w-36', 'w-24', 'w-20', 'w-28', 'w-16', 'w-24', 'w-14'];
const width = (column: number): string => {
  if (column === props.columns.length - 1 && props.columns.length > 2) return 'ml-auto w-14';
  return WIDTHS[column % WIDTHS.length];
};
</script>

<template>
  <div role="status" aria-busy="true" data-load-state="loading">
    <span class="sr-only">Loading</span>
    <Table aria-hidden="true">
      <TableHeader>
        <TableRow class="hover:bg-transparent">
          <TableHead
            v-for="(heading, i) in columns"
            :key="i"
            :class="i === columns.length - 1 && columns.length > 2 ? 'text-right' : undefined"
          >
            {{ heading }}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="row in rows" :key="row" class="hover:bg-transparent">
          <TableCell v-for="(_, i) in columns" :key="i">
            <Skeleton class="h-4" :class="width(i)" />
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>
</template>
