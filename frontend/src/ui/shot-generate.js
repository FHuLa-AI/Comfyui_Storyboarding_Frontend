/**
 * shot-generate.js — Shot image generation and refinement.
 */
window.SB = window.SB || {};

// ---- Generate image for a storyboard shot ----

SB.generateShotImage = async function (shotIdx, thumbEl) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Please configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) return;

    var renderMode = shot.renderMode || "scene";

    // Find the style entity to use as the "primary" entity for _buildGenParams
    var styleList = SB.loadEntities("styles");
    var selStyle = styleList.find(function (e) { return e.id === shot.styleId; }) || null;
    if (!selStyle) { alert("Shot needs a valid Style to generate."); return; }

    // Build params using the shared helper with explicit shot selections
    var result = SB._buildGenParams({
        type: "styles",
        entity: selStyle,
        renderMode: renderMode,
        orientation: shot.orientation || "portrait",
        expression: shot.expression || null,
        selections: {
            styles: shot.styleId,
            characters: shot.characterId,
            locations: shot.locationId,
            actions: shot.actionId,
        },
        ancestorHints: {
            characters: shot.characterAncestors,
            actions: shot.actionAncestors,
            locations: shot.locationAncestors,
        },
    });
    if (!result) return;

    var params = result.params;
    var shotMeta = result.meta;

    // Re-run ("Regenerate") forces a fresh seed even when a fixed seed is set globally.
    if (shot._forceRandomSeed) {
        params.seed = SB._randomSeed();
        delete shot._forceRandomSeed;
    }

    // Store render mode on the shot for export
    if (!shot.renderMode) shot.renderMode = "scene";

    // Show generating state
    thumbEl.innerHTML = '<span class="sb-create-icon sb-create-icon--spin">&#8987;</span>';
    thumbEl.style.pointerEvents = "none";

    try {
        var res = await fetch(apiBase + "/api/queue", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({ stage: "image_first", params: params }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);

        var promptId = data.prompt_id;
        var clientId = data.client_id;
        var latentPrefix = data.latent_prefix || null;

        // Helper: find the live thumb element for this shot index in the current DOM.
        // This survives DOM re-renders (adding shots, drag-drop, other completions).
        function _liveThumb(idx) {
            var card = SB.$("#generationPanel").querySelector('.card-pol[data-shot-idx="' + idx + '"]');
            return card ? card.querySelector(".card-pol-img") : null;
        }

        var _hasPreviewFrame = false; // track whether a preview frame has been shown
        SB._startGenTracking("Shot generate", { source: "shot", shotIdx: shotIdx });
        SB.jobs.start({
            type: "image",
            shotIdx: shotIdx,
            comfyUrl: comfy,
            clientId: clientId,
            promptId: promptId,
            meta: { renderMode: renderMode, latentPrefix: latentPrefix },
            onProgress: function (job, info) {
                if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                SB._updateMiniPreviewProgress(info.percent || 0);
                try {
                    var el = _liveThumb(job.shotIdx);
                    if (el) {
                        el.style.animation = "sb-pulse 1.5s ease-in-out infinite";
                        if (_hasPreviewFrame) {
                            // Preview image is showing — overlay the percentage
                            // without destroying the <img> element
                            var pctEl = el.querySelector(".sb-gen-pct-overlay");
                            if (!pctEl) {
                                pctEl = document.createElement("span");
                                pctEl.className = "sb-gen-pct-overlay";
                                el.style.position = "relative";
                                el.appendChild(pctEl);
                            }
                            pctEl.textContent = info.percent + "%";
                        } else {
                            el.innerHTML = '<div class="img-placeholder">' + info.percent + '%</div>';
                        }
                    }
                } catch (e) { /* DOM gone */ }
            },
            onPreview: function (job, pvData) {
                _hasPreviewFrame = true;
                if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                SB._updateMiniPreviewImage(pvData.url);
                try {
                    var el = _liveThumb(job.shotIdx);
                    if (el) {
                        el.innerHTML = '<img src="' + pvData.url + '" alt="" style="width:100%;height:100%;object-fit:cover;opacity:0.7;" />';
                        el.style.animation = "sb-pulse 1.5s ease-in-out infinite";
                    }
                } catch (e) { /* DOM gone */ }
            },
            onComplete: function (job, result) {
                SB._endGenTracking();
                var outs = result.outputs || [];
                console.log("[shot-gen] onComplete, outs:", outs.length, outs[0]);
                if (outs.length) {
                    var currentShot = SB.state.storyboardShots[shotIdx];
                    if (currentShot) {
                        currentShot.params = Object.assign({}, params, {
                            _latent_prefix: latentPrefix,
                            _step1_prompt_id: promptId,
                        });
                        if (result.seed != null) currentShot.params.seed = result.seed;

                        // Write to new media map structure
                        currentShot.media = {
                            "1": { imageUrl: outs[0], videoUrl: null, edits: [] },
                        };
                        currentShot._viewStep = 1;
                        console.log("[shot-gen] wrote shot.media:", JSON.stringify(currentShot.media));

                        // Save to unified asset registry
                        SB.assets.add({
                            url: outs[0],
                            type: "image",
                            shotIdx: shotIdx,
                            renderMode: renderMode,
                            sourceEntity: shotMeta,
                            params: currentShot.params,
                            sceneLabel: shot.sceneLabel || null,
                            expression: shot.expression || null,
                        });

                        currentShot._meta = shotMeta;
                        SB.saveStoryboardShots(SB.state.storyboardShots);
                        console.log("[shot-gen] saved shots, _bestImage:", SB._bestImage(currentShot));
                    }
                }
                SB.renderStoryboardPreview();
            },
            onError: function (job) {
                SB._endGenTracking();
                var msg = job.error || "Generation failed";
                console.error("[shot-gen] error:", msg);
                alert("Shot generation failed: " + msg);
                SB.renderStoryboardPreview();
            },
        });

    } catch (err) {
        console.error("Shot generation error:", err);
        alert("Error generating shot image: " + err.message);
        SB.renderStoryboardPreview();
    }
};


