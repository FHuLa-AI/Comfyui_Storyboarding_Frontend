/**
 * api.js – Backend API communication helpers.
 * URLs now come from persisted settings (bw_settings in localStorage).
 */
window.SB = window.SB || {};

SB.getComfyUrl = function () {
    return (SB.getSetting("comfyUrl") || "http://127.0.0.1:8188").trim();
};

SB.getApiBaseUrl = function () {
    return (SB.getSetting("apiBaseUrl") || "http://127.0.0.1:9000").trim();
};

/** Legacy helper still used in some call sites. */
SB.getApiRunUrl = function () {
    return SB.getApiBaseUrl() + "/api/run";
};

/**
 * Build the standard headers object for ComfyUI-proxied API calls.
 * Includes Content-Type, ComfyUI URL, client ID, and preview method.
 */
SB.comfyHeaders = function () {
    var h = {
        "Content-Type": "application/json",
        "x-comfyui-url": SB.getComfyUrl(),
        "x-comfyui-client-id": SB.comfyClientId,
    };
    var pm = SB.getSetting("previewMethod");
    if (pm && pm !== "none") {
        h["x-comfyui-preview-method"] = pm;
    }
    return h;
};

/**
 * Interrupt the currently running generation in ComfyUI.
 * Returns true on success, false on failure.
 */
SB.interruptGeneration = async function () {
    var apiBase = SB.getApiBaseUrl();
    try {
        var res = await fetch(apiBase + "/api/interrupt", {
            method: "POST",
            headers: SB.comfyHeaders(),
        });
        return res.ok;
    } catch (e) {
        console.warn("[api] interrupt failed:", e);
        return false;
    }
};

/**
 * Cancel a queued (not yet running) prompt by prompt_id.
 * Returns true on success, false on failure.
 */
SB.cancelQueuedPrompt = async function (promptId) {
    var apiBase = SB.getApiBaseUrl();
    try {
        var res = await fetch(apiBase + "/api/queue/cancel", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({ prompt_id: promptId }),
        });
        return res.ok;
    } catch (e) {
        console.warn("[api] cancel queued prompt failed:", e);
        return false;
    }
};

SB.testConnection = async function () {
    var apiBase = SB.getApiBaseUrl();
    var comfy   = SB.getComfyUrl();
    try {
        var res = await fetch(
            apiBase + "/api/health",
            { method: "GET" }
        );
        if (!res.ok) return false;
        // Backend is up — now check ComfyUI connectivity
        var comfyRes = await fetch(
            apiBase + "/api/system-ping",
            { headers: { "x-comfyui-url": comfy, "x-comfyui-client-id": SB.comfyClientId } }
        );
        return comfyRes.ok;
    } catch (e) {
        return false;
    }
};
