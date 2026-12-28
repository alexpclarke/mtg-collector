// Vue application entry point and orchestration layer.
// Owns all reactive state, user event handlers, and the run() pipeline.
// Pure logic lives in domain/ and services/; pure UI utilities live in ui/.
// This file intentionally contains no business logic — it only wires together
// the imported modules and exposes the resulting state/methods to the template.
// @ts-nocheck
import { createApp, ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from "vue";
import "./ui/styles.scss";
import "@carbon/web-components/es/components/checkbox/checkbox.js";
import "@carbon/web-components/es/components/notification/inline-notification.js";
import "@carbon/web-components/es/components/number-input/number-input.js";
import "@carbon/web-components/es/components/progress-indicator/progress-indicator.js";
import "@carbon/web-components/es/components/progress-indicator/progress-step.js";
import "@carbon/web-components/es/components/select/select.js";
import "@carbon/web-components/es/components/select/select-item.js";
import "@carbon/web-components/es/components/skip-to-content/index.js";
import "@carbon/web-components/es/components/tile/tile.js";
import { resetRunOutputRefs, applyRunFailure, canNavigateWorkflowStep, workflowStepState, createInventoryMatchCache, createUploadMatching } from "./ui/run-state.ts";
import type { UploadMatchingState } from "./ui/run-state.ts";
import { loadScryfallSets, fetchScryfallDataTimestamp, resolveCardsByIdentifier, applyResolutionToInventoryRows, buildScryfallCardUrl } from "./services/scryfall.ts";
import { FOREIGN_BOX_LABEL } from "./domain/constants.ts";
import "./ui/theme.ts";
import { groupMatchedInventory, matchInventory } from "./domain/inventory.ts";
import type { InventoryMatchingResult } from "./domain/inventory.ts";
import { languageAbbreviation, formatSetCode, packSetsIntoBoxes, isForeignBoxLabel, formatForeignCodes, foreignCardsBySet } from "./domain/parsing.ts";
import { Language } from "./domain/language.ts";
import { colorForIndex } from "./ui/colors.ts";
import { getTooltipPosition, cardsForBox, boxModalColumns, cardRowKey } from "./ui/layout.ts";
import { listenForEscape, openExternalLink, trapModalFocus } from "./ui/dom.ts";
import { createSegmentTooltipVisibility } from "./ui/segment-tooltip.ts";
import OptionHelp from "./ui/OptionHelp.vue";

const app = createApp({
  components: { OptionHelp },
  setup() {
    const currentStep = ref(1);
    const file = ref(null);
    const loading = ref(false);
    const uploadMatchState = ref<UploadMatchingState<InventoryMatchingResult>>({ status: "idle" });
    const error = ref("");
    const statusMessage = ref("");
    const isFileDragOver = ref(false);
    const boxes = ref([]);
    const activePlanHasOnlyUnmatched = ref(false);
    const hoveredSegment = ref(null);
    const hoverPosition = ref({ x: 0, y: 0 });
    const segmentTooltip = createSegmentTooltipVisibility(() => { hoveredSegment.value = null; });
    let stopSegmentEscape: (() => void) | undefined;
    onMounted(() => {
      stopSegmentEscape = listenForEscape(document, () => Boolean(hoveredSegment.value), () => segmentTooltip.dismiss());
    });
    onUnmounted(() => {
      stopSegmentEscape?.();
      segmentTooltip.reset();
      void uploadMatching.select(null);
    });
    const selectedBoxIndex = ref(null);
    const selectedSetInfo = ref(null);
    const dataTimestamp = ref("");

    // Fetch the data timestamp eagerly on page load via a HEAD request so it
    // is visible immediately, without waiting for the user to run packing.
    fetchScryfallDataTimestamp().then((raw) => {
      if (raw) {
        const date = new Date(raw);
        dataTimestamp.value = date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
          + " " + date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      }
    });
    const defaultSettings = {
      "start-at-1993": true,
      "packing-strategy": "optimized",
      "box-capacity": 1100,
      "separate-foreign": true,
      "native-language": Language.English.name,
    };
    const settingIds = Object.keys(defaultSettings);
    const settingRefs = reactive({ ...defaultSettings });
    const activeSettings = ref({ ...defaultSettings });
    const boxCapacityInput = ref(String(defaultSettings["box-capacity"]));
    const languageOptions = Language.getNames();
    const activeFile = ref(null);
    const optionDescriptions = {
      "start-at-1993": "Start the first box at 1993, or use your oldest year.",
      "packing-strategy": "Optimized uses the current box-filling algorithm; chronological packs sets by release date.",
      "box-capacity": "Minimum: 1 card. Default: 1100.",
      "separate-foreign": "When enabled, non-native cards go into dedicated Foreign boxes; otherwise, they stay with their sets.",
      "native-language": "When foreign cards are separated, cards in this language are considered native.",
    };

    // Returns a cheap identity string for a File object using its stable
    // metadata. Two File objects pointing at the same on-disk file produce the
    // same fingerprint even though they are different JS objects.
    function fileFingerprint(f) {
      return f ? `${f.name}|${f.size}|${f.lastModified}` : null;
    }

    const inventoryMatchCache = createInventoryMatchCache<InventoryMatchingResult>();
    const uploadMatching = createUploadMatching<File, InventoryMatchingResult>((input) => {
      const groupingOptions = {
        separateForeignLanguage: settingRefs["separate-foreign"],
        nativeLanguage: settingRefs["native-language"],
      };
      return inventoryMatchCache.get(fileFingerprint(input), () => matchInventory(input, groupingOptions, {
        loadSets: loadScryfallSets,
        resolveIdentifiers: resolveCardsByIdentifier,
        applyResolution: applyResolutionToInventoryRows,
      }));
    }, (state) => {
      uploadMatchState.value = state;
    });

    const reviewOpen = ref(true);
    const boxModalEl = ref(null);
    const setModalEl = ref(null);
    const stepHeading = ref(null);
    const runButton = ref(null);
    const fileInput = ref(null);
    let boxTrigger = null;
    let setTrigger = null;
    const workflowSteps = [
      { number: 1, label: "Upload" },
      { number: 2, label: "Options" },
      { number: 3, label: "Output" },
    ];

    // ── Computed ──────────────────────────────────────────────────────────────

    // Total number of packed boxes — displayed in the results summary.
    const boxCount = computed(() => boxes.value.length);
    const hasPlan = computed(() => Boolean(activeFile.value));
    const hasCurrentPlan = computed(() => {
      if (!hasPlan.value || fileFingerprint(file.value) !== fileFingerprint(activeFile.value)) return false;
      return settingIds.every((settingId) => settingRefs[settingId] === activeSettings.value[settingId]);
    });
    const hasStalePlan = computed(() => hasPlan.value && !hasCurrentPlan.value);
    watch(hasStalePlan, (stale) => {
      if (stale) statusMessage.value = "";
    });
    // True when all preconditions for running are met: a file is selected,
    // the box capacity is valid, and the current file+settings differ from
    // what already produced the displayed output.
    const canRun = computed(() => {
      const capacity = Number(settingRefs["box-capacity"]);
      if (!file.value || uploadMatchState.value.status !== "ready" || !Number.isFinite(capacity) || capacity < 1) return false;
      return !hasCurrentPlan.value;
    });

    const uploadHint = computed(() => {
      if (uploadMatchState.value.status === "loading") return "Matching cards with Scryfall...";
      if (uploadMatchState.value.status === "ready") return "Matching complete. Ready to continue.";
      if (uploadMatchState.value.status === "error") return "Matching failed. Retry or choose another file.";
      return "or choose a file from your computer";
    });

    const uploadReview = computed(() => {
      if (uploadMatchState.value.status !== "ready") return null;
      return groupMatchedInventory(uploadMatchState.value.result, {
        separateForeignLanguage: settingRefs["separate-foreign"],
        nativeLanguage: settingRefs["native-language"],
      });
    });

    function normalizeBoxCapacity() {
      const capacity = Number(settingRefs["box-capacity"]);
      settingRefs["box-capacity"] = Number.isFinite(capacity) ? Math.max(1, Math.trunc(capacity)) : 1;
      boxCapacityInput.value = String(settingRefs["box-capacity"]);
    }

    function onBoxCapacityInput(event) {
      const value = String(event.detail.value);
      boxCapacityInput.value = value;
      const capacity = Number(value);
      settingRefs["box-capacity"] = value.trim() && Number.isFinite(capacity) ? capacity : 0;
    }

    function canNavigateToStep(step) {
      return canNavigateWorkflowStep(step, uploadMatchState.value.status === "ready", hasPlan.value);
    }

    function stepState(step) {
      return workflowStepState(step, currentStep.value, uploadMatchState.value.status === "ready", hasPlan.value);
    }

    function stepStatus(step) {
      const state = stepState(step);
      if (state === "current") return "Current step";
      if (state === "complete") return "Completed step";
      return "Not started";
    }

    async function focusStepHeading() {
      await nextTick();
      stepHeading.value?.focus();
    }

    async function navigateToStep(step) {
      if (loading.value || !canNavigateToStep(step)) return;
      if (currentStep.value !== step) {
        currentStep.value = step;
        await focusStepHeading();
      }
    }

    function onStepChange(event) {
      navigateToStep(event.detail.index + 1);
    }

    // ── File input handlers ───────────────────────────────────────────────────

    function selectFile(nextFile) {
      file.value = nextFile;
      error.value = "";
      reviewOpen.value = true;
      inventoryMatchCache.clear();
      void uploadMatching.select(nextFile);
    }

    function onFileChange(event) {
      selectFile(event.target.files?.[0] || null);
      if (event.target) event.target.value = "";
    }

    function onFileDragOver(event) {
      event.preventDefault();
      isFileDragOver.value = true;
    }

    function onFileDragLeave(event) {
      event.preventDefault();
      isFileDragOver.value = false;
    }

    function onFileDrop(event) {
      event.preventDefault();
      isFileDragOver.value = false;
      selectFile(event.dataTransfer?.files?.[0] || null);
      if (fileInput.value) fileInput.value.value = "";
    }

    async function clearFile() {
      selectFile(null);
      if (fileInput.value) fileInput.value.value = "";
      await nextTick();
      fileInput.value?.focus();
    }

    async function retryUploadMatching() {
      void uploadMatching.retry();
      await nextTick();
      fileInput.value?.focus();
    }

    // ── Segment hover handlers ────────────────────────────────────────────────

    // Records the hovered segment and updates the floating set-info tooltip position.
    function onSegmentEnter(boxIndex, segmentIndex, setInfo, event) {
      if (!segmentTooltip.enter({ boxIndex, segmentIndex }, event.type === "focus" ? "focus" : "pointer")) return;
      hoveredSegment.value = { boxIndex, segmentIndex, setInfo };
      if (event?.clientX != null && event?.clientY != null) {
        hoverPosition.value = getTooltipPosition(event.clientX, event.clientY);
        return;
      }
      const rect = event?.currentTarget?.getBoundingClientRect?.();
      if (rect) {
        hoverPosition.value = getTooltipPosition(rect.left + rect.width / 2, rect.top + rect.height / 2);
      }
    }

    function onSegmentMove(event) {
      if (!hoveredSegment.value) return;
      if (event?.clientX != null && event?.clientY != null) {
        hoverPosition.value = getTooltipPosition(event.clientX, event.clientY);
      }
    }

    function onSegmentLeave(boxIndex, segmentIndex, event) {
      segmentTooltip.leave({ boxIndex, segmentIndex }, event.type === "blur" ? "focus" : "pointer");
    }

    function isHoveredSegment(boxIndex, segmentIndex) {
      return Boolean(
        hoveredSegment.value &&
        hoveredSegment.value.boxIndex === boxIndex &&
        hoveredSegment.value.segmentIndex === segmentIndex
      );
    }

    function openSet(setInfo) {
      setTrigger = document.activeElement;
      segmentTooltip.reset();
      hoveredSegment.value = null;
      selectedSetInfo.value = setInfo;
    }

    watch(selectedBoxIndex, async (value, previous) => {
      await nextTick();
      if (value !== null) {
        boxTrigger = document.activeElement;
        boxModalEl.value?.focus();
      } else if (previous !== null && boxTrigger?.isConnected) {
        boxTrigger.focus();
      }
    });

    watch(selectedSetInfo, async (value, previous) => {
      await nextTick();
      if (value) {
        setModalEl.value?.focus();
      } else if (previous && setTrigger?.isConnected) {
        setTrigger.focus();
      }
    });

    // ── Run pipeline ──────────────────────────────────────────────────────────

    // Matches inventory before packing and writes the output to reactive refs.
    async function run() {
      error.value = "";
      statusMessage.value = "";
      if (!file.value) {
        error.value = "Choose a CSV file first.";
        return;
      }
      if (uploadMatchState.value.status !== "ready") {
        error.value = "Wait for inventory matching to finish before building a plan.";
        return;
      }
      if (!settingRefs["box-capacity"] || settingRefs["box-capacity"] <= 0) {
        error.value = "Box capacity must be a positive number.";
        return;
      }

      segmentTooltip.reset();
      resetRunOutputRefs({
        boxes,
        selectedBoxIndex,
        selectedSetInfo,
        hoveredSegment,
      }, { preserveOutput: true });

      loading.value = true;
      statusMessage.value = "Building packing plan.";
      try {
        const groupingOptions = {
          separateForeignLanguage: settingRefs["separate-foreign"],
          nativeLanguage: settingRefs["native-language"],
        };
        const matching = uploadMatchState.value.result;
        const parsed = groupMatchedInventory(matching, groupingOptions);
        const packed = packSetsIntoBoxes(parsed.packable, Number(settingRefs["box-capacity"]), {
          firstBoxStartYear: settingRefs["start-at-1993"] ? 1993 : null,
          packingStrategy: settingRefs["packing-strategy"],
          separateForeignLanguage: settingRefs["separate-foreign"],
          nativeLanguage: settingRefs["native-language"],
          mappings: matching.mappings,
        });

        let colorOffset = 0;
        for (const box of packed) {
          box.colorOffset = colorOffset;
          colorOffset += box.sets.length;
        }

        boxes.value = packed;
        selectedBoxIndex.value = null;
        activeFile.value = file.value;
        activeSettings.value = { ...settingRefs };
        activePlanHasOnlyUnmatched.value = parsed.matchedCount === 0 && parsed.unmatchedCount > 0;
        currentStep.value = 3;
        statusMessage.value = activePlanHasOnlyUnmatched.value
          ? "Packing plan ready. All cards were unmatched; no boxes were created."
          : "Packing plan ready.";
        await focusStepHeading();
      } catch (e) {
        statusMessage.value = "";
        console.error("Packing failed:", e);
        applyRunFailure(
          {
            boxes,
            selectedBoxIndex,
            selectedSetInfo,
            hoveredSegment,
            error,
          },
          e,
          { preserveOutput: true }
        );
      } finally {
        loading.value = false;
        if (error.value && currentStep.value === 2) {
          await nextTick();
          if (document.activeElement === document.body) runButton.value?.focus();
        }
      }
    }

    return {
      currentStep,
      activeFile,
      file,
      loading,
      uploadMatchState,
      uploadHint,
      uploadReview,
      error,
      statusMessage,
      isFileDragOver,
      boxes,
      activePlanHasOnlyUnmatched,
      boxCount,
      hasPlan,
      hasCurrentPlan,
      hasStalePlan,
      canRun,
      onFileChange,
      onFileDragOver,
      onFileDragLeave,
      onFileDrop,
      clearFile,
      retryUploadMatching,
      fileInput,
      settingRefs,
      activeSettings,
      boxCapacityInput,
      languageOptions,
      optionDescriptions,
      normalizeBoxCapacity,
      onBoxCapacityInput,
      onSegmentEnter,
      onSegmentMove,
      onSegmentLeave,
      onSegmentTooltipEnter: segmentTooltip.enterTooltip,
      onSegmentTooltipLeave: segmentTooltip.leaveTooltip,
      openSet,
      isHoveredSegment,
      cardsForBox,
      boxModalColumns,
      foreignCardsBySet,
      cardRowKey,
      openExternalLink,
      selectedBoxIndex,
      selectedSetInfo,
      canNavigateToStep,
      navigateToStep,
      onStepChange,
      stepState,
      stepStatus,
      stepHeading,
      runButton,
      workflowSteps,
      reviewOpen,
      boxModalEl,
      setModalEl,
      hoveredSegment,
      hoverPosition,
      trapModalFocus,
      run,
      colorForIndex,
      formatSetCode,
      isForeignBoxLabel,
      formatForeignCodes,
      languageAbbreviation,
      buildScryfallCardUrl,
      dataTimestamp,
      FOREIGN_BOX_LABEL,
    };
  },
  template: `
    <cds-skip-to-content href="#main-content">Skip to main content</cds-skip-to-content>
    <main class="app-shell">
      <div class="app-layout cds--css-grid cds--css-grid--full-width">
      <header class="app-header cds--css-grid-column cds--sm:col-span-4 cds--md:col-span-8 cds--lg:col-span-16">
        <div class="brand-lockup">
          <div class="brand-mark" aria-hidden="true">MTG</div>
          <div>
            <div class="brand-name">MTG Collector</div>
            <div class="brand-caption cds--type-label-01">COLLECTION WORKSPACE</div>
          </div>
        </div>
      </header>

      <section class="hero-intro cds--css-grid-column cds--sm:col-span-4 cds--md:col-span-8 cds--lg:col-span-16">
        <div>
          <p class="eyebrow cds--type-label-01">THE BOX PLANNER</p>
          <h1 class="hero-title">Give every set<br /><span>a place.</span></h1>
          <p class="hero-description cds--type-body-long-01">
            Turn your inventory into a thoughtful, set-by-set storage plan.
          </p>
        </div>
        <nav class="workflow-steps" aria-label="Packing steps">
          <cds-progress-indicator
            class="workflow-progress"
            :current-index="currentStep - 1"
            :onChange.prop="onStepChange"
          >
            <cds-progress-step
              v-for="step in workflowSteps"
              :key="step.number"
              :label="step.label"
              :state.attr="stepState(step.number)"
              :icon-label="stepStatus(step.number)"
              :aria-current="currentStep === step.number ? 'step' : undefined"
              :disabled="loading || !canNavigateToStep(step.number)"
            ></cds-progress-step>
          </cds-progress-indicator>
        </nav>
      </section>

      <div id="main-content" class="app-content cds--css-grid-column cds--sm:col-span-4 cds--md:col-span-8 cds--lg:col-span-16" tabindex="-1">
      <div class="cds--visually-hidden" role="status" aria-live="polite" aria-atomic="true">{{ statusMessage }}</div>
      <cds-inline-notification
        v-if="hasStalePlan"
        class="plan-warning"
        kind="warning"
        title="Previous packing plan available"
        :subtitle="currentStep === 3 ? 'This plan uses your previous file or settings. Rebuild to apply your current inputs.' : 'Your file or settings changed. View the previous plan, or rebuild it with your current inputs.'"
        status-icon-description="Warning"
        hide-close-button
      ></cds-inline-notification>
      <section v-if="currentStep === 1" class="workbench cds--tile top-box" aria-labelledby="inventory-heading">
        <div class="section-heading">
          <span class="section-index">01</span>
          <div>
            <h2 id="inventory-heading" ref="stepHeading" tabindex="-1" class="cds--type-productive-heading-03">Upload your inventory</h2>
            <p class="section-description cds--type-body-compact-01">Upload a CSV export to map your collection into storage boxes.</p>
          </div>
        </div>

        <div class="controls">
          <div class="cds--file controls-upload">
            <div class="cds--file-container cds--file-container--drop">
              <label
                class="cds--file__drop-container upload-dropzone"
                :class="{ 'cds--file__drop-container--drag-over': isFileDragOver, 'upload-dropzone--selected': file }"
                for="csv-upload"
                @dragover="onFileDragOver"
                @dragenter="onFileDragOver"
                @dragleave="onFileDragLeave"
                @drop="onFileDrop"
              >
                <span class="upload-mark" aria-hidden="true">{{ !file ? '+' : uploadMatchState.status === 'loading' ? '…' : uploadMatchState.status === 'error' ? '!' : '✓' }}</span>
                <span class="upload-copy" aria-live="polite" aria-atomic="true">
                  <span class="upload-title">{{ file ? file.name : 'Drop your CSV inventory here' }}</span>
                  <span class="upload-hint">{{ uploadHint }}</span>
                </span>
              </label>
              <input
                id="csv-upload"
                ref="fileInput"
                class="cds--file-input"
                type="file"
                accept=".csv,text/csv"
                @change="onFileChange"
              />
            </div>
            <button v-if="file" type="button" class="cds--btn cds--btn--ghost upload-clear" @click="clearFile">Remove file</button>
            <button v-if="uploadMatchState.status === 'error'" type="button" class="cds--btn cds--btn--ghost upload-clear" @click="retryUploadMatching">Retry matching</button>
          </div>
        </div>

        <cds-inline-notification
          v-if="uploadMatchState.status === 'error'"
          class="error"
          kind="error"
          title="Could not match inventory"
          :subtitle="uploadMatchState.message"
          status-icon-description="Error"
          hide-close-button
          role="alert"
        ></cds-inline-notification>

        <dl v-if="uploadReview" class="upload-counts">
          <div>
            <dt class="cds--type-label-01">Matched cards</dt>
            <dd class="cds--type-productive-heading-03">{{ uploadReview.matchedCount.toLocaleString() }}</dd>
          </div>
          <div>
            <dt class="cds--type-label-01">Unmatched cards</dt>
            <dd class="cds--type-productive-heading-03">{{ uploadReview.unmatchedCount.toLocaleString() }}</dd>
          </div>
        </dl>

        <cds-inline-notification
          v-if="uploadReview?.unmatchedCount"
          class="upload-warning"
          kind="warning"
          title="Unmatched cards will be excluded"
          subtitle="You can continue to Options and build a plan. These cards will not be included in boxes."
          status-icon-description="Warning"
          hide-close-button
        ></cds-inline-notification>

        <div class="controls-secondary">
          <span class="run-caption cds--type-helper-text-01">CSV files are processed in your browser.</span>
          <button
            class="cds--btn cds--btn--primary controls-run"
            type="button"
            :disabled="loading || uploadMatchState.status !== 'ready'"
            @click="navigateToStep(2)"
          >
            Continue to options
            <span class="button-arrow" aria-hidden="true">→</span>
          </button>
        </div>
      </section>

      <section v-else-if="currentStep === 2" class="workbench cds--tile top-box" aria-labelledby="options-heading">
        <div class="section-heading">
          <span class="section-index">02</span>
          <div>
            <h2 id="options-heading" ref="stepHeading" tabindex="-1" class="cds--type-productive-heading-03">Set your packing options</h2>
            <p class="section-description cds--type-body-compact-01">Choose how your cards should be grouped and packed.</p>
          </div>
        </div>

        <fieldset class="cds--fieldset options-fieldset">
          <legend class="cds--visually-hidden">Packing options</legend>
          <ul class="options-list cds--layer-two">
            <li>
              <cds-tile class="option-checkbox-tile">
                <div class="option-checkbox-control">
                  <cds-checkbox
                    id="start-at-1993"
                    :checked="settingRefs['start-at-1993']"
                    @cds-checkbox-changed="settingRefs['start-at-1993'] = $event.detail.checked"
                  >
                    <span>Start at 1993</span>
                    <span class="cds--visually-hidden">{{ optionDescriptions['start-at-1993'] }}</span>
                  </cds-checkbox>
                  <span class="option-checkbox-state" :class="{ 'option-checkbox-state--on': settingRefs['start-at-1993'] }" aria-hidden="true">{{ settingRefs['start-at-1993'] ? 'On' : 'Off' }}</span>
                </div>
                <OptionHelp id="start-at-1993-help" label="More about starting at 1993" :text="optionDescriptions['start-at-1993']" />
              </cds-tile>
            </li>
            <li>
              <cds-tile>
                <cds-select
                  id="packing-strategy"
                  label-text="Packing strategy"
                  :value="settingRefs['packing-strategy']"
                  @cds-select-selected="settingRefs['packing-strategy'] = $event.detail.value"
                >
                  <cds-select-item value="optimized" :selected="settingRefs['packing-strategy'] === 'optimized'">Optimized packing</cds-select-item>
                  <cds-select-item value="chronological" :selected="settingRefs['packing-strategy'] === 'chronological'">Chronological order</cds-select-item>
                </cds-select>
                <OptionHelp id="packing-strategy-help" label="More about packing strategy" :text="optionDescriptions['packing-strategy']" />
              </cds-tile>
            </li>
            <li>
              <cds-tile>
                <cds-number-input
                  id="box-capacity"
                  label="Box capacity"
                  type="number"
                  min="1"
                  step="1"
                  hide-steppers
                  :value="boxCapacityInput"
                  @cds-number-input="onBoxCapacityInput"
                  @focusout="normalizeBoxCapacity"
                ></cds-number-input>
                <OptionHelp id="box-capacity-help" label="More about box capacity" :text="optionDescriptions['box-capacity']" />
              </cds-tile>
            </li>
            <li>
              <cds-tile class="option-checkbox-tile">
                <div class="option-checkbox-control">
                  <cds-checkbox
                    id="separate-foreign"
                    :checked="settingRefs['separate-foreign']"
                    @cds-checkbox-changed="settingRefs['separate-foreign'] = $event.detail.checked"
                  >
                    <span>Separate foreign language cards</span>
                    <span class="cds--visually-hidden">{{ optionDescriptions['separate-foreign'] }}</span>
                  </cds-checkbox>
                  <span class="option-checkbox-state" :class="{ 'option-checkbox-state--on': settingRefs['separate-foreign'] }" aria-hidden="true">{{ settingRefs['separate-foreign'] ? 'On' : 'Off' }}</span>
                </div>
                <OptionHelp id="separate-foreign-help" label="More about separating foreign language cards" :text="optionDescriptions['separate-foreign']" />
              </cds-tile>
            </li>
            <li>
              <cds-tile>
                <cds-select
                  id="native-language"
                  label-text="Native language"
                  :value="settingRefs['native-language']"
                  @cds-select-selected="settingRefs['native-language'] = $event.detail.value"
                >
                  <cds-select-item
                    v-for="language in languageOptions"
                    :key="language"
                    :value="language"
                    :selected="settingRefs['native-language'] === language"
                  >{{ language }}</cds-select-item>
                </cds-select>
                <OptionHelp id="native-language-help" label="More about native language" :text="optionDescriptions['native-language']" />
              </cds-tile>
            </li>
          </ul>
        </fieldset>

        <div class="controls-secondary">
          <span class="run-caption cds--type-helper-text-01">
            {{ hasCurrentPlan ? 'Your packing plan is up to date.' : 'Review settings, then build your packing plan.' }}
          </span>
          <button ref="runButton" type="button" class="cds--btn cds--btn--primary controls-run" @click="run" :disabled="loading || !canRun">
            {{ loading ? 'Building plan...' : hasCurrentPlan ? 'Plan is up to date' : 'Build packing plan' }}
            <span class="button-arrow" aria-hidden="true">→</span>
          </button>
        </div>

        <cds-inline-notification
          v-if="error"
          class="error"
          kind="error"
          :subtitle="error"
          status-icon-description="Error"
          aria-label="Dismiss packing error"
          aria-labelledby="packing-error-title"
          role="alert"
          @cds-notification-closed="error = ''"
        ><span id="packing-error-title" slot="title">Run failed</span></cds-inline-notification>
      </section>

      <section v-if="currentStep === 3" class="results-section section-gap" aria-labelledby="results-heading">
        <div class="results-heading">
          <div class="section-heading">
            <span class="section-index section-index--results">03</span>
            <div>
              <p class="eyebrow cds--type-label-01">YOUR COLLECTION, ORGANIZED</p>
              <h2 id="results-heading" ref="stepHeading" tabindex="-1" class="cds--type-productive-heading-04">Your packing plan</h2>
              <p class="section-description cds--type-body-compact-01">A set-by-set view of how your collection fits into storage.</p>
            </div>
          </div>
        </div>

        <div v-if="!boxes.length" class="results-empty cds--tile">
          <template v-if="activePlanHasOnlyUnmatched">
            <p class="cds--type-body-long-01">All cards in this inventory were unmatched and excluded from boxes. No boxes were created.</p>
            <button v-if="hasCurrentPlan" type="button" class="cds--btn cds--btn--ghost" @click="navigateToStep(1)">Review unmatched cards on Upload</button>
          </template>
          <p v-else class="cds--type-body-long-01">No boxes were created from this inventory. Go back to review the file or adjust your options.</p>
        </div>

        <template v-else>
          <div class="box-list-heading">
            <h3 class="cds--type-productive-heading-02">Box breakdown</h3>
            <span class="cds--type-helper-text-01">{{ boxCount }} {{ boxCount === 1 ? 'box' : 'boxes' }}</span>
          </div>

          <section v-for="(box, i) in boxes" :key="i" class="box-card cds--tile">
            <div class="box-top">
              <div class="box-index cds--type-heading-compact-01">{{ String(i + 1).padStart(2, '0') }}</div>
              <button type="button" class="box-label-link cds--link cds--type-productive-heading-03" aria-haspopup="dialog" @click="selectedBoxIndex = i">{{ box.label }}</button>
              <div class="box-total cds--type-body-compact-01"><strong>{{ box.totalCount.toLocaleString() }}</strong><span> / {{ activeSettings["box-capacity"].toLocaleString() }} cards</span></div>
            </div>

            <div class="track" role="group" :aria-label="box.label + ': ' + box.totalCount + (box.totalCount === 1 ? ' card across ' : ' cards across ') + box.sets.length + (box.sets.length === 1 ? ' set' : ' sets')">
              <button
                v-for="(s, idx) in box.sets"
                :key="idx + s.code"
                type="button"
                :class="['segment', { 'segment-active': isHoveredSegment(i, idx) }]"
                :tabindex="isForeignBoxLabel(box.label) ? 0 : -1"
                :aria-label="(s.name || formatSetCode(s.code)) + ', ' + s.count + (s.count === 1 ? ' card' : ' cards')"
                :aria-describedby="isHoveredSegment(i, idx) ? 'segment-tooltip' : undefined"
                aria-haspopup="dialog"
                :style="{ width: Math.max(0.2, (s.count / Math.max(activeSettings['box-capacity'], box.totalCount)) * 100) + '%', background: colorForIndex(box.colorOffset + idx) }"
                @mouseenter="onSegmentEnter(i, idx, s, $event)"
                @mousemove="onSegmentMove($event)"
                @mouseleave="onSegmentLeave(i, idx, $event)"
                @focus="onSegmentEnter(i, idx, s, $event)"
                @blur="onSegmentLeave(i, idx, $event)"
                @click="openSet(s)"
              ></button>
            </div>

            <div class="codes cds--code-snippet" v-if="!isForeignBoxLabel(box.label)">
              <template v-for="(s, idx) in box.sets" :key="idx + '-code-' + s.code">
                <button
                  type="button"
                  class="code-link cds--link"
                  :class="{ 'active-code-link': isHoveredSegment(i, idx) }"
                  :aria-label="(s.name || formatSetCode(s.code)) + ' (' + formatSetCode(s.code) + ')'"
                  :aria-describedby="isHoveredSegment(i, idx) ? 'segment-tooltip' : undefined"
                  aria-haspopup="dialog"
                  @mouseenter="onSegmentEnter(i, idx, s, $event)"
                  @mousemove="onSegmentMove($event)"
                  @mouseleave="onSegmentLeave(i, idx, $event)"
                  @focus="onSegmentEnter(i, idx, s, $event)"
                  @blur="onSegmentLeave(i, idx, $event)"
                  @click="openSet(s)"
                >
                  {{ formatSetCode(s.code) }}
                </button><span v-if="idx < box.sets.length - 1">, </span>
              </template>
            </div>
          </section>
        </template>
      </section>

      <section v-if="currentStep === 1 && uploadReview?.unmatchedCards.length" class="review-panel cds--tile section-gap" aria-labelledby="review-heading">
        <div class="section-heading review-heading">
          <span class="section-index section-index--review">!</span>
          <div>
            <p class="eyebrow cds--type-label-01">A FEW THINGS NEED A LOOK</p>
            <h2 id="review-heading" class="cds--type-productive-heading-03">Review unmatched cards</h2>
            <p class="section-description cds--type-body-compact-01">{{ uploadReview.unmatchedCount }} {{ uploadReview.unmatchedCount === 1 ? 'card needs' : 'cards need' }} an edition check.</p>
          </div>
        </div>
        <ul class="cds--accordion cds--accordion--start">
          <li class="cds--accordion__item" :class="{ 'cds--accordion__item--active': reviewOpen }">
            <button type="button" class="cds--accordion__heading" aria-controls="review-list-content" :aria-expanded="String(reviewOpen)" @click="reviewOpen = !reviewOpen">
              <svg class="cds--accordion__arrow" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6 3 5.3 3.7 9.6 8l-4.3 4.3.7.7L11 8z" />
              </svg>
              <p class="cds--accordion__title">View review list</p>
            </button>
            <div class="cds--accordion__wrapper">
              <div id="review-list-content" class="cds--accordion__content">
                <p v-if="uploadReview.resolutionSummary" class="cds--type-body-compact-01 review-resolution-note">{{ uploadReview.resolutionSummary }}</p>
                <div class="missing-table-scroll" role="region" aria-label="Unmatched cards table" :tabindex="reviewOpen ? 0 : -1">
                <table class="missing-table cds--data-table cds--data-table--compact">
                  <thead>
                    <tr>
                      <th scope="col">Count</th>
                      <th scope="col">Name</th>
                      <th scope="col">Edition</th>
                      <th scope="col">Language</th>
                      <th scope="col">Code</th>
                      <th scope="col">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="m in uploadReview.unmatchedCards"
                      :key="m.reason + m.name + m.edition + m.language + m.code"
                      class="missing-row cds--type-body-compact-01"
                      :class="{ 'missing-row-link': m.scryfallId }"
                      @click="m.scryfallId && openExternalLink(buildScryfallCardUrl({ scryfallId: m.scryfallId, setCode: m.code, collectorNumber: m.collectorNumber, language: m.language }))"
                    >
                      <td>{{ m.count }}x</td>
                      <td>
                        <component :is="m.scryfallId ? 'a' : 'span'" :class="{ 'cds--link': m.scryfallId }" :href="m.scryfallId ? buildScryfallCardUrl({ scryfallId: m.scryfallId, setCode: m.code, collectorNumber: m.collectorNumber, language: m.language }) : undefined" :target="m.scryfallId ? '_blank' : undefined" :rel="m.scryfallId ? 'noopener noreferrer' : undefined" @click.stop>{{ m.name }}</component>
                      </td>
                      <td>{{ m.edition || '(blank edition)' }}</td>
                      <td>{{ m.language }}</td>
                      <td>{{ m.code || '-' }}</td>
                      <td>{{ m.reason }}</td>
                    </tr>
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          </li>
        </ul>
      </section>
      </div>

      <div class="app-footer-note cds--type-helper-text-01 cds--css-grid-column cds--sm:col-span-4 cds--md:col-span-8 cds--lg:col-span-16">
        <span>Powered by GitroHub</span>
        <template v-if="dataTimestamp"><br><span>Data last updated {{ dataTimestamp }}</span></template>
      </div>
      </div>

      <div
        v-if="hoveredSegment"
        id="segment-tooltip"
        class="segment-tooltip segment-tooltip-floating cds--tile cds--layer-three"
        role="tooltip"
        :style="{ left: hoverPosition.x + 'px', top: hoverPosition.y + 'px', borderLeftColor: colorForIndex(boxes[hoveredSegment.boxIndex].colorOffset + hoveredSegment.segmentIndex) }"
        @mouseenter="onSegmentTooltipEnter"
        @mouseleave="onSegmentTooltipLeave"
      >
        <p class="cds--type-productive-heading-01">{{ hoveredSegment.setInfo.name || formatSetCode(hoveredSegment.setInfo.code) }}</p>
        <div
          v-if="hoveredSegment.setInfo.setType === 'foreign-language'"
          class="segment-tooltip-grid cds--type-body-compact-01"
        >
          <div class="segment-tooltip-label">Language</div>
          <div>{{ hoveredSegment.setInfo.language || 'Unknown' }}</div>
          <div class="segment-tooltip-label">Count</div>
          <div>{{ hoveredSegment.setInfo.count }}</div>
          <div class="segment-tooltip-label">Sets</div>
          <div>{{ (hoveredSegment.setInfo.codes || []).join(', ') || 'Unknown' }}</div>
        </div>
        <div v-else class="segment-tooltip-grid cds--type-body-compact-01">
          <div class="segment-tooltip-label">Code</div>
          <div>{{ formatSetCode(hoveredSegment.setInfo.code) }}</div>
          <div class="segment-tooltip-label">Count</div>
          <div>{{ hoveredSegment.setInfo.count }}</div>
          <div class="segment-tooltip-label">Release Date</div>
          <div>{{ hoveredSegment.setInfo.releasedAt || 'Unknown' }}</div>
          <div class="segment-tooltip-label">Set Type</div>
          <div>{{ hoveredSegment.setInfo.setType || 'Unknown' }}</div>
        </div>
      </div>

      <div
        v-if="selectedBoxIndex !== null"
        ref="boxModalEl"
        class="cds--modal is-visible"
        role="dialog"
        :aria-modal="selectedSetInfo ? undefined : 'true'"
        :aria-hidden="selectedSetInfo ? 'true' : undefined"
        :inert="Boolean(selectedSetInfo)"
        aria-labelledby="box-modal-heading"
        tabindex="-1"
        @click.self="selectedBoxIndex = null"
        @keydown.esc="selectedBoxIndex = null"
        @keydown.tab="trapModalFocus"
      >
        <div class="cds--modal-container cds--modal-container--lg">
          <div class="cds--modal-header">
            <h2 id="box-modal-heading" class="cds--modal-header__heading">Box {{ selectedBoxIndex + 1 }}: {{ boxes[selectedBoxIndex]?.label }}</h2>
            <button type="button" class="cds--modal-close-button cds--modal-close" aria-label="Close modal" @click="selectedBoxIndex = null">
              <svg class="cds--modal-close__icon" focusable="false" preserveAspectRatio="xMidYMid meet" width="20" height="20" viewBox="0 0 32 32" aria-hidden="true">
                <path d="M24 9.4 22.6 8 16 14.6 9.4 8 8 9.4 14.6 16 8 22.6 9.4 24 16 17.4 22.6 24 24 22.6 17.4 16 24 9.4z" />
              </svg>
            </button>
          </div>
          <div class="cds--modal-content app-modal-content box-modal-content">
            <div class="set-columns">
              <div
                v-for="(column, columnIndex) in boxModalColumns(boxes[selectedBoxIndex])"
                :key="'box-column-' + columnIndex"
                class="set-column"
              >
                <div
                  v-for="setGroup in column"
                  :key="setGroup.setInfo.code"
                  class="set-group"
                >
                  <button
                    type="button"
                    class="set-header set-header-link cds--link cds--type-productive-heading-02"
                    aria-haspopup="dialog"
                    @click="openSet(setGroup.setInfo)"
                  >
                    {{ setGroup.setInfo.name }} ({{ formatSetCode(setGroup.setInfo.code) }})
                  </button>
                  <div class="card-list">
                    <div
                      class="cds--tile card-row cds--type-body-compact-01"
                      v-for="card in setGroup.cards"
                      :key="cardRowKey(card)"
                      :class="{ 'card-row-link': card.scryfallId }"
                      @click="card.scryfallId && openExternalLink(buildScryfallCardUrl(card))"
                    >
                      <span class="card-count">{{ card.count }}x</span>
                      <span class="card-number" v-if="card.collectorNumber">{{ card.collectorNumber }}</span>
                      <component :is="card.scryfallId ? 'a' : 'span'" class="card-name" :class="{ 'card-link': card.scryfallId }" :href="card.scryfallId ? buildScryfallCardUrl(card) : undefined" target="_blank" rel="noopener noreferrer" @click.stop>{{ card.name }}<span v-if="!activeSettings['separate-foreign'] && card.language && card.language !== 'English'" class="card-language-tag"> {{ languageAbbreviation(card.language) }}</span><span v-if="card.foil" class="foil-indicator">★</span></component>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="selectedSetInfo !== null"
        ref="setModalEl"
        class="cds--modal is-visible"
        role="dialog"
        aria-modal="true"
        aria-labelledby="set-modal-heading"
        tabindex="-1"
        @click.self="selectedSetInfo = null"
        @keydown.esc="selectedSetInfo = null"
        @keydown.tab="trapModalFocus"
      >
        <div class="cds--modal-container cds--modal-container--lg">
          <div class="cds--modal-header">
            <h2 id="set-modal-heading" class="cds--modal-header__heading">{{ selectedSetInfo.name }} ({{ formatSetCode(selectedSetInfo.code) }})</h2>
            <button type="button" class="cds--modal-close-button cds--modal-close" aria-label="Close modal" @click="selectedSetInfo = null">
              <svg class="cds--modal-close__icon" focusable="false" preserveAspectRatio="xMidYMid meet" width="20" height="20" viewBox="0 0 32 32" aria-hidden="true">
                <path d="M24 9.4 22.6 8 16 14.6 9.4 8 8 9.4 14.6 16 8 22.6 9.4 24 16 17.4 22.6 24 24 22.6 17.4 16 24 9.4z" />
              </svg>
            </button>
          </div>
          <div class="cds--modal-content app-modal-content set-modal-content">
            <template v-if="selectedSetInfo.setType === 'foreign-language'">
              <div
                v-for="setGroup in foreignCardsBySet(selectedSetInfo)"
                :key="setGroup.code + setGroup.name"
                class="set-group"
              >
                <div class="set-header cds--type-productive-heading-02">{{ setGroup.name }} ({{ setGroup.code }})</div>
                <div class="card-list">
                  <div
                    class="cds--tile card-row cds--type-body-compact-01"
                    v-for="card in setGroup.cards"
                    :key="cardRowKey(card)"
                    :class="{ 'card-row-link': card.scryfallId }"
                    @click="card.scryfallId && openExternalLink(buildScryfallCardUrl(card))"
                  >
                    <span class="card-count">{{ card.count }}x</span>
                    <span class="card-number" v-if="card.collectorNumber">{{ card.collectorNumber }}</span>
                    <component :is="card.scryfallId ? 'a' : 'span'" class="card-name" :class="{ 'card-link': card.scryfallId }" :href="card.scryfallId ? buildScryfallCardUrl(card) : undefined" target="_blank" rel="noopener noreferrer" @click.stop>{{ card.name }}<span v-if="!activeSettings['separate-foreign'] && card.language && card.language !== 'English'" class="card-language-tag"> {{ languageAbbreviation(card.language) }}</span><span v-if="card.foil" class="foil-indicator">★</span></component>
                  </div>
                </div>
              </div>
            </template>
            <div v-else class="card-list">
              <div
                class="cds--tile card-row cds--type-body-compact-01"
                v-for="card in (selectedSetInfo.cards || [])"
                :key="cardRowKey(card)"
                :class="{ 'card-row-link': card.scryfallId }"
                @click="card.scryfallId && openExternalLink(buildScryfallCardUrl(card))"
              >
                <span class="card-count">{{ card.count }}x</span>
                <span class="card-number" v-if="card.collectorNumber">{{ card.collectorNumber }}</span>
                <component :is="card.scryfallId ? 'a' : 'span'" class="card-name" :class="{ 'card-link': card.scryfallId }" :href="card.scryfallId ? buildScryfallCardUrl(card) : undefined" target="_blank" rel="noopener noreferrer" @click.stop>{{ card.name }}<span v-if="!activeSettings['separate-foreign'] && card.language && card.language !== 'English'" class="card-language-tag"> {{ languageAbbreviation(card.language) }}</span><span v-if="card.foil" class="foil-indicator">★</span></component>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  `,
});

app.config.compilerOptions.isCustomElement = (tag) => tag.startsWith("cds-");
app.mount("#app");
