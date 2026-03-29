import { subscribeBackgroundPublish } from "./background-publish.js";

let initialized = false;

function labels() {
    const isChinese = (document.documentElement.lang || "").toLowerCase().startsWith("zh");
    if (isChinese) {
        return {
            publishing: "\u6b63\u5728\u53d1\u5e03\u52a8\u6001",
            syncing: "\u52a8\u6001\u5df2\u53d1\u5e03\uff0c\u539f\u56fe\u540c\u6b65\u4e2d",
            success: "\u52a8\u6001\u5df2\u53d1\u5e03",
            error: "\u539f\u56fe\u540c\u6b65\u5931\u8d25",
            refresh: "\u5237\u65b0\u67e5\u770b",
        };
    }

    return {
        publishing: "Publishing moment",
        syncing: "Moment published, syncing originals",
        success: "Moment published",
        error: "Original sync failed",
        refresh: "Refresh",
    };
}

export function initBackgroundPublishUi() {
    if (initialized) {
        return;
    }
    initialized = true;

    const copy = labels();
    const shell = document.createElement("aside");
    shell.className = "background-publish-shell";
    shell.hidden = true;

    const text = document.createElement("div");
    text.className = "background-publish-shell__copy";

    const title = document.createElement("strong");
    title.className = "background-publish-shell__title";

    const detail = document.createElement("span");
    detail.className = "background-publish-shell__detail";
    text.append(title, detail);

    const action = document.createElement("button");
    action.type = "button";
    action.className = "button button--ghost button--compact background-publish-shell__action";
    action.textContent = copy.refresh;
    action.hidden = true;
    action.addEventListener("click", () => {
        document.dispatchEvent(
            new CustomEvent("app:navigate", {
                detail: {
                    href: window.location.pathname + window.location.search,
                    replace: true,
                },
            })
        );
    });

    const progress = document.createElement("div");
    progress.className = "background-publish-shell__progress";
    const progressBar = document.createElement("span");
    progressBar.className = "background-publish-shell__progress-bar";
    progress.append(progressBar);

    shell.append(text, action, progress);
    document.body.append(shell);

    subscribeBackgroundPublish((state) => {
        if (state.status === "idle") {
            shell.hidden = true;
            shell.dataset.state = "idle";
            action.hidden = true;
            progress.hidden = true;
            return;
        }

        shell.hidden = false;
        shell.dataset.state = state.status;

        if (state.status === "publishing") {
            title.textContent = copy.publishing;
            detail.textContent = `${Math.max(state.progress || 0, 1)}%`;
            action.hidden = true;
            progress.hidden = false;
            progressBar.style.width = `${Math.max(state.progress || 0, 3)}%`;
            return;
        }

        if (state.status === "syncing") {
            title.textContent = copy.syncing;
            detail.textContent = `${state.syncCompleted || 0} / ${state.syncTotal || 0}`;
            action.hidden = true;
            progress.hidden = false;
            progressBar.style.width = `${Math.round(((state.syncCompleted || 0) / Math.max(state.syncTotal || 1, 1)) * 100)}%`;
            return;
        }

        if (state.status === "success") {
            title.textContent = copy.success;
            detail.textContent = "";
            action.hidden = false;
            progress.hidden = true;
            return;
        }

        title.textContent = copy.error;
        detail.textContent = state.error || "";
        action.hidden = false;
        progress.hidden = true;
    });
}
