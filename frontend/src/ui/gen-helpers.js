/**
 * gen-helpers.js — Shared generation param building, meta helpers,
 * and step 2/3 refinement logic.
 *
 * Consolidates duplicated code from quick-gen.js, shot-generate.js,
 * and image-detail.js into reusable functions.
 *
 * Loaded after: mappings.js, api.js, jobs.js, gallery.js
 * Loaded before: image-detail.js, quick-gen.js, shot-generate.js
 */
window.SB = window.SB || {};

// ---- Best image helper ----

/**
 * Return the highest-quality image URL available for a shot or gallery item.
 * Prefers step 3 (upscale) > step 2 (refine) > base image.
 *
 * For shots: reads from shot.media map { "1": { imageUrl }, "2": ..., "3": ... }
 * For gallery items: reads from legacy .steps format (backward compat)
 *
 * @param {Object} item - Shot or gallery item
 * @returns {string|null} Best available image URL
 */
SB._bestImage = function (item) {
    if (!item) return null;

    // New media map structure (shots)
    if (item.media) {
        var media = item.media;
        if (media["3"] && media["3"].imageUrl) return media["3"].imageUrl;
        if (media["2"] && media["2"].imageUrl) return media["2"].imageUrl;
        if (media["1"] && media["1"].imageUrl) return media["1"].imageUrl;
        return null;
    }

    // Legacy gallery item format (uses .steps and .url)
    var steps = item.steps || {};
    if (steps["3"]) {
        var s3 = steps["3"];
        var url3 = Array.isArray(s3) ? s3[0] : s3;
        if (url3) return url3;
    }
    if (steps["2"]) {
        var s2 = steps["2"];
        var url2 = Array.isArray(s2) ? s2[0] : s2;
        if (url2) return url2;
    }
    return item.imageUrl || item.url || null;
};

// ---- Meta helpers (previously duplicated inline) ----

/**
 * Build a compact meta reference from an entity.
 * @param {Object|null} ent - Entity object
 * @returns {{ id, name, tag }|null}
 */
SB.metaRef = function (ent) {
    if (!ent) return null;
    return { id: ent.id, name: ent.name, tag: (ent.tag || "").trim() };
};

/**
 * Build a chain of meta references from a resolved entity path.
 * @param {{ chain: Object[] }|null} resolved - Output of _resolveEntityPath
 * @returns {Array|null}
 */
SB.metaChain = function (resolved) {
    if (!resolved) return null;
    return resolved.chain.map(function (e) { return SB.metaRef(e); });
};

// ---- Shared param builder ----

/**
 * Build generation params and meta for any context (entity quick-gen or shot).
 *
 * @param {Object} opts
 * @param {string}  opts.type        - Entity type being generated for (e.g. "characters")
 * @param {Object}  opts.entity      - The primary entity being generated
 * @param {Object}  [opts.selections] - Explicit entity selections { styles, characters, locations, actions }
 *                                      If omitted, uses active selections + random fallback.
 * @param {string}  [opts.renderMode] - "scene" (default) | "sprite" | "bg"
 * @param {string}  [opts.expression] - Expression tag to append to path
 * @param {Object}  [opts.ancestorHints] - { characters: "id1,id2", actions: "...", locations: "..." }
 *                                          Used for resolveEntityPath disambiguation.
 * @returns {{ params, meta }|null}
 */
