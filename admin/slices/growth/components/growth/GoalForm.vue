<script setup lang="ts">
import { toast } from 'vue-sonner';
import type { GrowthGoalViewDto } from '#api/data';
import { Button } from '#theme/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#theme/components/ui/card';
import { Input } from '#theme/components/ui/input';
import { Label } from '#theme/components/ui/label';
import { goalProblems, timeZoneOptions, type IGoalForm } from '#growth/utils/goal';
import { localTimeZone } from '#common/utils/format';

const props = defineProps<{ goal?: GrowthGoalViewDto | null; bare?: boolean }>();
const emit = defineEmits<{ saved: [] }>();

const store = useGrowthStore();
const zones = timeZoneOptions();
const form = reactive<IGoalForm>({
  startDate: props.goal?.startDate ?? '',
  endDate: props.goal?.endDate ?? '',
  target: props.goal?.target ?? null,
  timeZone: props.goal?.timeZone ?? localTimeZone(),
});
const tried = ref(false);
const saving = ref(false);
const problems = computed(() => goalProblems(form, zones));

async function save() {
  tried.value = true;
  if (problems.value.length) return;
  saving.value = true;
  try {
    await store.saveGoal({ ...form, target: form.target as number });
    toast.success('Goal saved');
    emit('saved');
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <component :is="bare ? 'div' : Card">
    <CardHeader v-if="!bare">
      <CardTitle>Set the stars goal</CardTitle>
      <CardDescription>
        New GitHub stars to reach by a date. Weeks run Monday to Sunday in the goal's time zone.
      </CardDescription>
    </CardHeader>
    <component :is="bare ? 'div' : CardContent">
      <form class="grid gap-4 sm:grid-cols-2" novalidate @submit.prevent="save">
        <div class="grid gap-1.5">
          <Label for="growth-start">Start</Label>
          <Input id="growth-start" v-model="form.startDate" type="date" />
        </div>
        <div class="grid gap-1.5">
          <Label for="growth-end">End</Label>
          <Input id="growth-end" v-model="form.endDate" type="date" />
        </div>
        <div class="grid gap-1.5">
          <Label for="growth-target">New stars</Label>
          <Input
            id="growth-target"
            :model-value="form.target ?? undefined"
            type="number"
            min="1"
            step="1"
            @update:model-value="form.target = $event === '' ? null : Number($event)"
          />
        </div>
        <div class="grid gap-1.5">
          <Label for="growth-zone">Time zone</Label>
          <select
            id="growth-zone"
            v-model="form.timeZone"
            class="border-input bg-background h-9 rounded-md border px-3 text-sm"
          >
            <option v-for="zone in zones" :key="zone" :value="zone">{{ zone }}</option>
          </select>
        </div>
        <ul v-if="tried && problems.length" class="text-destructive text-sm sm:col-span-2" role="alert">
          <li v-for="problem in problems" :key="problem">{{ problem }}</li>
        </ul>
        <div class="sm:col-span-2">
          <Button type="submit" :disabled="saving">Save goal</Button>
        </div>
      </form>
    </component>
  </component>
</template>
