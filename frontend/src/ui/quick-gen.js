/**
 * quick-gen.js – Quick image param building, generation, inline preview, step chains.
 */
window.SB = window.SB || {};

// ---- Active generation tracking ----
// Tracks the currently generating entity so the preview can persist across
// navigation and form saves.  Shape: { type, entityId, jobId, percent, previewUrl }
SB._activeEntityGen = null;

/**
 * Build quick-image params for entity generation.
 * Thin wrapper around the shared _buildGenParams in gen-helpers.js.
 * Returns { params, meta } or null on error.
 */
// Quick-gen orientation (in-memory, cycled by the toggle near the quick button).
SB._quickGenOrientation = SB._quickGenOrientation || "portrait";
SB._orientGlyph = function (o) { return o === "landscape" ? "▭" : o === "square" ? "▢" : "▯"; };

SB._buildQuickParams = function (type, entity) {
    return SB._buildGenParams({ type: type, entity: entity, orientation: SB._quickGenOrientation || "portrait" });
};

// ---- Quick image generation with inline live preview ----

SB.generateQuickImageForEntity = async function (type, entityId, buttonEl) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Please configure backend API and ComfyUI URL first."); return; }

    var entityList = SB.loadEntities(type);
    var entity = entityList.find(function (e) { return e.id === entityId; });
    if (!entity) { alert("Entity not found."); return; }

    var result = SB._buildQuickParams(type, entity);
    if (!result) return;

    var params  = result.params;
    var genMeta = result.meta;

    buttonEl.disabled = true;
    var oldText = buttonEl.textContent;
    buttonEl.textContent = "Queuing\u2026";

    // Track active generation — destroy stale animator from previous gen
    if (SB._miniPreviewAnimator) {
        SB._miniPreviewAnimator.destroy();
        SB._miniPreviewAnimator = null;
    }
    SB._activeEntityGen = { type: type, entityId: entityId, jobId: null, percent: 0, previewUrl: null };

    // Show inline live preview in the step-result area
    SB._showInlinePreview(true);

    try {
        var queueUrl = apiBase + "/api/queue";
        var res = await fetch(queueUrl, {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({ stage: "image_first", params: params }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);

        var promptId = data.prompt_id;
        var clientId = data.client_id;
        var latentPrefix = data.latent_prefix || null;

        buttonEl.textContent = "Generating\u2026 0%";

        var jobId = SB.jobs.start({
            type: "image", entityId: entityId, entityType: type,
            comfyUrl: comfy, clientId: clientId, promptId: promptId,
            meta: { latentPrefix: latentPrefix },
            onProgress: function (job, info) {
                try {
                    if (buttonEl && buttonEl.isConnected) {
                        buttonEl.textContent = "Generating\u2026 " + info.percent + "%";
                    }
                    if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent;
                    SB._updateInlineProgress(info.percent);
                    SB._updateMiniPreviewProgress(info.percent);
                } catch (e) { /* DOM gone, ignore */ }
            },
            onPreview: function (job, pvData) {
                try {
                    if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                    SB._updateInlinePreviewImage(pvData.url);
                    SB._updateMiniPreviewImage(pvData.url);
                } catch (e) { /* ignore */ }
            },
            onComplete: function (job, result) {
                var outs = result.outputs || [];
                var actualSeed = result.seed != null ? result.seed : params.seed;

                var storedParams = Object.assign({}, params, {
                    seed: actualSeed,
                    _latent_prefix: latentPrefix,
                    _step1_prompt_id: promptId,
                });

                if (outs.length) {
                    // Store step 1 output for the step section display
                    var entityKey = SB.entityKey(type, entityId);
                    if (!SB.lastStepOutputs[entityKey]) SB.lastStepOutputs[entityKey] = {};
                    SB.lastStepOutputs[entityKey]["1"] = outs;
                    // Store generation params for step 2/3 chaining
                    SB._lastEntityGenParams = SB._lastEntityGenParams || {};
                    SB._lastEntityGenParams[entityKey] = storedParams;
                    SB._lastEntityGenMeta = SB._lastEntityGenMeta || {};
                    SB._lastEntityGenMeta[entityKey] = genMeta;

                    outs.forEach(function (url) {
                        SB.assets.add({
                            url: url,
                            type: "image",
                            sourceEntity: genMeta,
                            params: Object.assign({}, storedParams, { _step: 1 }),
                        });
                    });
                    // Clear active-gen BEFORE refreshing the preview, otherwise
                    // renderEntityPreview still sees a live generation and re-draws
                    // the frozen "Generating" inline preview instead of the result.
                    SB._activeEntityGen = null;
                    if (SB.state.activeEntity && SB.state.activeEntity[type] === entityId) {
                        // Lightweight refresh: update card thumbnails + preview
                        // WITHOUT rebuilding the entire editor (which destroys
                        // the inline child hierarchy / nav state).
                        SB._refreshEntityCardThumbs(type);
                        SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));
                    }
                }
                SB._activeEntityGen = null;
                try {
                    SB._showInlinePreview(false);
                    SB._completeMiniPreview();
                    if (buttonEl && buttonEl.isConnected) {
                        buttonEl.disabled = false;
                        buttonEl.textContent = oldText;
                    }
                } catch (e) { /* DOM gone, ignore */ }
            },
            onError: function (job) {
                SB._activeEntityGen = null;
                var msg = (job && job.error) || "Generation failed";
                console.error("[quick-gen] error:", msg);
                alert("Image generation failed: " + msg);
                try {
                    SB._showInlinePreview(false);
                    SB._completeMiniPreview();
                    if (buttonEl && buttonEl.isConnected) {
                        buttonEl.disabled = false;
                        buttonEl.textContent = oldText;
                    }
                } catch (e) { /* ignore */ }
            },
        });
        if (SB._activeEntityGen) SB._activeEntityGen.jobId = jobId;

    } catch (err) {
        console.error(err);
        alert("Error talking to backend: " + err.message);
        SB._showInlinePreview(false);
        buttonEl.disabled = false;
        buttonEl.textContent = oldText;
    }
};

