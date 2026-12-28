<script setup lang="ts">
import { computed, ref } from "vue";

const props = defineProps<{
  settingId: string;
  label: string;
  text: string;
}>();

const trigger = ref<HTMLButtonElement | null>(null);
const isHovered = ref(false);
const isFocused = ref(false);
const isDismissed = ref(false);
const alignment = ref<"top-start" | "top-end">("top-start");
const tooltipMaxWidth = ref("18rem");

const isOpen = computed(() => !isDismissed.value && (isHovered.value || isFocused.value));
const tooltipId = computed(() => `${props.settingId}-tooltip`);

function updateAlignment() {
  const bounds = trigger.value?.getBoundingClientRect();
  if (bounds) {
    const spaceOnRight = window.innerWidth - bounds.left - 16;
    const spaceOnLeft = bounds.right - 16;
    if (spaceOnRight >= 288) {
      alignment.value = "top-start";
      tooltipMaxWidth.value = "18rem";
    } else if (spaceOnLeft >= 288) {
      alignment.value = "top-end";
      tooltipMaxWidth.value = "18rem";
    } else if (spaceOnRight >= spaceOnLeft) {
      alignment.value = "top-start";
      tooltipMaxWidth.value = `${spaceOnRight}px`;
    } else {
      alignment.value = "top-end";
      tooltipMaxWidth.value = `${spaceOnLeft}px`;
    }
  }
}

function onMouseEnter() {
  isHovered.value = true;
  isDismissed.value = false;
  updateAlignment();
}

function onMouseLeave() {
  isHovered.value = false;
}

function onFocus() {
  isFocused.value = true;
  isDismissed.value = false;
  updateAlignment();
}

function onBlur() {
  isFocused.value = false;
  isDismissed.value = false;
}

function dismissOnEscape() {
  isDismissed.value = true;
}
</script>

<template>
  <div
    class="setting-info cds--popover-container cds--tooltip cds--icon-tooltip cds--popover--caret cds--popover--high-contrast"
    :class="[`cds--popover--${alignment}`, { 'cds--popover--open': isOpen }]"
    :style="{ '--setting-tooltip-max-width': tooltipMaxWidth }"
    @mouseenter="onMouseEnter"
    @mouseleave="onMouseLeave"
  >
    <div class="cds--tooltip-trigger__wrapper">
      <button
        ref="trigger"
        class="setting-info-trigger cds--tooltip__trigger"
        type="button"
        :aria-label="`More information about ${label}`"
        :aria-describedby="tooltipId"
        @focus="onFocus"
        @blur="onBlur"
        @keydown.esc.prevent.stop="dismissOnEscape"
      >
        <span aria-hidden="true">i</span>
      </button>
    </div>
    <div class="cds--popover">
      <div
        :id="tooltipId"
        class="cds--popover-content cds--tooltip-content"
        role="tooltip"
        :aria-hidden="!isOpen"
      >
        {{ text }}
      </div>
      <div class="cds--popover-caret" aria-hidden="true" />
    </div>
  </div>
</template>
