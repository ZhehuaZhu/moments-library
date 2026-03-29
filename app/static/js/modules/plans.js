import { requestJson } from "./http.js";

let plansController = null;

function getPlansSignal() {
    if (!(plansController instanceof AbortController) || plansController.signal.aborted) {
        plansController = new AbortController();
    }
    return plansController.signal;
}

document.addEventListener("app:before-swap", () => {
    plansController?.abort();
    plansController = null;
});

async function patchAndRefresh(url, payload) {
    await requestJson(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    window.location.reload();
}

function initPlanStatusButtons(signal) {
    document.querySelectorAll("[data-plan-status-button]").forEach((button) => {
        if (!(button instanceof HTMLButtonElement) || button.dataset.planBound === "true") {
            return;
        }
        button.dataset.planBound = "true";
        button.addEventListener("click", async () => {
            const url = button.dataset.planStatusUrl || "";
            const status = button.dataset.planStatus || "";
            if (!url || !status) {
                return;
            }
            try {
                await patchAndRefresh(url, { status });
            } catch (error) {
                window.alert(error instanceof Error ? error.message : "Update failed.");
            }
        }, { signal });
    });
}

function initPlanTaskButtons(signal) {
    document.querySelectorAll("[data-plan-task-toggle]").forEach((button) => {
        if (!(button instanceof HTMLButtonElement) || button.dataset.planBound === "true") {
            return;
        }
        button.dataset.planBound = "true";
        button.addEventListener("click", async () => {
            const url = button.dataset.planTaskToggleUrl || "";
            if (!url) {
                return;
            }
            try {
                await patchAndRefresh(url, {});
            } catch (error) {
                window.alert(error instanceof Error ? error.message : "Update failed.");
            }
        }, { signal });
    });
}

function initPlanTaskSwipe(signal) {
    const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
    if (!coarsePointer) {
        return;
    }

    document.querySelectorAll("[data-plan-task-row]").forEach((row) => {
        if (!(row instanceof HTMLElement) || row.dataset.planSwipeBound === "true") {
            return;
        }
        row.dataset.planSwipeBound = "true";

        let startX = 0;
        let startY = 0;

        row.addEventListener("touchstart", (event) => {
            const touch = event.touches[0];
            if (!touch) {
                return;
            }
            startX = touch.clientX;
            startY = touch.clientY;
        }, { signal, passive: true });

        row.addEventListener("touchend", async (event) => {
            const touch = event.changedTouches[0];
            if (!touch) {
                return;
            }

            const deltaX = touch.clientX - startX;
            const deltaY = touch.clientY - startY;
            if (Math.abs(deltaX) < 72 || Math.abs(deltaX) < Math.abs(deltaY)) {
                return;
            }

            const url = row.dataset.planTaskToggleUrl || "";
            if (!url) {
                return;
            }
            try {
                await patchAndRefresh(url, {});
            } catch (error) {
                window.alert(error instanceof Error ? error.message : "Update failed.");
            }
        }, { signal, passive: true });
    });
}

export function initPlansModule() {
    const signal = getPlansSignal();
    initPlanStatusButtons(signal);
    initPlanTaskButtons(signal);
    initPlanTaskSwipe(signal);
}
