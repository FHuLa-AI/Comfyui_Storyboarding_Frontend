/**
 * jobs.js — Centralized job manager for all ComfyUI generation tasks.
 *
 * Replaces scattered SB.activeJobs + closure-bound callbacks with a
 * single event-driven system that survives DOM re-renders and navigation.
 *
 * Usage:
 *   var jobId = SB.jobs.start({ type, shotIdx, entityId, ... }, comfy, clientId, promptId);
 *   // Listen for updates anywhere:
 *   SB.jobs.on("progress", function (job) { ... });
 *   SB.jobs.on("preview",  function (job) { ... });
 *   SB.jobs.on("complete", function (job, result) { ... });
 */
window.SB = window.SB || {};

SB.jobs = (function () {

    // ---- Internal state ----
    var _jobs = {};          // jobId → job object
    var _listeners = {};     // eventName → [callback, ...]
    var _counter = 0;

    // ---- Job schema ----
    // {
    //   id:          "job_xxx",
    //   type:        "image" | "video" | "edit_instruct" | "edit_inpaint" | "edit_camera" | "apose" | "video_prompt" | "transition",
    //   shotIdx:     number | null,
    //   entityId:    string | null,
    //   entityType:  string | null,
    //   promptId:    string,       // ComfyUI prompt_id
    //   comfyUrl:    string,
    //   percent:     number,       // 0-100
    //   status:      string,       // human-readable status text
    //   previewUrl:  string|null,  // latest preview frame URL
    //   result:      object|null,  // filled on completion { url, videoUrl, outputs, ... }
    //   error:       string|null,
    //   createdAt:   number,
    //   completedAt: number|null,
    //   meta:        object,       // arbitrary metadata (renderMode, prompt text, etc.)
    // }

    function _genId() {
        return "job_" + Date.now().toString(36) + "_" + (++_counter);
    }

    // ---- Event system ----

    function on(event, callback) {
        if (!_listeners[event]) _listeners[event] = [];
        _listeners[event].push(callback);
        return function off() {
            _listeners[event] = _listeners[event].filter(function (fn) { return fn !== callback; });
        };
    }

    function _emit(event, job, extra) {
        var cbs = _listeners[event] || [];
        for (var i = 0; i < cbs.length; i++) {
            try { cbs[i](job, extra); } catch (e) { console.warn("[jobs] listener error:", e); }
        }
    }

    // ---- Core API ----

    /**
     * Start a tracked job. Wraps SB.comfyWs.track() with metadata and event dispatch.
     *
     * @param {object} opts
     *   type, shotIdx?, entityId?, entityType?, comfyUrl, clientId, promptId, meta?,
     *   onNode?, onProgress?, onPreview?, onComplete?, onError?   — per-job callbacks (optional)
     * @returns {string} jobId
     */
    function start(opts) {
        var job = {
            id:          _genId(),
            type:        opts.type || "unknown",
            shotIdx:     opts.shotIdx != null ? opts.shotIdx : null,
            entityId:    opts.entityId || null,
            entityType:  opts.entityType || null,
            promptId:    opts.promptId,
            comfyUrl:    opts.comfyUrl,
            percent:     0,
            status:      "Queued",
            previewUrl:  null,
            result:      null,
            error:       null,
            createdAt:   Date.now(),
            completedAt: null,
            meta:        opts.meta || {},
            _cbs:        {
                onNode:     opts.onNode || null,
                onProgress: opts.onProgress || null,
                onPreview:  opts.onPreview || null,
                onComplete: opts.onComplete || null,
                onError:    opts.onError || null,
            },
        };

        _jobs[job.id] = job;

        // Backward compat: sync to SB.activeJobs
        var legacyKey = _legacyKey(job);
        if (legacyKey) SB.activeJobs[legacyKey] = job;

        _emit("start", job);
        _save();

        // Wire ComfyUI WebSocket tracking
        SB.comfyWs.track(opts.comfyUrl, opts.clientId, opts.promptId, {
            onNode: function (info) {
                job.meta._lastNode = String(info.node);
                _emit("node", job, info);
                if (job._cbs.onNode) try { job._cbs.onNode(job, info); } catch (e) { console.warn("[jobs] cb error:", e); }
            },
            onProgress: function (info) {
                job.percent = info.percent || 0;
                job.status = info.totalSteps ? ("Step " + info.step + "/" + info.totalSteps) : (info.percent + "%");
                job.meta._step = info.step;
                job.meta._totalSteps = info.totalSteps;
                _emit("progress", job, info);
                if (job._cbs.onProgress) try { job._cbs.onProgress(job, info); } catch (e) { console.warn("[jobs] cb error:", e); }
                _save();
            },
            onPreview: function (data) {
                console.log("[jobs] onPreview called for job", job.id, "type:", job.type, "data:", data ? {url: data.url ? data.url.substring(0,60) : null, mime: data.mime, fromNode: data.fromNode} : null, "has _cbs.onPreview:", !!job._cbs.onPreview);
                if (data && data.url) {
                    job.previewUrl = data.url;
                    job.meta._previewFromNode = !!data.fromNode;
                    _emit("preview", job, data);
                    if (job._cbs.onPreview) try { job._cbs.onPreview(job, data); } catch (e) { console.warn("[jobs] cb error:", e); }
                }
            },
            onComplete: function () {
                job.completedAt = Date.now();
                job.status = "Fetching results...";
                _emit("fetching", job);
                // Fetch history to get output URLs
                _fetchResults(job);
            },
            onExecutionError: function (errInfo) {
                // Store on the job so _fetchResults can detect it
                job._executionError = errInfo;
            },
        });

        // Safety timeout
        setTimeout(function () {
            if (_jobs[job.id] && !job.completedAt) {
                SB.comfyWs.untrack(job.promptId);
                job.error = "Timed out";
                job.status = "Timed out";
                _emit("error", job);
                if (job._cbs.onError) try { job._cbs.onError(job); } catch (e) {}
                _cleanup(job);
            }
        }, 15 * 60 * 1000);

        return job.id;
    }

    /**
     * Fetch results from ComfyUI history after job completes.
     */
    async function _fetchResults(job) {
        var apiBase = SB.getApiBaseUrl();
        var comfy = job.comfyUrl;
        try {
            var histRes = await fetch(
                apiBase + "/api/history/" + job.promptId + "?by_node=true",
                { headers: { "x-comfyui-url": comfy, "x-comfyui-client-id": SB.comfyClientId } }
            );
            var histData = await histRes.json();
            var outputs = histData.outputs || [];

            // Extract actual seed from the execution graph
            var actualSeed = null;
            try {
                var rawEntry = (histData.raw || {})[job.promptId] || {};
                var graph = (rawEntry.prompt || [])[2] || {};
                // Seed nodes: 82 (image), 115/114 (video), 106 (edit)
                var seedNodes = ["82", "115", "114", "106"];
                for (var si = 0; si < seedNodes.length; si++) {
                    var sn = graph[seedNodes[si]];
                    if (sn && sn.inputs && sn.inputs.seed != null) { actualSeed = sn.inputs.seed; break; }
                    if (sn && sn.inputs && sn.inputs.noise_seed != null) { actualSeed = sn.inputs.noise_seed; break; }
                }
            } catch (e) {}

            // Build result based on job type
            var result = { outputs: outputs, seed: actualSeed, histData: histData };
            console.log("[jobs] _fetchResults job.type:", job.type, "promptId:", job.promptId);

            if (job.type === "video" || job.type === "transition" || job.type === "wan_svi" || job.type === "ltx_chain") {
                result.videoUrl = SB._extractVideoUrl(histData, job.promptId);
                console.log("[jobs] Extracted videoUrl:", result.videoUrl);
            } else if (job.type === "video_prompt") {
                // Text output from Ollama
                result.text = _extractTextOutput(histData, job.promptId);
            } else if (job.type.indexOf("edit") === 0 || job.type === "sam_segment" || job.type === "bg_remove") {
                var stage = job.type === "edit_camera" ? "edit_camera"
                          : job.type === "edit_inpaint" ? "edit_inpaint"
                          : job.type === "sam_segment" ? "sam_segment"
                          : job.type === "bg_remove" ? "bg_remove"
                          : "edit_instruct";
                result.editUrl = SB._extractEditUrl(histData, stage);
            } else {
                // Image generation
                result.imageUrl = outputs.length ? outputs[0] : null;
            }

            // Check if ComfyUI reported an execution error and we got no outputs
            if ((!outputs || !outputs.length) && job._executionError) {
                var errMsg = job._executionError.message || "ComfyUI execution failed";
                var errNode = job._executionError.node || "";
                console.error("[jobs] Generation failed:", errMsg, errNode ? "(" + errNode + ")" : "");
                job.error = errMsg;
                job.status = "Error: " + errMsg;
                _emit("error", job);
                if (job._cbs && job._cbs.onError) try { job._cbs.onError(job); } catch (e2) {}
                _cleanup(job);
                return;
            }

            job.result = result;
            job.status = "Done";
            job.percent = 100;
            _emit("complete", job, result);
            if (job._cbs && job._cbs.onComplete) try { job._cbs.onComplete(job, result); } catch (e2) { console.warn("[jobs] cb error:", e2); }

        } catch (e) {
            console.warn("[jobs] Failed to fetch results:", e);
            job.error = e.message;
            job.status = "Error: " + e.message;
            _emit("error", job);
            if (job._cbs && job._cbs.onError) try { job._cbs.onError(job); } catch (e2) {}
        }

        _cleanup(job);
    }

    function _extractTextOutput(histData, promptId) {
        var raw = histData.raw || {};
        var entry = raw[promptId] || {};
        var outputs = entry.outputs || {};
        // Node 9 = ShowText
        var node9 = outputs["9"] || {};
        if (node9.text) return Array.isArray(node9.text) ? node9.text.join("\n") : String(node9.text);
        // Fallback: scan all nodes
        for (var nid in outputs) {
            var n = outputs[nid];
            if (n.text) return Array.isArray(n.text) ? n.text.join("\n") : String(n.text);
        }
        return null;
    }

    function _cleanup(job) {
        // Remove from active jobs after a delay
        setTimeout(function () {
            delete _jobs[job.id];
            var lk = _legacyKey(job);
            if (lk) delete SB.activeJobs[lk];
            _save();
        }, 1000);
    }

    function _legacyKey(job) {
        if (job.shotIdx != null) return "shot:" + job.shotIdx + ":" + job.type;
        if (job.entityId) return "entity:" + job.entityId + ":" + job.type;
        return null;
    }

    // ---- Persistence ----

    function _save() {
        try {
            var serializable = {};
            for (var id in _jobs) {
                var j = _jobs[id];
                serializable[id] = {
                    id: j.id, type: j.type, shotIdx: j.shotIdx, entityId: j.entityId,
                    entityType: j.entityType, promptId: j.promptId, comfyUrl: j.comfyUrl,
                    percent: j.percent, status: j.status, previewUrl: j.previewUrl,
                    createdAt: j.createdAt, completedAt: j.completedAt,
                    meta: j.meta, error: j.error,
                };
            }
            SB.db.set("bw_active_jobs", JSON.stringify(serializable));
        } catch (e) {}
    }

    function _restore() {
        try {
            var raw = SB.db.get("bw_active_jobs");
            if (!raw) return;
            var saved = JSON.parse(raw);
            // Don't restore completed or old jobs (> 30 min)
            var cutoff = Date.now() - 30 * 60 * 1000;
            var toRetrack = [];
            for (var id in saved) {
                var j = saved[id];
                if (j.completedAt || j.createdAt < cutoff) continue;
                _jobs[id] = j;
                var lk = _legacyKey(j);
                if (lk) SB.activeJobs[lk] = j;
                toRetrack.push(j);
            }
            // Re-attach WebSocket tracking for in-flight jobs after page reload.
            // Use setTimeout so the WS connection and other modules are initialized.
            if (toRetrack.length) {
                setTimeout(function () {
                    toRetrack.forEach(function (job) {
                        if (!_jobs[job.id]) return; // already cleaned up
                        console.log("[jobs] Re-tracking restored job:", job.id, job.type, "promptId:", job.promptId);
                        job._restored = true; // flag so completion handler knows to save generically
                        SB.comfyWs.track(job.comfyUrl, SB.comfyClientId, job.promptId, {
                            onProgress: function (info) {
                                job.percent = info.percent || 0;
                                job.status = info.totalSteps ? ("Step " + info.step + "/" + info.totalSteps) : (info.percent + "%");
                                _emit("progress", job, info);
                                _save();
                            },
                            onPreview: function (data) {
                                if (data && data.url) {
                                    job.previewUrl = data.url;
                                    _emit("preview", job, data);
                                }
                            },
                            onComplete: function () {
                                job.completedAt = Date.now();
                                job.status = "Fetching results...";
                                _emit("fetching", job);
                                _fetchResults(job);
                            },
                            onExecutionError: function (errInfo) {
                                job._executionError = errInfo;
                            },
                        });
                    });
                }, 500);

                // Listen for completion of restored jobs to save results generically
                on("complete", function (job, result) {
                    if (!job._restored) return;
                    console.log("[jobs] Restored job completed:", job.id, job.type, result);

                    if (job.shotIdx != null) {
                        var shot = SB.state.storyboardShots[job.shotIdx];
                        if (!shot) return;

                        if (job.type === "video" || job.type === "transition") {
                            var videoUrl = result.videoUrl;
                            if (videoUrl) {
                                var step = shot._viewStep || 1;
                                var stepEntry = SB._mediaStep(shot, step);
                                stepEntry.videoUrl = videoUrl;
                                SB.saveStoryboardShots(SB.state.storyboardShots);
                                var stepImg = stepEntry.imageUrl || SB._currentStepImage(shot);
                                if (stepImg) SB.assets.addVideo(stepImg, videoUrl, "");
                            }
                        } else if (job.type === "image") {
                            var outs = result.outputs || [];
                            if (outs.length) {
                                SB._ensureMedia(shot);
                                shot.media["1"] = { imageUrl: outs[0], videoUrl: null, edits: [] };
                                shot._viewStep = 1;
                                SB.saveStoryboardShots(SB.state.storyboardShots);
                            }
                        }
                        SB.renderStoryboardPreview();
                    }
                });
            }
        } catch (e) { console.warn("[jobs] restore error:", e); }
    }

    // ---- Query API ----

    function getAll() {
        var list = [];
        for (var id in _jobs) list.push(_jobs[id]);
        return list;
    }

    function getActive() {
        return getAll().filter(function (j) { return !j.completedAt && !j.error; });
    }

    function getById(jobId) { return _jobs[jobId] || null; }

    function getForShot(shotIdx, type) {
        for (var id in _jobs) {
            var j = _jobs[id];
            if (j.shotIdx === shotIdx && (!type || j.type === type) && !j.completedAt && !j.error) return j;
        }
        return null;
    }

    function getForEntity(entityId, type) {
        for (var id in _jobs) {
            var j = _jobs[id];
            if (j.entityId === entityId && (!type || j.type === type) && !j.completedAt && !j.error) return j;
        }
        return null;
    }

    // ---- Cancel / Interrupt ----

    /**
     * Cancel a running or queued job.
     * Sends an interrupt to ComfyUI (stops the active generation) and/or
     * deletes the prompt from the queue (if it hasn't started yet).
     * Cleans up tracking state and emits a "cancel" event.
     *
     * @param {string} jobId - The internal job ID (e.g. "job_xxx")
     * @returns {Promise<boolean>} true if the cancel request succeeded
     */
    async function cancel(jobId) {
        var job = _jobs[jobId];
        if (!job) return false;

        var ok = false;
        try {
            // Try both: interrupt (stops currently executing) + queue cancel
            // (removes from queue). One or both will apply depending on state.
            var results = await Promise.all([
                SB.interruptGeneration(),
                SB.cancelQueuedPrompt(job.promptId),
            ]);
            ok = results[0] || results[1];
        } catch (e) {
            console.warn("[jobs] cancel error:", e);
        }

        // Clean up regardless of server response
        SB.comfyWs.untrack(job.promptId);
        job.error = "Cancelled";
        job.status = "Cancelled";
        job.completedAt = Date.now();
        _emit("cancel", job);
        if (job._cbs && job._cbs.onError) {
            try { job._cbs.onError(job); } catch (e) {}
        }
        _cleanup(job);
        return ok;
    }

    // ---- Init ----
    _restore();

    return {
        start: start,
        cancel: cancel,
        on: on,
        getAll: getAll,
        getActive: getActive,
        getById: getById,
        getForShot: getForShot,
        getForEntity: getForEntity,
    };
})();
