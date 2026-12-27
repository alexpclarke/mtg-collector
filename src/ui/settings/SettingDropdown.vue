<script setup lang="ts" generic="T extends string">
import type { DropdownSetting } from "../../domain/settings/DropdownSetting.ts";
import SettingInfo from "./SettingInfo.vue";

defineProps<{
  setting: DropdownSetting<T>;
  modelValue: T;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: T];
}>();

function updateValue(event: Event) {
  if (event.currentTarget instanceof HTMLSelectElement) {
    emit("update:modelValue", event.currentTarget.value as T);
  }
}
</script>

<template>
  <div class="cds--form-item cds--select">
    <div class="setting-label-row">
      <label class="cds--label" :for="setting.id">{{ setting.label }}</label>
      <SettingInfo :setting-id="setting.id" :label="setting.label" :text="setting.tooltipText" />
    </div>
    <div class="cds--select-input__wrapper">
      <select
        :id="setting.id"
        class="cds--select-input cds--select-input--md"
        :value="modelValue"
        @change="updateValue"
      >
        <option v-for="option in setting.options" :key="String(option.value)" :value="option.value">
          {{ option.label }}
        </option>
      </select>
      <svg
        class="cds--select__arrow"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M12 5 8 9 4 5 3 6l5 5 5-5z" />
      </svg>
    </div>
  </div>
</template>
