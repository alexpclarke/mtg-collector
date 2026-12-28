// Vue ref management helpers for the run lifecycle in main.ts.
// Extracted here so the reset/failure logic stays out of the orchestration
// function and can be tested or reused independently.

// Clears transient selections and, unless preserving a previous plan, resets
// output-related Vue refs to their empty initial state.
export function resetRunOutputRefs(refs, { preserveOutput = false } = {}) {
  if (!preserveOutput) {
    refs.boxes.value = [];
    refs.missingEditionList.value = [];
    refs.missingEditionTotal.value = 0;
  }
  refs.selectedBoxIndex.value = null;
  refs.selectedSetInfo.value = null;
  refs.hoveredSegment.value = null;
}

export function canNavigateWorkflowStep(step, hasFile, hasPlan) {
  if (step === 1) return true;
  if (step === 2) return hasFile;
  return step === 3 && hasPlan;
}

export function createInventoryMatchCache<Result>() {
  let current: { key: string; resolveScryfall: boolean; promise: Promise<Result> } | null = null;

  return {
    clear() {
      current = null;
    },
    get(key: string, resolveScryfall: boolean, match: () => Promise<Result>): Promise<Result> {
      if (current?.key === key && current.resolveScryfall === resolveScryfall) return current.promise;

      const entry = {
        key,
        resolveScryfall,
        promise: match().catch((error: unknown) => {
          if (current === entry) current = null;
          throw error;
        }),
      };
      current = entry;
      return entry.promise;
    },
  };
}

export function workflowStepState(step, currentStep, hasFile, hasPlan) {
  if (step === currentStep) return "current";
  if ((step === 1 && hasFile) || (step > 1 && hasPlan)) return "complete";
  return "incomplete";
}

// Normalises any thrown value (Error object, string, etc.) to a plain message
// string suitable for display in the UI error banner.
export function toErrorMessage(errorLike) {
  return errorLike?.message || String(errorLike);
}

export function toRunErrorMessage(errorLike) {
  const message = toErrorMessage(errorLike);
  if (/^(failed to fetch|fetch failed|networkerror\b)/i.test(message)) {
    return "Could not load the Scryfall data. Check your connection and try again.";
  }
  return message;
}

// Clears transient selections and writes the error message when a run() throws.
// Previous output can be retained when a rebuild fails.
export function applyRunFailure(refs, errorLike, { preserveOutput = false } = {}) {
  resetRunOutputRefs(refs, { preserveOutput });
  refs.error.value = toRunErrorMessage(errorLike);
}