// ---- Inline live preview (renders inside .step-result) ----

SB._showInlinePreview = function (show) {
    var container = document.querySelector(".step-result");
    if (!container) return;

    if (show) {
        container.innerHTML =
            '<div class="inline-preview">' +
                '<div class="inline-preview-header">' +
                    '<span>Generating</span>' +
                    '<span class="inline-preview-pct" id="inlinePreviewPct">0%</span>' +
                    '<button class="btn btn-ghost btn-small inline-preview-cancel" id="inlinePreviewCancel" title="Cancel generation">Cancel</button>' +
                '</div>' +
                '<div class="inline-preview-bar-track">' +
                    '<div class="inline-preview-bar-fill" id="inlinePreviewBar" style="width:0%"></div>' +
                '</div>' +
                '<div class="inline-preview-img-wrap">' +
                    '<img id="inlinePreviewImg" src="" alt="latent preview" />' +
                '</div>' +
            '</div>';
        var cancelBtn = container.querySelector("#inlinePreviewCancel");
        if (cancelBtn) {
            cancelBtn.addEventListener("click", function () {
                SB._cancelActiveGeneration();
                SB._showInlinePreview(false);
            });
        }
    } else {
        // Clean up blob URLs
        var img = document.getElementById("inlinePreviewImg");
        if (img && img.src && img.src.startsWith("blob:")) {
            URL.revokeObjectURL(img.src);
        }
        // Don't clear — let renderEntityPreview handle the next redraw
    }
};

SB._updateInlineProgress = function (pct) {
    var bar = document.getElementById("inlinePreviewBar");
    var label = document.getElementById("inlinePreviewPct");
    if (bar) bar.style.width = pct + "%";
    if (label) label.textContent = pct + "%";
};

SB._updateInlinePreviewImage = function (objectUrl) {
    var img = document.getElementById("inlinePreviewImg");
    if (!img) return;
    if (img.src && img.src.startsWith("blob:")) {
        URL.revokeObjectURL(img.src);
    }
    img.src = objectUrl;
    img.style.display = "";
};

// ---- Sequential step chain generation ----

/**
 * Run generation steps up to targetStep (1, 2, or 3) sequentially.
 * If step 1 has no output yet, generates step 1 first. Then step 2, then step 3 as needed.
 * Each step waits for the previous to complete before starting.
 *
 * @param {string} type - Entity type
 * @param {string} entityId - Entity ID
 * @param {number} targetStep - 1, 2, or 3
 * @param {HTMLElement} buttonEl - Button to show progress on
 */