// ---- Random seed helper ----
SB._randomSeed = function () {
    // rgthree Seed nodes cap at 2^50 (1125899906842624)
    return Math.floor(Math.random() * 1125899906842624);
};

// ---- Refine a shot image (step 2/3) ----

SB._refineShotImage = async function (shotIdx, targetStep, overlay) {
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !shot.params) {
        alert("This shot doesn't have stored generation params.");
        return;
    }

    // Disable action buttons
    overlay.querySelectorAll(".shot-detail-actions button").forEach(function (b) { b.disabled = true; });

    SB._ensureMedia(shot);

    // Build a legacy-format steps object for _runRefinement compatibility
    var legacySteps = {};
    var media = shot.media;
    if (media["2"] && media["2"].imageUrl) legacySteps["2"] = [media["2"].imageUrl];
    if (media["3"] && media["3"].imageUrl) legacySteps["3"] = [media["3"].imageUrl];

    var previewOvl = overlay.querySelector("#shotPreviewOverlay");
    var previewImg = overlay.querySelector("#shotPreviewImg");
    var previewLbl = overlay.querySelector("#shotPreviewLabel");

    SB._startGenTracking("Refine step " + targetStep, { source: "shot", shotIdx: shotIdx });

    try {
        var refResult = await SB._runRefinement({
            targetStep: targetStep,
            params: shot.params,
            steps: legacySteps,
            shotIdx: shotIdx,   // so a refresh mid-refine resume-saves to the right step
            step2PromptId: shot._step2PromptId || null,
            onProgress: function (stepLabel, pct) {
                try {
                    if (previewOvl && previewOvl.isConnected) previewOvl.style.display = "";
                    if (previewLbl && previewLbl.isConnected) previewLbl.textContent = stepLabel + " — " + pct + "%";
                } catch (e) {}
            },
            onPreview: function (stepLabel, url) {
                try {
                    if (previewOvl && previewOvl.isConnected) previewOvl.style.display = "";
                    if (previewImg && previewImg.isConnected) previewImg.src = url;
                } catch (e) {}
            },
            onStepComplete: function (stepNum, outs) {
                var currentShot = SB.state.storyboardShots[shotIdx];
                if (currentShot && outs && outs.length) {
                    // Write to new media map structure
                    var stepEntry = SB._mediaStep(currentShot, stepNum);
                    stepEntry.imageUrl = outs[0];
                }
            },
        });

        // Persist step2 prompt ID for future step 3 calls
        if (refResult.step2PromptId) shot._step2PromptId = refResult.step2PromptId;

        SB._endGenTracking();
        SB.saveStoryboardShots(SB.state.storyboardShots);

        // Sync refined step(s) to the asset registry so the gallery sees them
        var stepEntry = shot.media && shot.media[String(targetStep)];
        if (stepEntry && stepEntry.imageUrl && shot.params) {
            SB.assets.add({
                url: stepEntry.imageUrl,
                type: "image",
                shotIdx: shotIdx,
                sourceEntity: shot._meta || null,
                params: Object.assign({}, shot.params, {
                    _step: targetStep,
                    _step1_prompt_id: shot.params._step1_prompt_id || null,
                }),
                sceneLabel: shot.sceneLabel || null,
                expression: shot.expression || null,
            });
        }

        shot._viewStep = targetStep;
        overlay.remove();
        SB._showShotDetail(shotIdx);

    } catch (err) {
        console.error("Shot refinement error:", err);
        SB._endGenTracking();
        alert("Refinement error: " + err.message);
        overlay.querySelectorAll(".shot-detail-actions button").forEach(function (b) { b.disabled = false; });
    }
};