SB._buildGenParams = function (opts) {
    var type = opts.type;
    var entity = opts.entity;
    var renderMode = opts.renderMode || "scene";
    var expression = opts.expression || null;

    var libs = {
        styles:     SB.loadEntities("styles"),
        characters: SB.loadEntities("characters"),
        locations:  SB.loadEntities("locations"),
        actions:    SB.loadEntities("actions"),
    };

    if (!(libs.styles || []).length) {
        alert("You need at least one Style wildcard before generating images.");
        return null;
    }

    var tag = (entity.tag || "").trim();
    if (!tag) { alert("Selected entity has no wildcard tag."); return null; }

    function randPick(arr) { return arr.length ? arr[Math.floor(Math.random() * arr.length)] : null; }

    // Determine entity selections
    var selected = {};
    if (opts.selections) {
        // Explicit selections (shot context): look up by ID
        ["styles", "characters", "actions", "locations"].forEach(function (t) {
            var id = opts.selections[t];
            if (id) {
                selected[t] = (libs[t] || []).find(function (e) { return e.id === id; }) || null;
            } else {
                selected[t] = null;
            }
        });
    } else {
        // Auto selections (entity quick-gen context): target type = entity,
        // other types = user's active selection or random fallback
        ["styles", "characters", "actions", "locations"].forEach(function (t) {
            var list = libs[t] || [];
            if (!list.length) { selected[t] = null; return; }
            if (t === type) {
                selected[t] = entity;
            } else {
                var activeId = SB.state.activeEntity[t];
                var active = activeId ? list.find(function (e) { return e.id === activeId; }) : null;
                selected[t] = active || randPick(list);
            }
        });
    }

    // Pick random composition and angle from settings
    var s = SB.loadSettings();
    var compStr = s.compositions || "Full,portrait,negative,iso,diorama";
    var angStr  = s.angles || "side,high,dutch,below,pov";
    var COMPOSITIONS = compStr.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    var ANGLES       = angStr.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    var selComp  = randPick(COMPOSITIONS);
    var selAngle = randPick(ANGLES);

    // Resolve entity paths with ancestor hints for disambiguation
    var hints = opts.ancestorHints || {};
    function _navHint(t) {
        if (hints[t]) return hints[t];
        var navPath = (SB._entityNavPath && SB._entityNavPath[t]) || [];
        return navPath.length ? navPath.join(",") : undefined;
    }
    var resolvedChar = selected.characters ? SB._resolveEntityPath("characters", selected.characters, _navHint("characters")) : null;
    var resolvedAct  = selected.actions    ? SB._resolveEntityPath("actions",    selected.actions,    _navHint("actions"))    : null;
    var resolvedLoc  = selected.locations  ? SB._resolveEntityPath("locations",  selected.locations,  _navHint("locations"))  : null;

    function pushResolved(pathParts, resolved) {
        if (!resolved) return;
        resolved.tags.forEach(function (t) { pathParts.push(t); });
    }

    // Build explicit BW path
    var selStyle = selected.styles;
    var pathParts = ["Styles", selStyle ? (selStyle.tag || "").trim() : "nostyle", selComp, selAngle];

    if (renderMode === "sprite") {
        pushResolved(pathParts, resolvedChar);
        pushResolved(pathParts, resolvedAct);
        if (expression) pathParts.push(expression);
    } else if (renderMode === "bg") {
        pushResolved(pathParts, resolvedLoc);
    } else {
        // "scene" — all entities
        pushResolved(pathParts, resolvedChar);
        pushResolved(pathParts, resolvedAct);
        pushResolved(pathParts, resolvedLoc);
        if (expression) pathParts.push(expression);
    }
    var explicitPath = pathParts.join("/");

    // Build combined mapping
    var combinedMapping = SB.buildCombinedMapping(libs);
    var checkpoint = (selStyle && selStyle.checkpoint || "").trim() || s.imgCheckpoint || null;
    var modelArch = (selStyle && selStyle.modelArch || "illustrious").trim();

    // Build meta with resolved chains
    var leafChar = resolvedChar ? resolvedChar.chain[resolvedChar.chain.length - 1] : null;
    var leafAct  = resolvedAct  ? resolvedAct.chain[resolvedAct.chain.length  - 1] : null;
    var leafLoc  = resolvedLoc  ? resolvedLoc.chain[resolvedLoc.chain.length  - 1] : null;
    var meta = {
        style:     SB.metaRef(selStyle),
        character: leafChar ? SB.metaRef(leafChar) : null,
        action:    leafAct  ? SB.metaRef(leafAct)  : null,
        location:  leafLoc  ? SB.metaRef(leafLoc)  : null,
        _resolvedChains: {
            characters: SB.metaChain(resolvedChar),
            actions:    SB.metaChain(resolvedAct),
            locations:  SB.metaChain(resolvedLoc),
        },
    };

    // Build output_prefix: foldered path from entity names
    function _sanitizeFolderName(name) {
        return (name || "unknown").replace(/[<>:"|?*\\]/g, "_").replace(/\s+/g, "_").replace(/_+/g, "_");
    }
    function _chainNames(resolved) {
        if (!resolved || !resolved.chain) return [];
        return resolved.chain.map(function (e) { return _sanitizeFolderName(e.name); });
    }
    var folderParts = [];
    if (selStyle) folderParts.push(_sanitizeFolderName(selStyle.name));
    _chainNames(resolvedChar).forEach(function (n) { folderParts.push(n); });
    _chainNames(resolvedLoc).forEach(function (n) { folderParts.push(n); });
    _chainNames(resolvedAct).forEach(function (n) { folderParts.push(n); });
    var outputPrefix = folderParts.length ? folderParts.join("/") + "/img" : "img";

    // Construct positive/negative prompts based on render mode
    var positivePrompt = "";
    var negativePrompt = "";
    if (renderMode === "sprite") {
        positivePrompt = "character sprite, simple solid color background, full body, centered";
        negativePrompt = "complex background, scenery, detailed environment";
    }

    return {
        params: {
            seed: s.imgSeed, width: s.imgWidth, height: s.imgHeight,
            mapping_styles: combinedMapping,
            image_lora_mapping: SB.buildImageLoraMapping(libs),
            lora_mapping: SB.buildWanLoraMapping(libs),
            path: explicitPath,
            positive_prompt: positivePrompt,
            negative_prompt: negativePrompt,
            checkpoint: checkpoint,
            model_arch: modelArch,
            output_prefix: outputPrefix,
        },
        meta: meta,
    };
};


// ---- Shared step 2/3 refinement ----

/**
 * Run step 2 and/or step 3 refinement on a previously generated image.
 *
 * @param {Object} opts
 * @param {number}  opts.targetStep       - 2 or 3
 * @param {Object}  opts.params           - Original generation params (with _step1_prompt_id, _latent_prefix)
 * @param {Object}  [opts.steps]          - Existing steps object { "2": [...], "3": [...] } — mutated in place
 * @param {string}  [opts.step2PromptId]  - If step 2 already ran, its prompt_id (needed for step 3)
 * @param {Function} opts.onProgress      - function(stepLabel, percent)
 * @param {Function} opts.onPreview       - function(stepLabel, url)
 * @param {Function} opts.onStepComplete  - function(stepNum, outputs) — called after each step finishes
 * @returns {Promise<{ steps: Object, step2PromptId: string|null, finishedStep: number }>}
 */
SB._runRefinement = async function (opts) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) throw new Error("Backend API and ComfyUI URL not configured.");

    var targetStep = opts.targetStep;
    var params = Object.assign({}, opts.params);
    var steps = opts.steps || {};
    var step2PromptId = opts.step2PromptId || null;

    var storedPromptId  = params._step1_prompt_id;
    var storedLatentPfx = params._latent_prefix;
    if (!storedPromptId || !storedLatentPfx) {
        throw new Error("Missing step-1 latent data. Only images generated after the latest update can be refined.");
    }

    // Strip internal metadata keys before sending to backend
    var cleanParams = Object.assign({}, params);
    delete cleanParams._step1_prompt_id;
    delete cleanParams._latent_prefix;
    delete cleanParams._step2_prompt_id;

    var headers = SB.comfyHeaders();
    var onProgress = opts.onProgress || function () {};
    var onPreview = opts.onPreview || function () {};
    var onStepComplete = opts.onStepComplete || function () {};
    var finishedStep = null;

    /** Wait for a ComfyUI job to finish via the job system. */
    function waitForJob(clientId, promptId, stepLabel) {
        return new Promise(function (resolve, reject) {
            SB.jobs.start({
                type: "image", comfyUrl: comfy,
                clientId: clientId, promptId: promptId,
                meta: { refineStep: stepLabel },
                onProgress: function (job, info) {
                    if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    SB._updateMiniPreviewProgress(info.percent || 0, stepLabel + " — " + (info.percent || 0) + "%");
                    onProgress(stepLabel, info.percent || 0, info);
                },
                onPreview: function (job, pvData) {
                    if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                    SB._updateMiniPreviewImage(pvData.url);
                    onPreview(stepLabel, pvData.url);
                },
                onComplete: function (job, result) {
                    resolve(result);
                },
                onError: function (job) {
                    reject(new Error(job.error || stepLabel + " failed"));
                },
            });
        });
    }

    // ---- Step 2 ----
    if (targetStep >= 2 && (!steps["2"] || !steps["2"].length)) {
        var s2res = await fetch(apiBase + "/api/refine/step2", {
            method: "POST", headers: headers,
            body: JSON.stringify({
                step1_prompt_id: storedPromptId,
                latent_prefix: storedLatentPfx,
                params: cleanParams,
            }),
        });
        var s2data = await s2res.json();
        if (!s2res.ok) throw new Error(s2data.error || "Step 2 queue failed");

        var s2result = await waitForJob(s2data.client_id, s2data.prompt_id, "Step 2 (refine)");
        var s2hist = s2result.histData || {};
        var s2steps = s2hist.steps || {};

        if (s2steps["2"] && s2steps["2"].length) {
            steps["2"] = s2steps["2"];
        } else {
            var s2outs = s2result.outputs || [];
            if (s2outs.length) steps["2"] = s2outs;
        }

        step2PromptId = s2data.prompt_id;
        finishedStep = 2;
        onStepComplete(2, steps["2"] || []);
    }

    // ---- Step 3 ----
    if (targetStep >= 3 && (!steps["3"] || !steps["3"].length)) {
        if (!step2PromptId) {
            throw new Error("Step 2 prompt ID is missing. Refine to step 2 first.");
        }

        var s3res = await fetch(apiBase + "/api/refine/step3", {
            method: "POST", headers: headers,
            body: JSON.stringify({
                step2_prompt_id: step2PromptId,
                params: cleanParams,
            }),
        });
        var s3data = await s3res.json();
        if (!s3res.ok) throw new Error(s3data.error || "Step 3 queue failed");

        var s3result = await waitForJob(s3data.client_id, s3data.prompt_id, "Step 3 (upscale)");
        var s3hist = s3result.histData || {};
        var s3steps = s3hist.steps || {};

        if (s3steps["3"] && s3steps["3"].length) {
            steps["3"] = s3steps["3"];
        } else {
            var s3outs = s3result.outputs || [];
            if (s3outs.length) steps["3"] = s3outs;
        }

        finishedStep = 3;
        onStepComplete(3, steps["3"] || []);
    }

    return {
        steps: steps,
        step2PromptId: step2PromptId,
        finishedStep: finishedStep,
    };
};
