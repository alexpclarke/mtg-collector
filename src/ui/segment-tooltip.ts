interface SegmentKey {
  boxIndex: number;
  segmentIndex: number;
}

type Interaction = "pointer" | "focus";

function sameSegment(first: SegmentKey | null, second: SegmentKey | null) {
  return Boolean(first && second && first.boxIndex === second.boxIndex && first.segmentIndex === second.segmentIndex);
}

export function createSegmentTooltipVisibility(close: () => void, delay = 120) {
  let active: SegmentKey | null = null;
  let pointer: SegmentKey | null = null;
  let focused: SegmentKey | null = null;
  let dismissed: SegmentKey | null = null;
  let tooltipHovered = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clearTimer() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function scheduleClose() {
    clearTimer();
    if (!active) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (active && !sameSegment(pointer, active) && !sameSegment(focused, active) && !tooltipHovered) {
        active = null;
        close();
      }
    }, delay);
  }

  function reset() {
    clearTimer();
    active = pointer = focused = dismissed = null;
    tooltipHovered = false;
  }

  return {
    enter(segment: SegmentKey, interaction: Interaction) {
      clearTimer();
      if (interaction === "pointer") pointer = segment;
      else focused = segment;
      if (sameSegment(dismissed, segment)) return false;
      if (!sameSegment(active, segment)) {
        dismissed = null;
        active = segment;
      }
      return true;
    },
    leave(segment: SegmentKey, interaction: Interaction) {
      if (interaction === "pointer" && sameSegment(pointer, segment)) pointer = null;
      if (interaction === "focus" && sameSegment(focused, segment)) focused = null;
      if (sameSegment(dismissed, segment)) dismissed = null;
      scheduleClose();
    },
    enterTooltip() {
      tooltipHovered = true;
      clearTimer();
    },
    leaveTooltip() {
      tooltipHovered = false;
      scheduleClose();
    },
    dismiss() {
      if (!active) return;
      dismissed = active;
      active = null;
      tooltipHovered = false;
      clearTimer();
      close();
    },
    reset,
  };
}