SB.generateEntityStepChain = async function (type, entityId, targetStep, buttonEl, rerun) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Please configure backend API and ComfyUI URL first."); return; }

    var entityKey = SB.entityKey(type, entityId);
    var stepOutputs = SB.lastStepOutputs[entityKey] || {};
    var genParams = (SB._lastEntityGenParams || {})[entityKey];
    var genMeta = (SB._lastEntityGenMeta || {})[entityKey];

    buttonEl.disabled = true;
    if (SB._miniPreviewAnimator) {
        SB._miniPreviewAnimator.destroy();
        SB._miniPreviewAnimator = null;
    }
    SB._activeEntityGen = { type: type, entityId: entityId, jobId: null, percent: 0, previewUrl: null };
    SB._showInlinePreview(true);

    try {
        // ---- Step 1: generate if not done ----
        if (!stepOutputs["1"] || !stepOutputs["1"].length || !genParams) {
            SB._updateInlineProgress(0);
            SB._updateInlineLabel("Step 1 of " + targetStep + "...");

            var entityList = SB.loadEntities(type);
            var entity = entityList.find(function (e) { return e.id === entityId; });
            if (!entity) throw new Error("Entity not found");

            var result = SB._buildQuickParams(type, entity);
            if (!result) throw new Error("Could not build params");

            var params = result.params;
            genMeta = result.meta;

            // Re-run always rolls a fresh seed, even if a fixed seed is set globally.
            if (rerun) params.seed = SB._randomSeed();

            var res1 = await fetch(apiBase + "/api/queue", {
                method: "POST",
                headers: SB.comfyHeaders(),
                body: JSON.stringify({ stage: "image_first", params: params }),
            });
            var data1 = await res1.json();
            if (!res1.ok) throw new Error(data1.error || "Step 1 queue failed");

            var latentPrefix = data1.latent_prefix || null;

            var step1Outs = await new Promise(function (resolve, reject) {
                SB.jobs.start({
                    type: "image", entityId: entityId, entityType: type,
                    comfyUrl: comfy, clientId: data1.client_id, promptId: data1.prompt_id,
                    onProgress: function (job, info) {
                        try {
                            if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent;
                            SB._updateInlineProgress(info.percent);
                            SB._updateInlineLabel("Step 1 — " + info.percent + "%");
                            SB._updateMiniPreviewProgress(info.percent, "Step 1 — " + info.percent + "%");
                        } catch (e) {}
                    },
                    onPreview: function (job, pvData) {
                        try {
                            if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                            SB._updateInlinePreviewImage(pvData.url);
                            SB._updateMiniPreviewImage(pvData.url);
                        } catch (e) {}
                    },
                    onComplete: function (job, r) {
                        var actualSeed = r.seed != null ? r.seed : params.seed;
                        genParams = Object.assign({}, params, {
                            seed: actualSeed,
                            _latent_prefix: latentPrefix,
                            _step1_prompt_id: data1.prompt_id,
                        });
                        resolve(r.outputs || []);
                    },
                    onError: function () { reject(new Error("Step 1 failed")); },
                });
            });

            if (!SB.lastStepOutputs[entityKey]) SB.lastStepOutputs[entityKey] = {};
            SB.lastStepOutputs[entityKey]["1"] = step1Outs;
            SB._lastEntityGenParams = SB._lastEntityGenParams || {};
            SB._lastEntityGenParams[entityKey] = genParams;
            SB._lastEntityGenMeta = SB._lastEntityGenMeta || {};
            SB._lastEntityGenMeta[entityKey] = genMeta;

            // Save step 1 to asset registry
            step1Outs.forEach(function (url) {
                SB.assets.add({ url: url, type: "image", sourceEntity: genMeta, params: Object.assign({}, genParams, { _step: 1 }) });
            });

            stepOutputs = SB.lastStepOutputs[entityKey];
        }

        if (targetStep < 2) { _finishChain(); return; }

        // ---- Step 2 & 3: use shared refinement helper ----
        SB._updateInlineProgress(0);
        SB._updateInlineLabel("Step 2 of " + targetStep + "...");

        var step1Base = (SB.lastStepOutputs[entityKey]["1"] || [])[0];

        // Re-running an existing step 2/3 rolls a fresh seed so it produces a
        // new variation rather than the identical cached refinement.
        if (rerun && targetStep >= 2) {
            genParams = Object.assign({}, genParams, { seed: SB._randomSeed() });
            SB._lastEntityGenParams[entityKey] = genParams;
        }

        var refResult = await SB._runRefinement({
            targetStep: targetStep,
            params: genParams,
            steps: stepOutputs,
            entityId: entityId, entityType: type,   // resume-save target on refresh
            step2PromptId: genParams._step2_prompt_id || null,
            onProgress: function (stepLabel, pct) {
                try {
                    SB._updateInlineProgress(pct);
                    SB._updateInlineLabel(stepLabel + " — " + pct + "%");
                } catch (e) {}
            },
            onPreview: function (stepLabel, url) {
                try {
                    SB._updateInlinePreviewImage(url);
                } catch (e) {}
            },
            onStepComplete: function (stepNum, outs) {
                SB.lastStepOutputs[entityKey][String(stepNum)] = outs;
                genParams._step2_prompt_id = refResult ? refResult.step2PromptId : genParams._step2_prompt_id;
                // Save refined outputs to asset registry
                outs.forEach(function (url) {
                    SB.assets.add({ url: url, type: "image", sourceEntity: genMeta, params: Object.assign({}, genParams, { _step: stepNum }) });
                });
            },
        });

        // Persist step2 prompt ID for future step 3 calls
        if (refResult.step2PromptId) genParams._step2_prompt_id = refResult.step2PromptId;
        SB._lastEntityGenParams[entityKey] = genParams;

        _finishChain();

    } catch (err) {
        console.error("Step chain error:", err);
        SB._activeEntityGen = null;
        SB._showInlinePreview(false);
        SB._completeMiniPreview();
        buttonEl.disabled = false;
        buttonEl.textContent = SB.icon("sparkles", 14);
        alert("Generation error: " + err.message);
    }

    function _finishChain() {
        SB._activeEntityGen = null;
        SB._showInlinePreview(false);
        SB._completeMiniPreview();
        SB.lastStepSelected[entityKey] = String(targetStep);
        if (buttonEl && buttonEl.isConnected) {
            buttonEl.disabled = false;
            buttonEl.textContent = SB.icon("sparkles", 14);
        }
        if (SB.state.activeEntity && SB.state.activeEntity[type] === entityId) {
            SB._refreshEntityCardThumbs(type);
            SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));
        }
    }
};

