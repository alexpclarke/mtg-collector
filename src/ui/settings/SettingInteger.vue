<script setup lang="ts">
import type { IntegerSetting } from "../../domain/settings/IntegerSetting.ts";
import SettingInfo from "./SettingInfo.vue";

defineProps<{
  setting: IntegerSetting;
  modelValue: number;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: number];
  normalize: [settingId: string];
}>();

function updateValue(event: Event) {
  if (event.currentTarget instanceof HTMLInputElement) {
    emit("update:modelValue", Number(event.currentTarget.value));
  }
}
</script>

<template>
  <div class="cds--form-item cds--text-input-wrapper">
    <div class="setting-label-row">
      <label class="cds--label" :for="setting.id">{{ setting.label }}</label>
      <SettingInfo :setting-id="setting.id" :label="setting.label" :text="setting.tooltipText" />
    </div>
    <input
      :id="setting.id"
      class="cds--text-input"
      type="number"
      :min="setting.min"
      :max="setting.max ?? undefined"
      step="1"
      :value="modelValue"
      @input="updateValue"
      @blur="emit('normalize', setting.id)"
    />
  </div>
</template>
