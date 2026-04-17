import { extensionForFile } from "./composer-file-utils.js";

const FAST_IMAGE_MAX_EDGE = 2048;
const FAST_IMAGE_SKIP_EDGE = 1400;
const FAST_IMAGE_SKIP_BYTES = 0.9 * 1024 * 1024;
const FAST_IMAGE_QUALITY = 0.84;
const COMPRESSIBLE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);

function outputConfigForExtension(extension) {
    if (extension === "png" || extension === "webp") {
        return { mimeType: "image/webp", extension: "webp" };
    }
    return { mimeType: "image/jpeg", extension: "jpg" };
}

async function loadImageBitmap(file) {
    if (typeof createImageBitmap === "function") {
        try {
            return await createImageBitmap(file, { imageOrientation: "from-image" });
        } catch {
            // Fall back to image element decoding below.
        }
    }

    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(image);
        };
        image.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error("Image decode failed."));
        };
        image.src = objectUrl;
    });
}

function createCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

function canvasToBlob(canvas, mimeType, quality) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(
            (blob) => {
                if (blob) {
                    resolve(blob);
                    return;
                }
                reject(new Error("Image compression failed."));
            },
            mimeType,
            quality
        );
    });
}

async function compressImageFile(file) {
    const image = await loadImageBitmap(file);
    const width = image.width || 0;
    const height = image.height || 0;
    const maxEdge = Math.max(width, height);
    const shouldSkipCompression = maxEdge <= FAST_IMAGE_SKIP_EDGE && file.size <= FAST_IMAGE_SKIP_BYTES;
    if (!maxEdge || shouldSkipCompression) {
        if (typeof image.close === "function") {
            image.close();
        }
        return null;
    }

    const scale = Math.min(1, FAST_IMAGE_MAX_EDGE / maxEdge);
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = createCanvas(targetWidth, targetHeight);
    const context = canvas.getContext("2d");
    if (!context) {
        if (typeof image.close === "function") {
            image.close();
        }
        return null;
    }

    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    if (typeof image.close === "function") {
        image.close();
    }

    const extension = extensionForFile(file);
    const output = outputConfigForExtension(extension);
    const compressedBlob = await canvasToBlob(canvas, output.mimeType, FAST_IMAGE_QUALITY);
    if (compressedBlob.size >= file.size * 0.95 && scale === 1) {
        return null;
    }

    const stem = file.name.replace(/\.[^.]+$/, "") || "image";
    const displayFile = new File([compressedBlob], `${stem}-display.${output.extension}`, {
        type: output.mimeType,
        lastModified: Date.now(),
    });
    return displayFile;
}

async function prepareImageEntry(file, imageUploadMode) {
    const extension = extensionForFile(file);
    const baseEntry = {
        kind: "image",
        originalName: file.name,
        originalMimeType: file.type || "",
        needsOriginalBackfill: false,
        originalFile: null,
        requestFile: file,
        originalStrategy: "shared",
    };

    if (imageUploadMode === "original_priority") {
        return {
            ...baseEntry,
            originalStrategy: "ready",
        };
    }

    if (!COMPRESSIBLE_EXTENSIONS.has(extension)) {
        return {
            ...baseEntry,
            originalStrategy: "shared",
        };
    }

    try {
        const compressedFile = await compressImageFile(file);
        if (!(compressedFile instanceof File)) {
            return {
                ...baseEntry,
                originalStrategy: "shared",
            };
        }

        return {
            ...baseEntry,
            requestFile: compressedFile,
            originalFile: file,
            originalStrategy: "backfill",
            needsOriginalBackfill: true,
        };
    } catch {
        return {
            ...baseEntry,
            originalStrategy: "shared",
        };
    }
}

export async function buildMomentPublishPayload(form, selectedFiles, imageUploadMode) {
    const formData = new FormData(form);
    formData.delete("files");

    const imageEntries = [];
    const planEntries = [];

    for (const entry of selectedFiles) {
        if (entry.kind !== "image") {
            formData.append("files", entry.file, entry.file.name);
            planEntries.push({ kind: entry.kind });
            continue;
        }

        const imageEntry = await prepareImageEntry(entry.file, imageUploadMode);
        imageEntries.push(imageEntry);
        formData.append("files", imageEntry.requestFile, imageEntry.requestFile.name);
        planEntries.push({
            kind: "image",
            original_strategy: imageEntry.originalStrategy,
            original_name: imageEntry.originalName,
            original_mime_type: imageEntry.originalMimeType,
        });
    }

    formData.set("image_upload_mode", imageUploadMode);
    formData.set("image_upload_plan", JSON.stringify(planEntries));

    return {
        formData,
        imageEntries,
    };
}