SB._updateInlineLabel = function (text) {
    var label = document.getElementById("inlinePreviewPct");
    if (label) label.textContent = text;
};

// ---- Floating mini-preview overlay ----
// Shown when navigating away from an entity that has an active generation.

SB._showMiniPreview = function () {
    if (document.getElementById("miniPreviewOverlay")) return; // already showing
    var gen = SB._activeEntityGen;
    if (!gen) return;
    // Don't show mini-preview if the shot detail overlay is open — it has its own progress UI
    if (document.getElementById("shotDetailOverlay")) return;

    var label = gen.label || "";
    if (!label) {
        try {
            var allEntities = SB.loadEntities(gen.type);
            var entity = allEntities.find(function (e) { return e.id === gen.entityId; });
            label = entity ? entity.tag : gen.entityId;
        } catch (e) { label = gen.entityId || "Generating"; }
    }

    var overlay = document.createElement("div");
    overlay.id = "miniPreviewOverlay";
    overlay.className = "mini-preview-overlay";
    overlay.innerHTML =
        '<div class="mini-preview-header">' +
            '<span class="mini-preview-label">' + SB.escapeHtml(label) + '</span>' +
            '<span class="mini-preview-pct" id="miniPreviewPct">' + (gen.percent || 0) + '%</span>' +
            '<span class="mini-preview-cancel" id="miniPreviewCancel" title="Cancel generation">✕</span>' +
        '</div>' +
        '<div class="mini-preview-bar-track">' +
            '<div class="mini-preview-bar-fill" id="miniPreviewBar" style="width:' + (gen.percent || 0) + '%"></div>' +
        '</div>' +
        '<div class="mini-preview-img-wrap">' +
            '<img id="miniPreviewImg" src="' + (gen.previewUrl || '') + '" alt="preview" />' +
        '</div>' +
        '<div class="mini-preview-resize" id="miniPreviewResize" title="Drag to resize"></div>';
    // Restore the user's last chosen width.
    try {
        var savedW = parseInt(SB.db && SB.db.get && SB.db.get("bw_mini_preview_w"), 10);
        if (savedW && savedW >= 120) overlay.style.width = savedW + "px";
    } catch (e) {}
    document.body.appendChild(overlay);

    // ── Resize (corner handle, independent of drag-to-move) ──
    var _resizeState = null;
    var resizeHandle = overlay.querySelector("#miniPreviewResize");
    if (resizeHandle) {
        resizeHandle.addEventListener("mousedown", function (e) {
            e.preventDefault();
            e.stopPropagation();
            _resizeState = { startX: e.clientX, startW: overlay.offsetWidth };
        });
    }
    document.addEventListener("mousemove", function (e) {
        if (!_resizeState) return;
        var w = Math.max(120, Math.min(560, _resizeState.startW + (e.clientX - _resizeState.startX)));
        overlay.style.width = w + "px";
    });
    document.addEventListener("mouseup", function () {
        if (!_resizeState) return;
        _resizeState = null;
        try { if (SB.db && SB.db.set) SB.db.set("bw_mini_preview_w", String(overlay.offsetWidth)); } catch (e) {}
    });

    // Cancel button — interrupt ComfyUI and clean up
    overlay.querySelector("#miniPreviewCancel").addEventListener("click", function (e) {
        e.stopPropagation();
        SB._cancelActiveGeneration();
        SB._hideMiniPreview();
    });

    // ── Drag-to-move + click-to-navigate ──
    var _dragState = null;
    var DRAG_THRESHOLD = 5; // px before drag starts (vs click)

    overlay.addEventListener("mousedown", function (e) {
        if (e.target.closest(".mini-preview-dismiss")) return; // let dismiss handle itself
        if (e.target.closest(".mini-preview-resize")) return;  // resize handle owns this
        e.preventDefault();
        var rect = overlay.getBoundingClientRect();
        _dragState = {
            startX: e.clientX, startY: e.clientY,
            offsetX: e.clientX - rect.left,
            offsetY: e.clientY - rect.top,
            dragged: false,
        };
    });

    document.addEventListener("mousemove", function (e) {
        if (!_dragState) return;
        var dx = e.clientX - _dragState.startX;
        var dy = e.clientY - _dragState.startY;
        if (!_dragState.dragged && Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD) return;
        _dragState.dragged = true;
        // Switch from bottom/right positioning to top/left for free movement
        overlay.style.bottom = "auto";
        overlay.style.right = "auto";
        overlay.style.left = Math.max(0, Math.min(window.innerWidth - overlay.offsetWidth, e.clientX - _dragState.offsetX)) + "px";
        overlay.style.top = Math.max(0, Math.min(window.innerHeight - overlay.offsetHeight, e.clientY - _dragState.offsetY)) + "px";
        overlay.style.transform = "none"; // disable hover scale while dragging
    });

    document.addEventListener("mouseup", function (e) {
        if (!_dragState) return;
        var wasDrag = _dragState.dragged;
        _dragState = null;
        if (wasDrag) return; // was a drag, don't fire click action

        // It was a click — navigate to the right context
        SB._miniPreviewNavigate();
    });

    // Touch support for drag
    overlay.addEventListener("touchstart", function (e) {
        if (e.target.closest(".mini-preview-dismiss")) return;
        if (e.touches.length !== 1) return;
        var touch = e.touches[0];
        var rect = overlay.getBoundingClientRect();
        _dragState = {
            startX: touch.clientX, startY: touch.clientY,
            offsetX: touch.clientX - rect.left,
            offsetY: touch.clientY - rect.top,
            dragged: false,
        };
    }, { passive: true });

    overlay.addEventListener("touchmove", function (e) {
        if (!_dragState || e.touches.length !== 1) return;
        var touch = e.touches[0];
        var dx = touch.clientX - _dragState.startX;
        var dy = touch.clientY - _dragState.startY;
        if (!_dragState.dragged && Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD) return;
        _dragState.dragged = true;
        e.preventDefault();
        overlay.style.bottom = "auto";
        overlay.style.right = "auto";
        overlay.style.left = Math.max(0, Math.min(window.innerWidth - overlay.offsetWidth, touch.clientX - _dragState.offsetX)) + "px";
        overlay.style.top = Math.max(0, Math.min(window.innerHeight - overlay.offsetHeight, touch.clientY - _dragState.offsetY)) + "px";
        overlay.style.transform = "none";
    }, { passive: false });

    overlay.addEventListener("touchend", function (e) {
        if (!_dragState) return;
        var wasDrag = _dragState.dragged;
        _dragState = null;
        if (wasDrag) return;

        SB._miniPreviewNavigate();
    });
};

