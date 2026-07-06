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

    // How long a finished (done/error/cancelled) job stays queryable in _jobs.
    // Views that re-render after completion can still show its final state
    // instead of losing track of it (the old 1s delete raced navigation).
    var RETAIN_MS = 5 * 60 * 1000;
    // Jobs older than this are never re-tracked on restore. Must match the
    // safety timeout in start() — heavy video passes legitimately run for
    // hours, and the old 30-min cutoff silently orphaned them on refresh.
    var MAX_JOB_AGE_MS = 3 * 60 * 60 * 1000;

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

        // Carry the active-gen label/source onto the job so the mini-preview can
        // be rebuilt for ANY job type on a page-refresh resume (see _restore).
        // Every gen path sets SB._activeEntityGen (via _startGenTracking or
        // directly) right before starting the job.
        if (SB._activeEntityGen) {
            var _g = SB._activeEntityGen;
            if (_g.label && !job.meta._genLabel) job.meta._genLabel = _g.label;
            if (_g.source && !job.meta._genSource) job.meta._genSource = _g.source;
            if (!_g.jobId) _g.jobId = job.id;
            // Persist the FULL navigation context so the mini-preview can not only
            // reappear but navigate back to the right view after a page refresh.
            // Built from the in-memory gen object (which carries entityId/shotIdx
            // even when the job itself wasn't given them — e.g. showcase video,
            // char-views, ref-sheet) plus the live inline-view mode.
            if (!job.meta._returnTo) {
                job.meta._returnTo = {
                    entityId:   _g.entityId != null ? _g.entityId : (job.entityId || null),
                    entityType: _g.type || job.entityType || null,
                    shotIdx:    _g.shotIdx != null ? _g.shotIdx : (job.shotIdx != null ? job.shotIdx : null),
                    source:     _g.source || null,
                    charRefMode: SB._charRefMode || null,
                };
            }
        }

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

        // Safety timeout — last-resort cleanup for a job that never reports back.
        // Very generous (3 h) because heavy video passes (e.g. the showcase
        // upscale pass) can run ~450s/step with model swaps + RIFE between chunks,
        // totalling well over an hour. Untracking too early kills the live
        // preview/progress, which is also what the idle-based waiters rely on.
        setTimeout(function () {
            if (_jobs[job.id] && !job.completedAt) {
                SB.comfyWs.untrack(job.promptId);
                job.error = "Timed out";
                job.status = "Timed out";
                _emit("error", job);
                if (job._cbs.onError) try { job._cbs.onError(job); } catch (e) {}
                _cleanup(job);
            }
        }, MAX_JOB_AGE_MS);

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
                // Seed nodes: 82 (image), 115/114 (video), 106 (edit).
                // Custom workflows carry their own seed node IDs in meta.
                var seedNodes = ["82", "115", "114", "106"];
                if (job.meta && job.meta.seedNodes && job.meta.seedNodes.length) {
                    seedNodes = job.meta.seedNodes.concat(seedNodes);
                }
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
            } else if (job.type === "custom") {
                // User-imported workflow — outputs are declared in the binding
                // definition and carried on the job meta ({ nodeId, kind }).
                var customOuts = (job.meta && job.meta.customOutputs) || [];
                result.custom = SB._extractCustomOutputs
                    ? SB._extractCustomOutputs(histData, job.promptId, customOuts)
                    : { images: outputs, videos: [], texts: [] };
                if (result.custom.images && result.custom.images.length) result.imageUrl = result.custom.images[0];
                if (result.custom.videos && result.custom.videos.length) result.videoUrl = result.custom.videos[0];
                if (result.custom.texts && result.custom.texts.length) result.text = result.custom.texts.join("\n");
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
        // Drop the legacy alias quickly — old callers treat presence in
        // SB.activeJobs as "still running".
        setTimeout(function () {
            var lk = _legacyKey(job);
            if (lk && SB.activeJobs[lk] && SB.activeJobs[lk].id === job.id) {
                delete SB.activeJobs[lk];
            }
            _save();
        }, 1000);
        // Keep the job itself queryable (getById / getAll) for RETAIN_MS so
        // views rendered after completion can still project its final state.
        setTimeout(function () {
            delete _jobs[job.id];
            _save();
        }, RETAIN_MS);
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

    /**
     * Save the result of a RESTORED job (one re-tracked after a page refresh)
     * into the right place — shot media, entity gallery, etc. Extracted from the
     * restore "complete" listener so each job type's save path is unit-testable.
     */
    function _applyRestoredResult(job, result) {
        // ── Custom (user-imported) workflow jobs ──
        if (job.type === "custom") {
            var c = result.custom || {};
            var wfName = (job.meta && job.meta.customName) || "custom workflow";
            (c.images || []).forEach(function (url) {
                SB.assets.add({ url: url, type: "image", sourceEntity: null,
                    prompt: wfName, params: { _customWorkflow: wfName, _restored: true } });
            });
            (c.videos || []).forEach(function (url) {
                SB.assets.add({ url: url, type: "video", sourceEntity: null,
                    prompt: wfName, params: { _customWorkflow: wfName, _restored: true } });
            });
            return;
        }

        // ── Shot-level jobs ──
        // Resolve the shot by STABLE ID first (meta.shotId): the storyboard
        // can be reordered while a job runs, so the recorded INDEX may point
        // at a different shot by completion/restore time. Index stays as the
        // legacy fallback for jobs started before shotId was recorded.
        var shot = null;
        if (job.meta && job.meta.shotId && SB.state.storyboardShots) {
            shot = SB.state.storyboardShots.find(function (s) {
                return s && s.id === job.meta.shotId;
            }) || null;
        }
        if (!shot && job.shotIdx != null && job.shotIdx >= 0) {
            shot = SB.state.storyboardShots[job.shotIdx];
        }
        if ((job.meta && job.meta.shotId) || (job.shotIdx != null && job.shotIdx >= 0)) {
            if (!shot) return;
            var shotIdxEff = SB.state.storyboardShots.indexOf(shot);
            if (shotIdxEff < 0) shotIdxEff = job.shotIdx;

            if (job.type === "video" || job.type === "transition" ||
                job.type === "wan_svi" || job.type === "ltx_chain") {
                // SVI extend chains resume through their own driver: it writes the
                // restored segment's outputs back onto the chain node (so the base
                // isn't re-rendered), continues any remaining segments, and
                // finalizes the UI. Skip the generic single-clip save when handled.
                if (job.type === "wan_svi" && job.meta && job.meta.sviExtend &&
                    SB._resumeSviExtendChain && SB._resumeSviExtendChain(job, result)) {
                    return;
                }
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
                    var refineStep = job.meta && job.meta._refine;
                    if (refineStep) {
                        // Refine step 2/3 — set just that step's image (preserving
                        // its video/edits), mirroring the live onStepComplete; do
                        // NOT clobber step 1.
                        var rEntry = SB._mediaStep(shot, refineStep);
                        rEntry.imageUrl = outs[0];
                        shot._viewStep = refineStep;
                    } else {
                        SB._ensureMedia(shot);
                        shot.media["1"] = { imageUrl: outs[0], videoUrl: null, edits: [] };
                        shot._viewStep = 1;
                        // Regional pass (two-phase staged shots): mark done so
                        // the shot panel's Regional button reflects it.
                        if (job.meta && job.meta._regional) shot._regionalDone = true;
                    }
                    SB.saveStoryboardShots(SB.state.storyboardShots);
                }
            } else if (job.type.indexOf("edit") === 0 ||
                       job.type === "sam_segment" || job.type === "bg_remove") {
                // Shot edits — save through the same path the live edit handlers
                // use when their overlay has closed (the overlay is always gone
                // after a refresh), so the restored result lands in the step's
                // edits array + asset registry.
                if (result.editUrl && SB._autoSaveEditResult) {
                    var editType = job.type.indexOf("edit_") === 0
                        ? job.type.slice("edit_".length) : job.type;
                    SB._autoSaveEditResult(result.editUrl, shotIdxEff, editType,
                        (job.meta && job.meta.editPrompt) || "");
                }
            }
            SB.renderStoryboardPreview();
            return;
        }

        // ── Entity-level jobs (quick-gen image, entity edits) ──
        // (Ref-sheet / per-cell view / showcase jobs carry their own
        // resume records and save through those paths.)
        if (job.entityId && job.entityType) {
            var t = job.entityType;
            var ent = (SB.loadEntities(t) || []).find(function (e) { return e.id === job.entityId; });
            if (job.type === "image") {
                var imgOuts = result.outputs || [];
                if (imgOuts.length) {
                    // Refine step 2/3 lands in its own step; an initial quick-gen
                    // image lands in step 1.
                    var eStep = (job.meta && job.meta._refine) ? job.meta._refine : 1;
                    var singular = { styles: "style", characters: "character", locations: "location", actions: "action" }[t];
                    var sourceEntity = {};
                    if (singular) sourceEntity[singular] = ent ? { id: ent.id, name: ent.name, tag: ent.tag } : { id: job.entityId };
                    imgOuts.forEach(function (url) {
                        SB.assets.add({ url: url, type: "image", sourceEntity: sourceEntity, params: { _step: eStep, _restored: true } });
                    });
                    var key = SB.entityKey(t, job.entityId);
                    if (!SB.lastStepOutputs[key]) SB.lastStepOutputs[key] = {};
                    SB.lastStepOutputs[key][String(eStep)] = imgOuts;
                }
            } else if (job.meta && job.meta._apose) {
                // A-Pose — save as an apose asset + into the character's
                // media.aposes, mirroring the live A-Pose completion handler
                // (a generic addEdit would mis-file it as an instruct edit).
                var aposeUrl = result.editUrl || (result.outputs && result.outputs.length ? result.outputs[0] : null);
                if (aposeUrl) {
                    var srcUrl = (job.meta && job.meta.sourceUrl) || null;
                    var charList = SB.loadEntities("characters") || [];
                    var charEntity = charList.find(function (e) { return e.id === job.entityId; });
                    if (charEntity && SB._ensureEntityMedia) {
                        var media = SB._ensureEntityMedia(charEntity);
                        media.aposes.push({
                            url: aposeUrl, sourceUrl: srcUrl,
                            prompt: (job.meta && job.meta.editPrompt) || "", createdAt: Date.now(),
                        });
                        media.activeAPoseIdx = media.aposes.length - 1;
                        SB.saveEntities("characters", charList);
                    }
                    SB.assets.add({
                        url: aposeUrl, type: "apose", renderMode: "sprite", parentUrl: srcUrl,
                        sourceEntity: {
                            style: null, action: null, location: null,
                            character: charEntity
                                ? { id: charEntity.id, name: charEntity.name, tag: charEntity.tag }
                                : { id: job.entityId },
                        },
                        expression: "default",
                    });
                }
            } else if (job.type.indexOf("edit") === 0 && result.editUrl) {
                var src = job.meta && job.meta.sourceUrl;
                if (src) SB.assets.addEdit(src, result.editUrl, job.type.replace("edit_", ""), (job.meta && job.meta.editPrompt) || "");
            }
            if (SB._activeEntityGen && SB._activeEntityGen.jobId === job.id) SB._activeEntityGen = null;
            try {
                if (SB.renderEntityGallery) SB.renderEntityGallery(t, job.entityId);
                if (SB.state.activeEntity && SB.state.activeEntity[t] === job.entityId && SB.renderEntityPreview) {
                    SB.renderEntityPreview(t, SB.getPreviewTitleForType(t));
                }
            } catch (e) { console.warn("[jobs] entity restore-save error:", e); }
        }
    }

    /**
     * Rebuild the SB._activeEntityGen tracking object from a job record.
     * Used on page-refresh restore AND by gen-progress.syncMini() when the
     * single-slot gen tracker was clobbered while jobs are still running.
     */
    function rebuildGenFromJob(job) {
        var rt = (job.meta && job.meta._returnTo) || null;
        return {
            type: (rt && rt.entityType) || job.entityType || job.type,
            entityId: (rt && rt.entityId) || job.entityId || null,
            shotIdx: (rt && rt.shotIdx != null) ? rt.shotIdx
                : (job.shotIdx != null ? job.shotIdx : null),
            source: (rt && rt.source) || (job.meta && job.meta._genSource) ||
                (job.shotIdx != null && job.shotIdx >= 0 ? "shot" : "entity"),
            label: (job.meta && job.meta._genLabel) || null,
            jobId: job.id,
            percent: job.percent || 0,
            previewUrl: job.previewUrl || null,
            returnTo: rt,
        };
    }

    function _restore() {
        try {
            var raw = SB.db.get("bw_active_jobs");
            if (!raw) return;
            var saved = JSON.parse(raw);
            // Don't restore completed jobs or jobs older than the max runtime
            // (matches the safety timeout — long video passes stay resumable).
            var cutoff = Date.now() - MAX_JOB_AGE_MS;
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
                // Restore the live mini-preview for the most recent in-flight job
                // of ANY type (quick-gen, shots, char-views, showcase, edits…),
                // rebuilding the gen-tracking context from the persisted job.
                var miniJob = null;
                toRetrack.forEach(function (j) {
                    if (!miniJob || (j.createdAt || 0) > (miniJob.createdAt || 0)) miniJob = j;
                });
                if (miniJob) {
                    // Prefer the persisted navigation descriptor (stamped in
                    // start()); fall back to the raw job fields for older records.
                    SB._activeEntityGen = rebuildGenFromJob(miniJob);
                }

                setTimeout(function () {
                    if (SB._activeEntityGen && SB._showMiniPreview) { try { SB._showMiniPreview(); } catch (e) {} }
                    toRetrack.forEach(function (job) {
                        if (!_jobs[job.id]) return; // already cleaned up
                        console.log("[jobs] Re-tracking restored job:", job.id, job.type, "promptId:", job.promptId);
                        job._restored = true; // flag so completion handler knows to save generically
                        SB.comfyWs.track(job.comfyUrl, SB.comfyClientId, job.promptId, {
                            // NOTE: restored jobs carry no per-job callbacks, so
                            // gen-progress.js paints their progress/preview (shot
                            // cards + mini-preview) from these emitted events.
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

                // Listen for completion of restored jobs to save results generically.
                on("complete", function (job, result) {
                    if (!job._restored) return;
                    console.log("[jobs] Restored job completed:", job.id, job.type, result);
                    _applyRestoredResult(job, result);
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
        return getAll().filter(function (j) { return isInProgress(j); });
    }

    // True only while a job is genuinely running — not done, not failed. A
    // just-completed job lingers in SB.activeJobs for ~1s (see _cleanup) before
    // it's deleted, so callers that read SB.activeJobs directly must use this to
    // avoid treating a finished job as still generating.
    function isInProgress(job) {
        return !!(job && !job.completedAt && !job.error);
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
    // NOTE: Do NOT call _restore() here. This IIFE runs at script-load time,
    // before SB.db.init() has populated the cache from IndexedDB, so the read
    // would always return null and in-flight jobs would be lost on refresh.
    // main.js calls SB.jobs.restore() after SB.db.init() resolves instead.

    return {
        start: start,
        cancel: cancel,
        on: on,
        restore: _restore,
        getAll: getAll,
        getActive: getActive,
        isInProgress: isInProgress,
        getById: getById,
        getForShot: getForShot,
        getForEntity: getForEntity,
        rebuildGenFromJob: rebuildGenFromJob,
        RETAIN_MS: RETAIN_MS,
        MAX_JOB_AGE_MS: MAX_JOB_AGE_MS,
        _applyRestoredResult: _applyRestoredResult,   // exposed for tests
        _applyResult: _applyRestoredResult,           // unified save path (live + restored)
    };
})();
