<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import "@carbon/web-components/es/components/toggle-tip/toggletip.js";
import { listenForOptionHelpEscape } from "./dom.ts";

defineProps<{
  id: string;
  label: string;
  text: string;
}>();

const tip = ref<(HTMLElement & { open: boolean }) | null>(null);
const open = ref(false);
const alignment = ref<"top-end" | "bottom-end">("top-end");
let hovered = false;
let pinned = false;
let dismissed = false;
let stopListening: (() => void) | undefined;

onMounted(() => {
  if (tip.value) {
    stopListening = listenForOptionHelpEscape(tip.value.ownerDocument, () => open.value, dismiss);
  }
});

onUnmounted(() => stopListening?.());

function setOpen(value: boolean) {
  open.value = value;
  if (tip.value) tip.value.open = value;
}

function positionTip() {
  if (tip.value) {
    alignment.value = tip.value.getBoundingClientRect().top < 160 ? "bottom-end" : "top-end";
  }
}

function onPointerEnter(event: PointerEvent) {
  if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
  hovered = true;
  if (!dismissed) {
    positionTip();
    setOpen(true);
  }
}

function onPointerLeave(event: PointerEvent) {
  if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
  hovered = false;
  dismissed = false;
  if (!pinned) setOpen(false);
}

function onClick(event: MouseEvent) {
  if (event.target !== tip.value) return;
  pinned = !pinned;
  dismissed = !pinned;
  positionTip();
  setOpen(pinned);
}

function onFocusOut() {
  pinned = false;
  dismissed = false;
  if (!hovered) setOpen(false);
}

function dismiss() {
  pinned = false;
  dismissed = true;
  setOpen(false);
}
</script>

<template>
  <cds-toggletip
    :id="id"
    ref="tip"
    class="option-help"
    :alignment="alignment"
    :button-label="label"
    :open="open"
    @pointerenter="onPointerEnter"
    @pointerleave="onPointerLeave"
    @click="onClick"
    @focusout="onFocusOut"
  >
    <p slot="body-text">{{ text }}</p>
  </cds-toggletip>
</template>