SB._hideMiniPreview = function () {
    // Drop any preserved navigation target — the overlay is going away.
    SB._lastGenNav = null;
    // Clean up frame animator
    if (SB._miniPreviewAnimator) {
        SB._miniPreviewAnimator.destroy();
        SB._miniPreviewAnimator = null;
    }
    var el = document.getElementById("miniPreviewOverlay");
    if (el) {
        // Don't revoke the frame blob — the inline panel preview may still be
        // showing the same URL; revoking it would break that view.
        el.remove();
    }
};

/**
 * Navigate to the correct context when the mini-preview is clicked.
 * Entity generations → switch to entity panel. Shot edits → open shot detail.
 */
SB._miniPreviewNavigate = function () {
    // Fall back to the last gen's target when the gen state has been cleared
    // (the overlay can outlive _activeEntityGen — see _endGenTracking).
    var g = SB._activeEntityGen || SB._lastGenNav;
    if (!g) { SB._hideMiniPreview(); return; }

    // Drive navigation off the persisted returnTo descriptor when present (it
    // survives a page refresh); fall back to the live gen fields otherwise.
    var rt = g.returnTo || null;
    var source     = (rt && rt.source) || g.source;
    var shotIdx    = (rt && rt.shotIdx != null) ? rt.shotIdx : g.shotIdx;
    var entityId   = (rt && rt.entityId) || g.entityId;
    var entityType = (rt && rt.entityType) || g.type;
    var charRefMode = rt ? rt.charRefMode : null;

    if (source === "shot" && shotIdx != null && shotIdx >= 0) {
        // Shot-level generation/edit — navigate to storyboard and open shot detail
        SB._hideMiniPreview();
        SB.setActiveFeature("storyboard");
        SB._showShotDetail(shotIdx);
        return;
    }

    if (entityId && entityType && entityType !== "job") {
        // Entity-level generation — switch to the entity panel.
        if (SB.state && SB.state.activeEntity) SB.state.activeEntity[entityType] = entityId;

        if (entityType === "characters") {
            // Restore the inline view that was active when the gen started so the
            // click returns to it (showcase / char-views / ref-sheet) instead of
            // the default A-Pose panel.
            if (!charRefMode && SB._showcaseSession && SB._showcaseSession.entityId === entityId) {
                charRefMode = "showcase";
            }
            if (charRefMode) {
                SB._charRefMode = charRefMode;
                // Prevent entity-panels from resetting _charRefMode when the
                // panel renders for a "different" last-entity after a refresh.
                SB._charRefLastEntityId = entityId;
            }
        }

        SB.setActiveFeature(entityType);

        // The showcase view's render() bails on a null session (lost on refresh);
        // open() reconstructs it from the persisted bw_showcase_* record.
        if (charRefMode === "showcase" && SB.showcaseUI && SB.showcaseUI.open) {
            try {
                var ent = SB.loadEntities("characters").find(function (e) { return e.id === entityId; });
                if (ent) SB.showcaseUI.open(ent);
            } catch (e) {}
        }
        // We've navigated to the target view; dismiss the floating overlay so the
        // inline preview takes over (syncMiniPreview re-shows it if still needed).
        SB._hideMiniPreview();
        return;
    }

    // Unknown source — just dismiss
    SB._hideMiniPreview();
};

