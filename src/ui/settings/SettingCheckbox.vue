<script setup lang="ts">
import type { CheckboxSetting } from "../../domain/settings/CheckboxSetting.ts";
import SettingInfo from "./SettingInfo.vue";

defineProps<{
  setting: CheckboxSetting;
  modelValue: boolean;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: boolean];
}>();

function updateValue(event: Event) {
  if (event.currentTarget instanceof HTMLInputElement) {
    emit("update:modelValue", event.currentTarget.checked);
  }
}
</script>

<template>
  <div class="cds--form-item cds--checkbox-wrapper setting-checkbox-item">
    <input
      :id="setting.id"
      class="cds--checkbox"
      type="checkbox"
      :checked="modelValue"
      @change="updateValue"
    />
    <label class="cds--checkbox-label" :for="setting.id">
      <span class="cds--checkbox-label-text">{{ setting.label }}</span>
    </label>
    <SettingInfo :setting-id="setting.id" :label="setting.label" :text="setting.tooltipText" />
  </div>
</template>
