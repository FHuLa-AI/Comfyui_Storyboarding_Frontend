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

    // Placed characters become masked regions → moved out of the base prompt.
    var _placed = (shot.composition && shot.composition.placements) || [];
    var regionalCharIds = _placed.map(function (p) { return p.characterId; })
        .filter(function (id, i, a) { return id && a.indexOf(id) === i; });

    // Build params using the shared helper with explicit shot selections
    var result = SB._buildGenParams({
        type: "styles",
        entity: selStyle,
        renderMode: renderMode,
        orientation: shot.orientation || "portrait",
        expression: shot.expression || null,
        regionalCharIds: regionalCharIds,
        // The shot's composition is defined on the stage (pose/controlnets), so
        // skip the random composition/angle descriptors (quick-gen keeps them).
        skipCompAngle: true,
        attentionCouple: shot.attentionCouple,   // hard region separation (illustrious/anima)
        detailPass: shot.detailPass,   // detail pass on → drop regional char LoRAs from the global stack
        selections: {
            styles: shot.styleId,
            characters: SB.shotCharacterIds(shot),   // multi-character (phase 5)
            locations: shot.locationId,
            actions: shot.actionId,
        },
        ancestorHints: {
            characters: shot.characterAncestors,
            actions: shot.actionAncestors,
            locations: shot.locationAncestors,
        },
        // Composition builder segment prompts ("alice ducking, bob casting…")
        extraPrompt: SB.compositionBuilder
            ? SB.compositionBuilder.segmentPrompt(shot) : "",
    });
    if (!result) return;

    var params = result.params;
    var shotMeta = result.meta;

    // Composition builder pose stage → composite pose map rides along for
    // pose-conditioned workflows (bound via the pose_image feature-slot role).
    if (shot.composition && shot.composition.poseComposite) {
        params.pose_image = shot.composition.poseComposite;
    }

    // Scene depth map (builder depth slot) → depth-conditioned workflows
    // (e.g. the krea2 Control-LoRA branch). Other archs simply drop it.
    if (shot.depthMap) {
        params.depth_image = shot.depthMap;
    }

    // Scene edge map (builder canny slot) → union-ControlNet canny chain
    // (SDXL/Z-Image/Flux firstpass). Other archs simply drop it.
    if (shot.cannyMap) {
        params.canny_image = shot.cannyMap;
    }

    // Layout base + Identity passes (docs/multichar-architecture-2026-07-06):
    // the base samples ONE clean scene cond for any cast size — layout from
    // the stage pose CN. With 2+ placed characters, per-character IDENTITY
    // passes (masked detailers, each with ONLY that character's LoRA at full
    // strength + the style) are attached here so refine step 2 runs them on
    // the approved base. No attention patch, no masked conds — those softened
    // the sample (live A/B 2026-07-06).
    if (shot.regions && shot.regions.length >= 2 &&
        shot.detailPass !== false && params.model_arch === "illustrious") {
        var _segs = {};
        ((shot.composition && shot.composition.segments) || []).forEach(function (s) {
            _segs[s.characterId] = (s.prompt || "").trim();
        });
        var _detRegions = SB.buildDetailRegions({
            regions: shot.regions,
            resolvedChars: result.resolvedChars || [],
            style: result.resolvedStyle,
            segments: _segs,
            expression: shot.expression,
            parts: shot.detailParts,
            denoise: shot.detailDenoise,
        });
        if (_detRegions.length) params.detail_regions = _detRegions;
    }

    // Per-control ControlNet apply strength (union-ControlNet archs bind these
    // to nodes 222/232/242; other archs ignore them).
    if (shot.controlStrength) {
        if (shot.depthMap && shot.controlStrength.depth != null) {
            params.depth_strength = shot.controlStrength.depth;
        }
        if (shot.cannyMap && shot.controlStrength.canny != null) {
            params.canny_strength = shot.controlStrength.canny;
        }
        if (shot.composition && shot.composition.poseComposite && shot.controlStrength.pose != null) {
            params.pose_strength = shot.controlStrength.pose;
        }
    }

    // Per-control apply window (start/end percent) — user overrides.
    function _win(kind, active) {
        if (!active) return;
        var s = shot.controlStart, e = shot.controlEnd;
        if (s && s[kind] != null) params[kind + "_start"] = s[kind];
        if (e && e[kind] != null) params[kind + "_end"] = e[kind];
    }
    _win("depth", shot.depthMap);
    _win("canny", shot.cannyMap);
    _win("pose", shot.composition && shot.composition.poseComposite);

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

        // Regional-separation feedback: we asked for Attention Couple but the
        // backend didn't build it → it silently fell back to the bleed-prone
        // mask path. Tell the user why (missing ComfyUI-ppm, a stale backend,
        // or a non-illustrious/anima arch) instead of leaving them guessing.
        if (params.attention_couple && !data.attention_couple_built) {
            SB.toast("Attention Couple didn't engage — characters may bleed together. " +
                "Check ComfyUI-ppm is installed and the backend was restarted.");
        }

        var promptId = data.prompt_id;
        var clientId = data.client_id;
        var latentPrefix = data.latent_prefix || null;

        // NOTE: no onProgress/onPreview callbacks here — shot-card and
        // mini-preview painting is centralized in gen-progress.js, which
        // resolves the target elements at event time. That's what lets the
        // progress survive panel re-renders and navigation.
        SB._startGenTracking("Shot generate", { source: "shot", shotIdx: shotIdx });
        SB.jobs.start({
            type: "image",
            shotIdx: shotIdx,
            comfyUrl: comfy,
            clientId: clientId,
            promptId: promptId,
            // shotId: completion/restore resolve the shot by STABLE ID —
            // reordering the storyboard while the job runs must not misfile it.
            meta: { renderMode: renderMode, latentPrefix: latentPrefix, shotId: shot.id },
            onComplete: function (job, result) {
                SB._endGenTracking();
                var outs = result.outputs || [];
                console.log("[shot-gen] onComplete, outs:", outs.length, outs[0]);
                if (outs.length) {
                    var currentShot = SB.state.storyboardShots.find(function (s) {
                        return s && s.id === shot.id;
                    }) || SB.state.storyboardShots[shotIdx];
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


// ---- DEPRECATED (2026-07-06, layout-base architecture) ------------------
// _attachShotRegionParams + runRegionalPass belonged to the AC/masked
// regional pipeline, which measurably softened samples (see
// docs/multichar-architecture-2026-07-06.md). No UI calls them any more;
// kept temporarily for reference, delete on the next cleanup pass.
// ---- Regional conditioning params (shared by the regional pass) ----
// Attaches regions / attention_couple / detail_regions onto `params` from the
// shot + an arch-resolved _buildGenParams result. Region prompts are
// CHARACTER-ONLY (reference-exact: style + quality + scene live in the base
// prompt, which is also the AC patch's base_prompt); each region carries its
// character's LoRAs (they ride the masked conds as core hooks — the base
// stack already dropped them). Pure over its inputs — unit tested.
SB._attachShotRegionParams = function (shot, result, params) {
    // Separation needs TWO characters — a single region only dilutes guidance
    // (see gen-helpers regionalIds gate).
    if (!shot.regions || shot.regions.length < 2) return false;
    var _segs = {};
    ((shot.composition && shot.composition.segments) || []).forEach(function (s) {
        _segs[s.characterId] = (s.prompt || "").trim();
    });
    var _rchars = result.resolvedChars || [];
    var _regions = shot.regions.map(function (rg) {
        if (rg.prompt) return { prompt: rg.prompt, mask: rg.mask };   // legacy shots
        var rc = _rchars.find(function (c) { return c.id === rg.characterId; });
        // Region prompt = STYLE (desc + triggers) + character. The reference
        // keeps regions character-only, but its style lives in the checkpoint;
        // ours is trigger-worded style LoRAs — with the triggers absent from
        // the region conds, everything inside the (large) regions reverted to
        // the checkpoint's generic look (live-confirmed 2026-07-06). Quality
        // block + scene text still stay base-only.
        var prompt = SB.buildResolvedPrompt({
            style: result.resolvedStyle,
            characters: rc ? [rc] : [],
            expression: shot.expression || null,
            extra: _segs[rg.characterId] || "",
        });
        return { prompt: prompt, mask: rg.mask,
                 loras: rc ? SB.buildLoraStackList([rc]) : [] };
    }).filter(function (r) { return r.prompt && r.mask; });
    if (!_regions.length) return false;

    params.regions = _regions;
    if (result.attentionCouple) params.attention_couple = true;
    // Diagnostic: what each region actually ships with.
    console.log("[regions] AC=" + !!result.attentionCouple +
        " base=\"" + (params.resolved_prompt || "").slice(0, 120) + "…\"");
    _regions.forEach(function (r, i) {
        console.log("[region " + (i + 1) + "] loras=" +
            ((r.loras && r.loras.length) || 0) + " prompt=\"" + r.prompt + "\"");
    });
    // Masked path only: location rides the background layer (empty under AC).
    if (result.backgroundPrompt) params.background_prompt = result.backgroundPrompt;

    // Per-character detail pass (refine step 2, illustrious).
    if (shot.detailPass !== false && params.model_arch === "illustrious") {
        var _detRegions = SB.buildDetailRegions({
            regions: shot.regions,
            resolvedChars: _rchars,
            style: result.resolvedStyle,
            segments: _segs,
            expression: shot.expression,
            parts: shot.detailParts,
            denoise: shot.detailDenoise,
        });
        if (_detRegions.length) params.detail_regions = _detRegions;
    }
    return true;
};

// ---- Phase 2: the regional pass on an approved base ----
// Reference: regionalConditioningWith_v20 "Phase2_Generating image". Full
// regeneration (denoise 1.0) structurally locked to the APPROVED base image:
// the backend preprocesses pose (0.90) + depth (0.45) FROM the base in-graph
// (build_regional_pass) and swaps the latent for VAEEncode(base); we attach
// the regional conditioning (masked character conds + LoRA hooks + A8R8 AC).
// No stage maps are sent — structure comes from the base the user approved.
SB.runRegionalPass = async function (shotIdx, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Please configure backend API and ComfyUI URL first."); return; }
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) return;
    // Stable identity: the storyboard can be reordered while the job runs, so
    // completion/restore resolve the shot by ID — never by the stale index.
    var shotId = shot.id;
    var baseUrl = shot._baseImage ||
        (shot.media && shot.media["1"] && shot.media["1"].imageUrl) || null;
    if (!baseUrl) { alert("Generate (and approve) a base image first."); return; }
    if (!shot.regions || !shot.regions.length) { alert("This shot has no staged regions."); return; }

    var styleList = SB.loadEntities("styles");
    var selStyle = styleList.find(function (e) { return e.id === shot.styleId; }) || null;
    if (!selStyle) { alert("Shot needs a valid Style to generate."); return; }

    var _placed = (shot.composition && shot.composition.placements) || [];
    var regionalCharIds = _placed.map(function (p) { return p.characterId; })
        .filter(function (id, i, a) { return id && a.indexOf(id) === i; });

    var result = SB._buildGenParams({
        type: "styles",
        entity: selStyle,
        renderMode: shot.renderMode || "scene",
        orientation: shot.orientation || "portrait",
        expression: shot.expression || null,
        regionalCharIds: regionalCharIds,
        skipCompAngle: true,
        attentionCouple: shot.attentionCouple,
        detailPass: shot.detailPass,
        selections: {
            styles: shot.styleId,
            characters: SB.shotCharacterIds(shot),
            locations: shot.locationId,
            actions: shot.actionId,
        },
        ancestorHints: {
            characters: shot.characterAncestors,
            actions: shot.actionAncestors,
            locations: shot.locationAncestors,
        },
        extraPrompt: SB.compositionBuilder
            ? SB.compositionBuilder.segmentPrompt(shot) : "",
    });
    if (!result) return;
    if (result.acUnsupportedArch) {
        SB.toast("Attention Couple runs on illustrious only — this " +
            result.acUnsupportedArch + " shot used masked prompting (characters may blend).");
    }

    var params = result.params;
    params.base_image = baseUrl;
    SB._attachShotRegionParams(shot, result, params);
    // POSE: the stage skeleton composite (user-authored ground truth) — the
    // backend does NOT extract pose from the base (DWPose fails on dark /
    // stylized renders). DEPTH comes from the base server-side.
    if (shot.composition && shot.composition.poseComposite) {
        params.pose_image = shot.composition.poseComposite;
    }
    // User strengths/windows still win over the builder's reference defaults.
    if (shot.controlStrength) {
        if (shot.controlStrength.pose != null) params.pose_strength = shot.controlStrength.pose;
        if (shot.controlStrength.depth != null) params.depth_strength = shot.controlStrength.depth;
    }
    // Regional pass reuses the shot's seed lineage: fresh seed each run.
    params.seed = SB._randomSeed();

    try {
        var res = await fetch(apiBase + "/api/queue", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({ stage: "image_first", params: params }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
        if (params.attention_couple && !data.attention_couple_built) {
            SB.toast("Attention Couple didn't engage — characters may bleed together. " +
                "Check A8R8_ComfyUI_nodes is installed and the backend was restarted.");
        }
        var promptId = data.prompt_id;
        var latentPrefix = data.latent_prefix || null;

        // Keep the shot-detail overlay OPEN with the standard progress veil
        // (like refine) — the pass is fully job-tracked, so navigating away,
        // reordering shots, or refreshing never loses it (meta.shotId +
        // meta._regional drive the restored save in jobs._applyRestoredResult).
        var previewOvl = overlay ? overlay.querySelector("#shotPreviewOverlay") : null;
        var previewLbl = overlay ? overlay.querySelector("#shotPreviewLabel") : null;
        if (previewOvl) previewOvl.style.display = "flex";
        if (previewLbl) previewLbl.textContent = "Regional pass…";

        function _resolveShot() {
            var cur = SB.state.storyboardShots.find(function (s) {
                return s && s.id === shotId;
            }) || SB.state.storyboardShots[shotIdx] || null;
            return cur;
        }
        function _refreshDetail(cur) {
            if (overlay && overlay.isConnected) {
                var idx = SB.state.storyboardShots.indexOf(cur);
                overlay.remove();
                if (idx >= 0 && SB._showShotDetail) SB._showShotDetail(idx);
            }
        }

        SB._startGenTracking("Regional pass", { source: "shot", shotIdx: shotIdx });
        SB.jobs.start({
            type: "image",
            shotIdx: shotIdx,
            comfyUrl: comfy,
            clientId: data.client_id,
            promptId: promptId,
            meta: { renderMode: shot.renderMode || "scene", latentPrefix: latentPrefix,
                    shotId: shotId, _regional: true },
            onProgress: function (job, info) {
                try {
                    if (previewLbl && previewLbl.isConnected) {
                        previewLbl.textContent = "Regional pass — step " +
                            info.step + "/" + info.totalSteps;
                    }
                } catch (e) {}
            },
            onPreview: function (job, pvData) {
                if (!pvData || !pvData.url) return;
                try {
                    var img = overlay ? overlay.querySelector("#shotPreviewImg") : null;
                    if (img && img.isConnected) {
                        img.src = pvData.url;
                        img.style.display = "";
                    }
                } catch (e) {}
            },
            onComplete: function (job, jr) {
                SB._endGenTracking();
                var outs = jr.outputs || [];
                var cur = _resolveShot();
                if (cur && outs.length) {
                    cur.params = Object.assign({}, params, {
                        _latent_prefix: latentPrefix,
                        _step1_prompt_id: promptId,
                    });
                    if (jr.seed != null) cur.params.seed = jr.seed;
                    SB._ensureMedia(cur);
                    cur.media["1"] = { imageUrl: outs[0], videoUrl: null, edits: [] };
                    cur._viewStep = 1;
                    cur._regionalDone = true;
                    SB.assets.add({
                        url: outs[0], type: "image",
                        shotIdx: SB.state.storyboardShots.indexOf(cur),
                        renderMode: cur.renderMode || "scene",
                        sourceEntity: result.meta,
                        params: cur.params,
                        sceneLabel: cur.sceneLabel || null,
                        expression: cur.expression || null,
                    });
                    SB.saveStoryboardShots(SB.state.storyboardShots);
                }
                SB.renderStoryboardPreview();
                if (cur) _refreshDetail(cur);
            },
            onError: function (job) {
                SB._endGenTracking();
                alert("Regional pass failed: " + (job.error || "unknown error"));
                SB.renderStoryboardPreview();
                var cur = _resolveShot();
                if (cur) _refreshDetail(cur);
            },
        });
    } catch (err) {
        console.error("Regional pass error:", err);
        alert("Error running regional pass: " + err.message);
    }
};

// ---- Mask-debug preview: the EXACT refine/identity masks, rendered ----
// Queues build_mask_debug on the backend (no sampling) and shows the returned
// mask images in a grid overlay. Job-tracked like everything else.
SB._previewRefineMasks = async function (shotIdx, onDone) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !apiBase || !comfy) { if (onDone) onDone(); return; }
    var img = SB._currentStepImage ? SB._currentStepImage(shot)
        : (shot.media && shot.media["1"] && shot.media["1"].imageUrl);
    var detRegions = (shot.params && shot.params.detail_regions) || null;
    if (!detRegions || !detRegions.length || !img) {
        alert("Generate the shot first — mask preview needs the image + the identity regions.");
        if (onDone) onDone();
        return;
    }
    try {
        var res = await fetch(apiBase + "/api/refine/preview_masks", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({ params: {
                detail_regions: detRegions,
                input_image: img,
            } }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
        SB.jobs.start({
            type: "preprocess",
            shotIdx: shotIdx,
            comfyUrl: comfy,
            clientId: data.client_id,
            promptId: data.prompt_id,
            meta: { shotId: shot.id, _maskDebug: true, _genLabel: "Mask preview" },
            onComplete: function (job, jr) {
                if (onDone) onDone();
                var outs = jr.outputs || [];
                if (!outs.length) { alert("Mask preview produced no images."); return; }
                SB._showMaskDebugGrid(outs, shot);
            },
            onError: function (job) {
                if (onDone) onDone();
                alert("Mask preview failed: " + (job.error || "unknown error"));
            },
        });
    } catch (err) {
        if (onDone) onDone();
        alert("Mask preview error: " + err.message);
    }
};

// Grid overlay for the mask-debug images. Labels parsed from the
// SB_maskdbg/<n>_<kind> filename the backend saves with.
SB._showMaskDebugGrid = function (urls, shot) {
    var esc = SB.escapeHtml;
    var old = document.getElementById("sbMaskDebugOverlay");
    if (old) old.remove();
    var chars = SB.loadEntities("characters") || [];
    function label(u, i) {
        var m = /(\d+)_(identity|face)/.exec(u || "");
        if (!m) return "mask " + (i + 1);
        var idx = parseInt(m[1], 10) - 1;
        var rg = shot.regions && shot.regions[idx];
        var c = rg && chars.find(function (e) { return e.id === rg.characterId; });
        return (c ? c.tag : "char " + m[1]) + " — " + (m[2] === "identity" ? "identity box" : "face gate");
    }
    var ovl = document.createElement("div");
    ovl.id = "sbMaskDebugOverlay";
    ovl.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.85);" +
        "display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;";
    ovl.innerHTML =
        '<div style="color:#c9b6ff;font-weight:800;">Refine masks — white = the refiner may edit' +
        ' <button type="button" id="sbMaskDbgClose" class="btn btn-ghost btn-small" style="margin-left:10px;">close</button></div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:12px;justify-content:center;overflow:auto;max-height:80vh;">' +
        urls.map(function (u, i) {
            return '<figure style="margin:0;text-align:center;">' +
                '<img src="' + esc(SB.resolveImageUrl(u)) + '" style="max-height:44vh;max-width:26vw;border:1px solid rgba(167,139,250,.5);border-radius:8px;" />' +
                '<figcaption style="color:#ddd;font-size:.72rem;margin-top:4px;">' + esc(label(u, i)) + '</figcaption></figure>';
        }).join("") +
        '</div>';
    document.body.appendChild(ovl);
    ovl.querySelector("#sbMaskDbgClose").addEventListener("click", function () { ovl.remove(); });
    ovl.addEventListener("click", function (e) { if (e.target === ovl) ovl.remove(); });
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