/**
 * Mark the mini-preview as completed — show a done badge, keep it visible
 * until the user clicks it or dismisses it. If no overlay is showing, no-op.
 */
SB._completeMiniPreview = function () {
    // Stop frame animation — keep last frame visible
    if (SB._miniPreviewAnimator) {
        SB._miniPreviewAnimator.stop();
    }

    var el = document.getElementById("miniPreviewOverlay");
    if (!el) return; // overlay not visible, nothing to do

    el.classList.add("mini-preview-overlay--done");

    // Replace progress bar with "Done" label
    var bar = el.querySelector(".mini-preview-bar-track");
    if (bar) bar.style.display = "none";
    var pct = el.querySelector("#miniPreviewPct");
    if (pct) { pct.textContent = "✓ Done"; pct.style.color = "#34d399"; }

    // Add a dismiss X button
    var dismiss = document.createElement("span");
    dismiss.className = "mini-preview-dismiss";
    dismiss.textContent = "✕";
    dismiss.addEventListener("click", function (e) {
        e.stopPropagation();
        SB._hideMiniPreview();
    });
    var header = el.querySelector(".mini-preview-header");
    if (header) header.appendChild(dismiss);
};

SB._updateMiniPreviewProgress = function (pct, labelText) {
    var bar = document.getElementById("miniPreviewBar");
    var label = document.getElementById("miniPreviewPct");
    if (bar) bar.style.width = pct + "%";
    if (label) label.textContent = labelText || (pct + "%");
};

