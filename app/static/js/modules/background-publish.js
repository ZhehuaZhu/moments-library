const listeners = new Set();

const state = {
    status: "idle",
    progress: 0,
    error: "",
    result: null,
    syncCompleted: 0,
    syncTotal: 0,
};

let activeRequest = null;
const ORIGINAL_SYNC_CONCURRENCY = 3;

export function isBackgroundPublishActive() {
    return activeRequest !== null;
}

function emit() {
    const snapshot = { ...state };
    listeners.forEach((listener) => listener(snapshot));
}

function setState(nextState) {
    Object.assign(state, nextState);
    emit();
}

function uploadMultipart({ url, formData, onProgress = null }) {
    return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("POST", url, true);
        request.setRequestHeader("X-Requested-With", "fetch");
        const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || "";
        if (csrfToken) {
            request.setRequestHeader("X-CSRFToken", csrfToken);
        }

        if (typeof onProgress === "function") {
            request.upload.addEventListener("progress", onProgress);
        }

        request.addEventListener("load", () => {
            let payload = {};
            try {
                payload = JSON.parse(request.responseText || "{}");
            } catch {
                payload = {};
            }

            if (request.status >= 200 && request.status < 300) {
                resolve(payload);
                return;
            }

            reject(new Error(payload.error || "Publishing failed. Please try again."));
        });

        request.addEventListener("error", () => {
            reject(new Error("Publishing failed. Please try again."));
        });

        request.send(formData);
    });
}

async function syncOriginalImages(imageAttachmentIds, imageEntries) {
    const mappedEntries = imageEntries.map((entry, index) => ({
        attachmentId: imageAttachmentIds[index],
        originalFile: entry.originalFile,
        needsOriginalBackfill: Boolean(entry.needsOriginalBackfill),
    }));
    const queue = mappedEntries.filter(
        (entry) => entry.attachmentId && entry.needsOriginalBackfill && entry.originalFile
    );
    const missingBackfills = mappedEntries.filter(
        (entry) => entry.needsOriginalBackfill && entry.originalFile && !entry.attachmentId
    ).length;

    if (!queue.length && missingBackfills === 0) {
        return { failed: false, failedCount: 0 };
    }

    let failedCount = missingBackfills;
    setState({
        status: "syncing",
        progress: 100,
        syncCompleted: 0,
        syncTotal: queue.length + missingBackfills,
        error: missingBackfills ? "Some original images could not be matched for sync." : "",
    });

    let completedCount = 0;

    async function uploadOriginal(item) {
        const uploadData = new FormData();
        uploadData.append("file", item.originalFile, item.originalFile.name);

        try {
            await uploadMultipart({
                url: `/api/attachments/${item.attachmentId}/original`,
                formData: uploadData,
            });
        } catch {
            failedCount += 1;
        }

        completedCount += 1;

        setState({
            status: "syncing",
            progress: 100,
            syncCompleted: completedCount,
            syncTotal: queue.length + missingBackfills,
            error: failedCount ? "Some original images could not be synced." : "",
        });
    }

    for (let index = 0; index < queue.length; index += ORIGINAL_SYNC_CONCURRENCY) {
        const batch = queue.slice(index, index + ORIGINAL_SYNC_CONCURRENCY);
        await Promise.all(batch.map((item) => uploadOriginal(item)));
    }

    return {
        failed: failedCount > 0,
        failedCount,
    };
}

export function subscribeBackgroundPublish(listener) {
    listeners.add(listener);
    listener({ ...state });
    return () => {
        listeners.delete(listener);
    };
}

export async function startBackgroundMomentPublish({ url, formData, imageEntries = [] }) {
    if (activeRequest) {
        throw new Error("A publish request is already running.");
    }

    activeRequest = {};
    setState({
        status: "publishing",
        progress: 0,
        error: "",
        result: null,
        syncCompleted: 0,
        syncTotal: 0,
    });

    try {
        const payload = await uploadMultipart({
            url,
            formData,
            onProgress: (event) => {
                if (!event.lengthComputable) {
                    return;
                }
                setState({
                    status: "publishing",
                    progress: Math.max(1, Math.min(Math.round((event.loaded / event.total) * 100), 99)),
                });
            },
        });

        setState({
            status: "publishing",
            progress: 100,
            result: payload,
            error: "",
        });

        const imageAttachmentIds = Array.isArray(payload.image_attachment_ids)
            ? payload.image_attachment_ids
            : [];
        const syncResult = await syncOriginalImages(imageAttachmentIds, imageEntries);

        if (syncResult.failed) {
            setState({
                status: "error",
                progress: 100,
                error: "Moment published, but some original images failed to sync.",
                result: payload,
            });
            return payload;
        }

        setState({
            status: "success",
            progress: 100,
            error: "",
            result: payload,
            syncCompleted: state.syncTotal,
        });

        window.setTimeout(() => {
            if (state.status === "success") {
                setState({
                    status: "idle",
                    progress: 0,
                    error: "",
                    result: null,
                    syncCompleted: 0,
                    syncTotal: 0,
                });
            }
        }, 2800);

        return payload;
    } catch (error) {
        setState({
            status: "error",
            progress: 0,
            error: error instanceof Error ? error.message : "Publishing failed. Please try again.",
            result: null,
            syncCompleted: 0,
            syncTotal: 0,
        });
        throw error;
    } finally {
        activeRequest = null;
    }
}
