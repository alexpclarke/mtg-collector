<script setup lang="ts">
import type { TextSetting } from "../../domain/settings/TextSetting.ts";
import SettingInfo from "./SettingInfo.vue";

defineProps<{
  setting: TextSetting;
  modelValue: string;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: string];
}>();

function updateValue(event: Event) {
  if (event.currentTarget instanceof HTMLInputElement) {
    emit("update:modelValue", event.currentTarget.value);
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
      type="text"
      :placeholder="setting.placeholder"
      :value="modelValue"
      @input="updateValue"
    />
  </div>
</template>