SB._miniPreviewAnimator = null;

/**
 * Update the mini-preview overlay image.
 * @param {string} objectUrl - blob URL of the preview frame
 * @param {boolean} [useAnimator=false] - true for video previews (loop frames),
 *        false for image previews (just replace the src).
 */
SB._updateMiniPreviewImage = function (objectUrl, useAnimator) {
    var img = document.getElementById("miniPreviewImg");
    if (!img) return;

    if (useAnimator && SB.PreviewAnimator) {
        // Video previews: collect frames and loop them
        if (!SB._miniPreviewAnimator || SB._miniPreviewAnimator._img !== img) {
            // New img element — create fresh animator
            if (SB._miniPreviewAnimator) SB._miniPreviewAnimator.destroy();
            SB._miniPreviewAnimator = new SB.PreviewAnimator(img, { fps: 12 });
        }
        SB._miniPreviewAnimator.addFrame(objectUrl);
    } else {
        // Image previews: simple replacement. Don't revoke the previous blob —
        // it may be shared with the inline panel preview (would break it).
        img.src = objectUrl;
    }
};

/**
 * Start tracking a generation for the mini-preview overlay.
 * Call before SB.jobs.start(). Returns the gen object.
 * @param {string} label - display label (e.g. "Shot 3 — Inpaint")
 */
SB._startGenTracking = function (label, opts) {
    opts = opts || {};

    // Destroy the previous animator so frames from the last generation
    // don't bleed into this one (the animator persists across jobs because
    // _completeMiniPreview only calls .stop(), not .destroy()).
    if (SB._miniPreviewAnimator) {
        SB._miniPreviewAnimator.destroy();
        SB._miniPreviewAnimator = null;
    }

    var gen = {
        type: opts.type || "job",
        entityId: opts.entityId || null,
        jobId: null,
        percent: 0,
        previewUrl: null,
        label: label,
        source: opts.source || "shot",
        shotIdx: opts.shotIdx != null ? opts.shotIdx : null,
    };
    SB._activeEntityGen = gen;
    return gen;
};

/**
 * Finish tracking a generation — marks mini-preview done and clears state.
 */
SB._endGenTracking = function () {
    // Preserve the navigation target so clicking the "done" mini-preview still
    // returns to the right view after the gen state is cleared (e.g. between/
    // after showcase passes, where _endGenTracking runs but the overlay stays).
    if (SB._activeEntityGen) SB._lastGenNav = SB._activeEntityGen;
    SB._activeEntityGen = null;
    SB._completeMiniPreview();
};

/**
 * Cancel the active generation — interrupt ComfyUI + clean up job tracking.
 * Works whether or not _activeEntityGen.jobId was set, by falling back to
 * cancelling all active jobs.
 */
SB._cancelActiveGeneration = function () {
    var g = SB._activeEntityGen;
    if (g && g.jobId) {
        SB.jobs.cancel(g.jobId);
    } else {
        // jobId not set (common for shot-level gens) — cancel all active jobs
        var active = SB.jobs.getActive();
        for (var i = 0; i < active.length; i++) {
            SB.jobs.cancel(active[i].id);
        }
        // Belt-and-suspenders: also send a raw interrupt
        if (!active.length) SB.interruptGeneration();
    }
    SB._activeEntityGen = null;
};
