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
            characters: sho