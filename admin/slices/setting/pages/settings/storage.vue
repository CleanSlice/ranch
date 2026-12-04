<script setup lang="ts">
import { STORAGE_FIELDS } from '#setting/utils/storageFields';

// The fields and the values of the bundled local storage are one list,
// shared with the storage step of first-run setup (RANCH-31). Nothing is
// pre-filled: a setting that is not stored shows as "Not set", and the
// bundled values are an explicit action ("Use localhost values") that fills
// the form and saves nothing until Save. For AWS, type over and save.
const fields = STORAGE_FIELDS.map((field) => ({
  group: field.group,
  name: field.name,
  label: field.label,
  // A secret since CLEAN-275: written, never read back.
  type: field.secret ? ('password' as const) : undefined,
  default: field.bundled,
}));
</script>

<template>
  <SettingForm
    title="S3 persistence (MinIO / AWS S3)"
    description="If bucket is set, runtime syncs .agent/ to S3 on shutdown and restores on boot. Two endpoints because in dev MinIO is reachable from the host as http://localhost:9000 (used by API) but from k3d pods only as http://cleanslice-ranch-minio-1:9000 (used by agents). For AWS leave both blank. Per-agent prefix is computed as agents/{agent-id}."
    :fields="fields"
    setup-step="storage"
  />
</template>
