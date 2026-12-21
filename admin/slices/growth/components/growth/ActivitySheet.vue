<script setup lang="ts">
import { toast } from 'vue-sonner';
import type { GrowthActivityViewDto, GrowthChannel } from '#api/data';
import { Button } from '#theme/components/ui/button';
import { Input } from '#theme/components/ui/input';
import { Label } from '#theme/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '#theme/components/ui/sheet';
import { Textarea } from '#theme/components/ui/textarea';
import { CHANNEL_LABELS, CHANNELS } from '#growth/utils/channels';

const props = defineProps<{ activity: GrowthActivityViewDto | null; today: string }>();
const open = defineModel<boolean>('open', { default: false });
const store = useGrowthStore();

const form = reactive({ date: '', channel: 'other' as GrowthChannel, link: '', note: '' });
const saving = ref(false);
const tried = ref(false);

watch(open, (isOpen) => {
  if (!isOpen) return;
  tried.value = false;
  Object.assign(form, {
    date: props.activity?.date ?? props.today,
    channel: props.activity?.channel ?? ('other' as GrowthChannel),
    link: props.activity?.link ?? '',
    note: props.activity?.note ?? '',
  });
});

const linkProblem = computed(() => {
  const link = form.link.trim();
  if (!link) return null;
  try {
    return ['http:', 'https:'].includes(new URL(link).protocol) ? null : 'A link starts with http:// or https://.';
  } catch {
    return 'A link starts with http:// or https://.';
  }
});

async function save() {
  tried.value = true;
  if (linkProblem.value || !/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return;
  saving.value = true;
  const body = { date: form.date, channel: form.channel, link: form.link.trim() || null, note: form.note.trim() };
  try {
    if (props.activity) await store.updateActivity(props.activity.id, body);
    else await store.addActivity(body);
    open.value = false;
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent side="right" class="w-full overflow-y-auto sm:max-w-md">
      <SheetHeader>
        <SheetTitle>{{ activity ? 'Edit activity' : 'Log activity' }}</SheetTitle>
        <SheetDescription>A future date is a planned activity, drawn hollow on the chart.</SheetDescription>
      </SheetHeader>
      <form class="grid gap-4 px-4" novalidate @submit.prevent="save">
        <div class="grid gap-1.5">
          <Label for="activity-date">Date</Label>
          <Input id="activity-date" v-model="form.date" type="date" />
        </div>
        <div class="grid gap-1.5">
          <Label for="activity-channel">Channel</Label>
          <select id="activity-channel" v-model="form.channel" class="border-input bg-background h-9 rounded-md border px-3 text-sm">
            <option v-for="c in CHANNELS" :key="c" :value="c">{{ CHANNEL_LABELS[c] }}</option>
          </select>
        </div>
        <div class="grid gap-1.5">
          <Label for="activity-link">Link (optional)</Label>
          <Input id="activity-link" v-model="form.link" type="url" placeholder="https://" />
          <p v-if="tried && linkProblem" class="text-destructive text-xs" role="alert">{{ linkProblem }}</p>
        </div>
        <div class="grid gap-1.5">
          <Label for="activity-note">Note</Label>
          <Textarea id="activity-note" v-model="form.note" maxlength="300" rows="3" />
        </div>
        <Button type="submit" :disabled="saving">{{ activity ? 'Save' : 'Add to chart' }}</Button>
      </form>
    </SheetContent>
  </Sheet>
</template>
