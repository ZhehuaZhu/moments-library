import { bindLocationResolver } from "./geolocation.js";
import {
    isBackgroundPublishActive,
    startBackgroundMomentPublish,
} from "./background-publish.js";
import { createComposerCitationController } from "./composer-citation-controller.js";
import { createComposerCrossPostController } from "./composer-cross-post-controller.js";
import { createComposerFileController } from "./composer-file-controller.js";
import { buildMomentPublishPayload } from "./image-upload-pipeline.js";

let composerController = null;

function getComposerSignal() {
    if (!(composerController instanceof AbortController) || composerController.signal.aborted) {
        composerController = new AbortController();
    }
    return composerController.signal;
}

document.addEventListener("app:before-swap", () => {
    composerController?.abort();
    composerController = null;
});

export function initComposerModal() {
    const modal = document.querySelector('[data-modal="composer"]');
    if (!modal || modal.dataset.composerInitialized === "true") {
        return;
    }
    modal.dataset.composerInitialized = "true";

    const signal = getComposerSignal();
    const headerComposeButtons = document.querySelectorAll("[data-mobile-compose]");
    const openButtons = document.querySelectorAll("[data-open-composer]");
    const closeButtons = modal.querySelectorAll("[data-close-composer]");
    const fileInput = modal.querySelector("[data-file-input]");
    const libraryInput = modal.querySelector("[data-library-input]");
    const documentInput = modal.querySelector("[data-document-input]");
    const cameraInput = modal.querySelector("[data-camera-input]");
    const form = modal.querySelector("[data-composer-form]");
    const previewSection = modal.querySelector("[data-composer-preview]");
    const previewList = modal.querySelector("[data-composer-file-list]");
    const citationToggle = modal.querySelector("[data-citation-toggle]");
    const citationPanel = modal.querySelector("[data-citation-panel]");
    const citationSearch = modal.querySelector("[data-citation-search]");
    const citationResults = modal.querySelector("[data-citation-results]");
    const citationFooter = modal.querySelector("[data-citation-footer]");
    const citationLoadMore = modal.querySelector("[data-citation-load-more]");
    const selectedCitationShell = modal.querySelector("[data-selected-citation]");
    const citationKindField = modal.querySelector("[data-citation-kind]");
    const citationTargetIdField = modal.querySelector("[data-citation-target-id]");
    const citationScopeButtons = modal.querySelectorAll("[data-citation-scope]");
    const contentField = form?.querySelector('textarea[name="content"]');
    const crossPostShell = modal.querySelector("[data-cross-post-shell]");
    const crossPostOptions = modal.querySelectorAll("[data-cross-post-option]");
    const disclosureSections = modal.querySelectorAll("[data-composer-disclosure]");
    const quickActionButtons = modal.querySelectorAll("[data-composer-quick-action]");
    const panelCloseButtons = modal.querySelectorAll("[data-close-composer-panel]");
    const locationActionButton = modal.querySelector('[data-action="resolve-location"]');
    const citationContentTool = modal.querySelector('[data-composer-content-tool="citation"]');
    const locationContentTool = modal.querySelector('[data-composer-content-tool="location"]');
    const submitState = modal.querySelector("[data-composer-submit-state]");
    const imageUploadModeShell = modal.querySelector("[data-image-upload-mode-shell]");
    const imageUploadModeToggle = modal.querySelector("[data-image-upload-mode-toggle]");
    const imageUploadModeField = modal.querySelector("[data-image-upload-mode-field]");
    const planIdField = modal.querySelector("[data-plan-id-field]");
    const planContext = modal.querySelector("[data-plan-context]");
    const composerPanels = new Map(
        Array.from(modal.querySelectorAll("[data-composer-panel]"))
            .filter((panel) => panel instanceof HTMLElement)
            .map((panel) => [panel.dataset.composerPanel || "", panel]),
    );

    let fileController;
    let citationController;

    const mobileComposeQuery = window.matchMedia("(max-width: 720px)");
    const submitLabel = form?.dataset.submitLabel || "Publish";
    const submitPendingLabel = form?.dataset.submitPendingLabel || "Publishing...";
    const submitPendingHint =
        form?.dataset.submitPendingHint ||
        "Uploading now. Media previews will keep processing in the background.";

    function resetComposerState() {
        if (!(form instanceof HTMLFormElement)) {
            return;
        }

        form.reset();
        fileController?.reset();
        citationController?.clearSelection();
        modal.querySelectorAll("[data-location-status]").forEach((node) => {
            if (node instanceof HTMLElement) {
                node.textContent = "";
                node.hidden = true;
            }
        });
        if (planIdField instanceof HTMLInputElement) {
            planIdField.value = "";
        }
        if (planContext instanceof HTMLElement) {
            planContext.textContent = "";
            planContext.hidden = true;
        }
        closeComposerPanels();
        crossPostController.render();
        setSubmittingState(false);
        syncContentToolVisibility();
        syncImageUploadModeUi();
    }

    function syncImageUploadModeUi() {
        const selectedFiles = fileController?.getSelectedFiles() || [];
        const hasImages = selectedFiles.some((entry) => entry.kind === "image");
        if (imageUploadModeShell instanceof HTMLElement) {
            imageUploadModeShell.hidden = !hasImages;
        }

        if (!hasImages && imageUploadModeField instanceof HTMLInputElement) {
            imageUploadModeField.value = "fast";
        }

        if (imageUploadModeToggle instanceof HTMLInputElement) {
            const isOriginalPriority = imageUploadModeField?.value === "original_priority";
            imageUploadModeToggle.checked = hasImages && isOriginalPriority;
        }
    }

    function syncContentToolVisibility() {
        if (citationContentTool instanceof HTMLElement && selectedCitationShell instanceof HTMLElement) {
            citationContentTool.hidden = !selectedCitationShell.hidden;
        }

        const locationStatus = modal.querySelector("[data-location-status]");
        if (locationContentTool instanceof HTMLElement && locationStatus instanceof HTMLElement) {
            locationContentTool.hidden = !locationStatus.hidden && Boolean(locationStatus.textContent.trim());
        }
    }

    function setSubmittingState(isSubmitting) {
        if (!(form instanceof HTMLFormElement)) {
            return;
        }

        form.dataset.submitting = isSubmitting ? "true" : "false";
        modal.classList.toggle("is-submitting", isSubmitting);

        const submitButton = form.querySelector('.composer-actions [type="submit"]');
        if (submitButton instanceof HTMLButtonElement) {
            submitButton.disabled = isSubmitting;
            submitButton.textContent = isSubmitting ? submitPendingLabel : submitLabel;
        }

        if (submitState instanceof HTMLElement) {
            submitState.hidden = !isSubmitting;
            submitState.textContent = isSubmitting ? submitPendingHint : "";
        }

        closeButtons.forEach((button) => {
            if (button instanceof HTMLButtonElement) {
                button.disabled = isSubmitting;
            }
        });
    }

    function syncHeaderComposeVisibility() {
        headerComposeButtons.forEach((button) => {
            if (button instanceof HTMLElement) {
                button.hidden = !mobileComposeQuery.matches;
            }
        });
    }

    function syncQuickActionState() {
        quickActionButtons.forEach((button) => {
            const action = button.dataset.composerQuickAction || "";
            const panel = composerPanels.get(action);
            const isActive = panel instanceof HTMLElement ? !panel.hidden : false;
            button.classList.toggle("is-active", isActive);
            if (panel instanceof HTMLElement) {
                button.setAttribute("aria-pressed", isActive ? "true" : "false");
            }
        });
    }

    function closeComposerPanels(except = null) {
        composerPanels.forEach((panel, key) => {
            if (!(panel instanceof HTMLElement)) {
                return;
            }
            panel.hidden = except !== key;
        });
        syncQuickActionState();
    }

    function openComposerPanel(panelName, { onOpen = null } = {}) {
        const panel = composerPanels.get(panelName);
        if (!(panel instanceof HTMLElement)) {
            return;
        }

        const willOpen = panel.hidden;
        closeComposerPanels(willOpen ? panelName : null);
        if (willOpen) {
            panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
            onOpen?.();
        }
    }

    const crossPostController = createComposerCrossPostController({
        crossPostShell,
        crossPostOptions,
        contentField,
        signal,
        getSelectedFiles: () => fileController?.getSelectedFiles() || [],
        getSelectedCitation: () => citationController?.getSelectedCitation() || null,
    });

    fileController = createComposerFileController({
        modal,
        fileInput,
        libraryInput,
        documentInput,
        cameraInput,
        previewSection,
        previewList,
        signal,
        onFilesChange: () => {
            crossPostController.render();
            syncImageUploadModeUi();
        },
    });

    citationController = createComposerCitationController({
        signal,
        citationToggle,
        citationPanel,
        citationSearch,
        citationResults,
        citationFooter,
        citationLoadMore,
        selectedCitationShell,
        citationKindField,
        citationTargetIdField,
        citationScopeButtons,
        onSelectionChange: () => crossPostController.render(),
        onPickCitation: () => {
            closeComposerPanels();
            syncContentToolVisibility();
        },
    });

    const openModal = (event) => {
        document.body.classList.remove("is-sidebar-open");
        disclosureSections.forEach((section) => {
            section.removeAttribute("open");
        });
        closeComposerPanels();
        setSubmittingState(false);
        const trigger = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
        const planId = trigger?.dataset.planId || "";
        const planTitle = trigger?.dataset.planTitle || "";
        if (planIdField instanceof HTMLInputElement) {
            planIdField.value = planId;
        }
        if (planContext instanceof HTMLElement) {
            if (planId && planTitle) {
                planContext.hidden = false;
                const isChinese = (document.documentElement.lang || "").toLowerCase().startsWith("zh");
                planContext.textContent = isChinese
                    ? `将记录到计划：${planTitle}`
                    : `Recording to ${planTitle}`;
            } else {
                planContext.hidden = true;
                planContext.textContent = "";
            }
        }
        modal.hidden = false;
        document.body.classList.add("is-modal-open");
        modal.querySelector("textarea")?.focus();
    };

    const closeModal = () => {
        if (form?.dataset.submitting === "true") {
            return;
        }
        closeComposerPanels();
        modal.hidden = true;
        document.body.classList.remove("is-modal-open");
    };

    function submitComposerForm(event) {
        if (!(form instanceof HTMLFormElement)) {
            return;
        }

        event.preventDefault();
        if (isBackgroundPublishActive()) {
            window.alert("Another publish is still running. Please wait a moment.");
            return;
        }

        fileController?.syncInputFiles();
        citationController?.syncCitationFields();
        const selectedFiles = fileController?.getSelectedFiles() || [];
        const imageUploadMode = imageUploadModeField?.value || "fast";
        const payloadPromise = buildMomentPublishPayload(form, selectedFiles, imageUploadMode);

        resetComposerState();
        modal.hidden = true;
        document.body.classList.remove("is-modal-open");

        if (window.location.pathname !== "/") {
            document.dispatchEvent(
                new CustomEvent("app:navigate", {
                    detail: {
                        href: "/",
                    },
                })
            );
        }

        void payloadPromise
            .then(({ formData, imageEntries }) =>
                startBackgroundMomentPublish({
                    url: form.action,
                    formData,
                    imageEntries,
                })
            )
            .catch(() => {
                window.alert("Publishing failed. Please try again.");
            });
    }

    openButtons.forEach((button) => button.addEventListener("click", openModal, { signal }));
    closeButtons.forEach((button) => button.addEventListener("click", closeModal, { signal }));
    panelCloseButtons.forEach((button) => button.addEventListener("click", () => closeComposerPanels(), { signal }));
    syncHeaderComposeVisibility();
    mobileComposeQuery.addEventListener("change", syncHeaderComposeVisibility, { signal });

    quickActionButtons.forEach((button) => {
        button.addEventListener("click", () => {
            const action = button.dataset.composerQuickAction || "";
            if (action === "library") {
                fileController?.openLibraryPicker();
                return;
            }
            if (action === "camera") {
                fileController?.openCameraPicker();
                return;
            }
            if (action === "files") {
                fileController?.openDocumentPicker();
                return;
            }
            if (action === "citation") {
                openComposerPanel("citation", {
                    onOpen: () => citationSearch?.focus(),
                });
                return;
            }
            if (action === "location") {
                openComposerPanel("location", {
                    onOpen: () => locationActionButton?.click(),
                });
            }
        }, { signal });
    });

    form?.addEventListener("submit", submitComposerForm, { signal });
    imageUploadModeToggle?.addEventListener("change", () => {
        if (!(imageUploadModeField instanceof HTMLInputElement) || !(imageUploadModeToggle instanceof HTMLInputElement)) {
            return;
        }
        imageUploadModeField.value = imageUploadModeToggle.checked ? "original_priority" : "fast";
        syncImageUploadModeUi();
    }, { signal });

    bindLocationResolver(modal);
    const locationStatus = modal.querySelector("[data-location-status]");
    if (locationStatus instanceof HTMLElement) {
        const locationObserver = new MutationObserver(syncContentToolVisibility);
        locationObserver.observe(locationStatus, {
            attributes: true,
            childList: true,
            characterData: true,
            subtree: true,
            attributeFilter: ["hidden"],
        });
        signal.addEventListener("abort", () => locationObserver.disconnect(), { once: true });
    }
    citationController.renderSelectedCitation();
    crossPostController.render();
    closeComposerPanels();
    setSubmittingState(false);
    syncContentToolVisibility();
    syncImageUploadModeUi();

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !modal.hidden) {
            closeModal();
        }
    }, { signal });
}
