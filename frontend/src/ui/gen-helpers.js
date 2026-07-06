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

// ---- Image intake normalizer ----

/**
 * Read a dropped/picked image file and re-encode it to a clean, size-capped
 * JPEG data URL via canvas. This makes any browser-supported format (webp,
 * avif, huge phone photos…) safe for the ComfyUI upload path, which can 500
 * on exotic or mislabeled payloads, and speeds up extraction.
 *
 * @param {File} file
 * @param {number} [maxDim=1536]
 * @returns {Promise<string>} data URL (falls back to the raw file on error)
 */
SB.normalizeImageFile = function (file, maxDim) {
    maxDim = maxDim || 1536;
    return new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onerror = function () { resolve(null); };
        reader.onload = function () {
            var raw = reader.result;
            var img = new Image();
            img.onerror = function () { resolve(raw); };
            img.onload = function () {
                try {
                    var w = img.naturalWidth, h = img.naturalHeight;
                    var k = Math.min(1, maxDim / Math.max(w, h));
                    var canvas = document.createElement("canvas");
                    canvas.width = Math.max(1, Math.round(w * k));
                    canvas.height = Math.max(1, Math.round(h * k));
                    var ctx = canvas.getContext("2d");
                    ctx.fillStyle = "#fff";                 // flatten alpha
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    resolve(canvas.toDataURL("image/jpeg", 0.92));
                } catch (e) {
                    resolve(raw);
                }
            };
            img.src = raw;
        };
        reader.readAsDataURL(file);
    });
};

// ---- Multi-character helper (phase 5) ----

/**
 * All character IDs on a shot, in order (first = primary).
 * Reads the new `characterIds` array with fallback to the legacy scalar
 * `characterId` — no data migration needed, old shots keep working.
 */
SB.shotCharacterIds = function (shot) {
    if (!shot) return [];
    if (Array.isArray(shot.characterIds) && shot.characterIds.length) {
        return shot.characterIds.filter(Boolean);
    }
    return shot.characterId ? [shot.characterId] : [];
};

// ---- Direct prompt/LoRA resolution (BW-free path, phase "de-BW") ----
//
// The BranchingWildcard node resolves prompts + LoRA stacks server-side from
// a path string. These helpers resolve the SAME information in the frontend
// so it can be passed to ComfyUI directly (CLIPTextEncode text + a literal
// LoRA stack) — no BW node required. Sent as `resolved_prompt` and
// `lora_stack` params; bindable on user workflows via the feature slots.

/**
 * Build the full positive prompt from arch-resolved entity views.
 * Order mirrors the BW mapping's path resolution: quality token, style,
 * composition, angle, characters (all), action, location, expression, extra.
 * Each entity contributes desc1 followed by its LoRA trigger words.
 * desc2 is the VIDEO description and is deliberately excluded — the BW
 * mapping joining it into the image text was a bug, not parity to keep.
 */
SB.buildResolvedPrompt = function (parts) {
    var out = [];
    function addText(t) {
        if (t == null) return;
        var s = String(t).trim();
        if (s) out.push(s);
    }
    function addEntity(e) {
        if (!e) return;
        addText(e.desc1);
        (Array.isArray(e.imageLoras) ? e.imageLoras : []).forEach(function (l) {
            if (l) addText(l.trigger || l.triggerWord);
        });
    }
    addText(parts.quality);
    addEntity(parts.style);
    addText(parts.composition);
    addText(parts.angle);
    (parts.characters || []).forEach(addEntity);
    addEntity(parts.action);
    addEntity(parts.location);
    addText(parts.expression);
    addText(parts.extra);
    return out.filter(Boolean).join(", ");
};

/**
 * Collect the literal LoRA stack for a set of arch-resolved entity views.
 * @returns {Array<{path, strength}>} deduped by path (first strength wins)
 */
SB.buildLoraStackList = function (entities) {
    var seen = {};
    var stack = [];
    (entities || []).forEach(function (e) {
        if (!e) return;
        (Array.isArray(e.imageLoras) ? e.imageLoras : []).forEach(function (l) {
            if (!l || !l.path || seen[l.path]) return;
            seen[l.path] = true;
            var strength = (l.strength == null || l.strength === "") ? 1.0 : Number(l.strength);
            stack.push({ path: l.path, strength: isNaN(strength) ? 1.0 : strength });
        });
    });
    return stack;
};

/**
 * Build per-character detail-pass regions — the real per-region LoRA isolation.
 * Each placed character becomes a masked DetailerForEach pass (backend
 * build_detailers, refine step 2) carrying ONLY that character's LoRA, so two
 * strong character LoRAs stop bleeding into each other. Pure — unit tested.
 *
 * @param {Object} opts
 *   regions:       [{ characterId, mask }]      the shot's per-actor silhouettes
 *   resolvedChars: [{ id, desc1, imageLoras }]  arch-resolved character views
 *   style:         resolved style view|null     style text/triggers + LoRAs
 *   segments:      { [characterId]: prompt }    per-actor "what they're doing"
 *   expression:    string|null
 *   parts:         { body, face, hand }         set false to skip that pass
 *   denoise:       number|null                  override the base denoise
 * @returns {Array} detail_regions ([] when nothing is buildable)
 *
 * Each pass carries the STYLE alongside the character (prompt: style desc +
 * triggers; loras: style LoRAs first, then the character's) — the reference
 * workflow's detailer pipes keep the base_prompt + global LoRAs in play, and
 * without them each re-rendered crop reverts to the checkpoint's generic look
 * (live-confirmed 2026-07-06). Character isolation is untouched: no OTHER
 * character ever enters a pass.
 */
SB.buildDetailRegions = function (opts) {
    opts = opts || {};
    var chars = opts.resolvedChars || [];
    var segs = opts.segments || {};
    var parts = opts.parts || {};
    var style = opts.style || null;
    return (opts.regions || []).map(function (rg) {
        var rc = chars.find(function (c) { return c.id === rg.characterId; });
        if (!rc || !rg.mask) return null;
        var reg = {
            mask: rg.mask,
            prompt: SB.buildResolvedPrompt({
                style: style,
                characters: [rc],
                expression: opts.expression || null,
                extra: segs[rg.characterId] || "",
            }),
            // Style LoRAs + ONLY this character's LoRAs — the isolation
            // guarantee is about OTHER characters, not the style.
            loras: SB.buildLoraStackList([style, rc]),
        };
        if (parts.body === false) reg.body = false;
        if (parts.face === false) reg.face = false;
        if (parts.hand === false) reg.hand = false;
        // Eyes pass is OPT-IN (reference face→eyes→hands; needs bbox/Eyes.pt).
        if (parts.eyes === true) reg.eyes = true;
        if (opts.denoise != null) reg.denoise = opts.denoise;
        return reg;
    }).filter(Boolean);
};

/**
 * Build the Qwen character-replace chain (M1-HAILMARY). The base image is
 * generated purely for style/composition; each placed character then gets one
 * sequential Qwen edit that REPLACES the generic figure with the character
 * from a reference image. Pure — unit tested.
 *
 * Order: the placements array order. That is the de-facto z-order everywhere
 * else (preview + composites paint later entries on top), so iterating as-is
 * runs back→front: the front-most character is edited last and its pixels are
 * never disturbed by a later edit.
 *
 * Reference fallback per character: explicit charRefs override → the stage
 * reference photo (charPoses[id].refPreview) → the character's A-Pose
 * (aposeByChar[id]) → null (entry kept; the runner must skip + warn).
 *
 * @param {Object} opts
 *   placements:  [{ characterId, x, y, scale }]  stage placements (z-ordered)
 *   charPoses:   { characterId: { refPreview } } stage ref photos
 *   charRefs:    { characterId: { url } }        explicit ref overrides
 *   aposeByChar: { characterId: url }            newest A-Pose per character
 * @returns {Array<{ characterId, refUrl, positionHint, instruction }>}
 */
SB.buildReplaceChain = function (opts) {
    opts = opts || {};
    var placements = opts.placements || [];
    var poses = opts.charPoses || {};
    var refs = opts.charRefs || {};
    var aposes = opts.aposeByChar || {};

    // Left→right ranks for position hints.
    var byX = placements.slice().sort(function (a, b) { return (a.x || 0) - (b.x || 0); });
    function third(p) {
        var x = p.x || 0;
        return x < 1 / 3 ? "on the left" : x < 2 / 3 ? "in the middle" : "on the right";
    }
    var thirdCounts = {};
    placements.forEach(function (p) {
        var t = third(p);
        thirdCounts[t] = (thirdCounts[t] || 0) + 1;
    });
    function ordinal(n) {
        return n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : n + "th";
    }
    function hint(p) {
        if (placements.length <= 1) return "";
        var t = third(p);
        if (thirdCounts[t] === 1) return t;
        return ordinal(byX.indexOf(p) + 1) + " person from the left";
    }

    return placements.map(function (p) {
        var id = p.characterId;
        var override = refs[id] && refs[id].url;
        var stageRef = poses[id] && poses[id].refPreview;
        var refUrl = override || stageRef || aposes[id] || null;
        var h = hint(p);
        var subject = h
            ? (h.indexOf("person from the left") >= 0 ? "the " + h : "the person " + h)
            : "the person";
        return {
            characterId: id,
            refUrl: refUrl,
            positionHint: h,
            instruction: "Replace " + subject + " with the person in the " +
                "reference image. Keep the pose, framing, and lighting, and " +
                "retain the art style of the original image.",
        };
    });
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

    // Determine entity selections. Characters may be MULTIPLE (phase 5):
    // opts.selections.characters accepts an id array; the first is primary.
    var charEntities = [];
    var selected = {};
    if (opts.selections) {
        // Explicit selections (shot context): look up by ID
        var rawChars = opts.selections.characters;
        var charIds = Array.isArray(rawChars) ? rawChars.filter(Boolean)
            : (rawChars ? [rawChars] : []);
        charEntities = charIds.map(function (id) {
            return (libs.characters || []).find(function (e) { return e.id === id; }) || null;
        }).filter(Boolean);

        ["styles", "actions", "locations"].forEach(function (t) {
            var id = opts.selections[t];
            if (id) {
                selected[t] = (libs[t] || []).find(function (e) { return e.id === id; }) || null;
            } else {
                selected[t] = null;
            }
        });
        selected.characters = charEntities[0] || null;
    } else {
        // Auto selections (quick-gen): the TARGET entity drives the arch and NO
        // active/last-viewed selection of any type (style included) influences the
        // path. The arch is chosen at random among the target's available profile
        // archs; every co-selected type is then a random, arch-compatible pick.
        var qgArch = randPick(SB.quickGenArchCandidates(entity, type)) || SB.DEFAULT_ARCH;

        ["styles", "characters", "actions", "locations"].forEach(function (t) {
            var list = libs[t] || [];
            if (!list.length) { selected[t] = null; return; }
            if (t === type) { selected[t] = entity; return; }

            if (t === "styles") {
                // Random style whose arch matches; last resort any style so a
                // generation can still proceed.
                var compatStyles = list.filter(function (e) { return SB.styleArch(e) === qgArch; });
                selected.styles = randPick(compatStyles) || randPick(list);
            } else {
                // Random arch-compatible pick; null (type omitted) if none qualify.
                selected[t] = randPick(SB.filterEntitiesForArch(list, qgArch));
            }
        });
        if (selected.characters) charEntities = [selected.characters];
    }

    // Pick random composition and angle from settings
    var s = SB.loadSettings();
    var compStr = s.compositions || "Full,portrait,negative,iso,diorama";
    var angStr  = s.angles || "side,high,dutch,below,pov";
    var COMPOSITIONS = compStr.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    var ANGLES       = angStr.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    // Random composition/angle descriptors are exploration noise for a
    // deliberately-composed shot (stage + pose + controlnets), so the caller can
    // skip them (opts.skipCompAngle). Quick-gen still gets the random variety.
    var selComp  = opts.skipCompAngle ? null : randPick(COMPOSITIONS);
    var selAngle = opts.skipCompAngle ? null : randPick(ANGLES);

    // Resolve entity paths with ancestor hints for disambiguation
    var hints = opts.ancestorHints || {};
    function _navHint(t) {
        if (hints[t]) return hints[t];
        var navPath = (SB._entityNavPath && SB._entityNavPath[t]) || [];
        return navPath.length ? navPath.join(",") : undefined;
    }
    // Resolve EVERY selected character (multi-character shots). The ancestor
    // hint applies to the primary character only — extras resolve plainly.
    var resolvedChars = charEntities.map(function (c, i) {
        return SB._resolveEntityPath("characters", c, i === 0 ? _navHint("characters") : undefined);
    }).filter(Boolean);
    var resolvedChar = resolvedChars[0] || null;
    var resolvedAct  = selected.actions    ? SB._resolveEntityPath("actions",    selected.actions,    _navHint("actions"))    : null;
    var resolvedLoc  = selected.locations  ? SB._resolveEntityPath("locations",  selected.locations,  _navHint("locations"))  : null;

    var selStyle = selected.styles;

    // Resolve every entity's prompt + image LoRAs against the active style's
    // base-model arch: mismatched-arch image LoRAs are hard-excluded and prompts
    // soft-fall-back (profile -> canonical -> default). The mapping/LoRA builders
    // then run on the resolved views unchanged. WAN LoRAs are a separate (video)
    // axis and stay on the raw libs.
    var modelArch = (selStyle && selStyle.modelArch || "illustrious").trim();
    var archResolved = SB.resolveLibsForArch(libs, modelArch);
    var resolvedLibs = archResolved.libs;

    // Checkpoint: style's own → per-arch settings → (illustrious) global → null
    // so the per-arch workflow's built-in loader default stands.
    var checkpoint = SB.resolveCheckpoint(selStyle, modelArch, s);

    // Build meta with resolved chains
    var leafChars = resolvedChars.map(function (rc) { return rc.chain[rc.chain.length - 1]; });
    var leafChar = leafChars[0] || null;
    var leafAct  = resolvedAct  ? resolvedAct.chain[resolvedAct.chain.length  - 1] : null;
    var leafLoc  = resolvedLoc  ? resolvedLoc.chain[resolvedLoc.chain.length  - 1] : null;
    var meta = {
        style:     SB.metaRef(selStyle),
        character: leafChar ? SB.metaRef(leafChar) : null,
        // All characters on the shot (first = primary; mirrors .character)
        characters: leafChars.map(function (lc) { return SB.metaRef(lc); }),
        action:    leafAct  ? SB.metaRef(leafAct)  : null,
        location:  leafLoc  ? SB.metaRef(leafLoc)  : null,
        _resolvedChains: {
            characters: SB.metaChain(resolvedChar),
            charactersAll: resolvedChars.map(function (rc) { return SB.metaChain(rc); }),
            actions:    SB.metaChain(resolvedAct),
            locations:  SB.metaChain(resolvedLoc),
        },
        // Per-arch readiness warnings (entities with no profile for modelArch).
        // Surfaced in the UI in a later increment; carried here for now.
        _archWarnings: archResolved.warnings,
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
    resolvedChars.forEach(function (rc) {
        _chainNames(rc).forEach(function (n) { folderParts.push(n); });
    });
    _chainNames(resolvedLoc).forEach(function (n) { folderParts.push(n); });
    _chainNames(resolvedAct).forEach(function (n) { folderParts.push(n); });
    var outputPrefix = folderParts.length ? folderParts.join("/") + "/img" : "img";

    // Per-arch generation defaults (dimensions + base negative prompt), with the
    // requested orientation applied (portrait default; shots/quick-gen can swap).
    var archWidth = SB.archSetting(s, modelArch, "width") || s.imgWidth;
    var archHeight = SB.archSetting(s, modelArch, "height") || s.imgHeight;
    var archNegative = SB.archSetting(s, modelArch, "negative") || "";
    var dims = SB.applyOrientation(archWidth, archHeight, opts.orientation || "portrait");
    archWidth = dims.width; archHeight = dims.height;

    // Construct positive/negative prompts based on render mode
    var positivePrompt = "";
    var negativePrompt = archNegative;
    if (renderMode === "sprite") {
        positivePrompt = "character sprite, simple solid color background, full body, centered";
        negativePrompt = [archNegative, "complex background, scenery, detailed environment"].filter(Boolean).join(", ");
    }

    // ── Direct-path resolution (the ONLY prompt mechanism since the BW
    // retirement, 2026-07-04): resolved_prompt → the positive text encode,
    // lora_stack → the literal CR LoRA Stack node.
    function _rv(t, ent) {
        if (!ent) return null;
        return (resolvedLibs[t] || []).find(function (e) { return e.id === ent.id; }) || ent;
    }
    var rvStyle = _rv("styles", selStyle);
    var rvChars = leafChars.map(function (lc) { return _rv("characters", lc); }).filter(Boolean);
    var rvAct = _rv("actions", leafAct);
    var rvLoc = _rv("locations", leafLoc);

    // Mirror the BW path shapes per render mode: "bg" resolves only
    // style+location; "sprite" resolves style+characters+action (no location);
    // "scene" resolves everything. The same gated set drives the prompt, the
    // LoRA stack, and the negative additions.
    var pChars = renderMode === "bg" ? [] : rvChars;
    var pAct   = renderMode === "bg" ? null : rvAct;
    var pLoc   = renderMode === "sprite" ? null : rvLoc;
    var pExpr  = renderMode === "bg" ? null : expression;
    // "Layout base + Identity passes" architecture (2026-07-06, see
    // docs/multichar-architecture-2026-07-06.md — supersedes the AC/masked
    // regional conditioning, which measurably softened the sample even with
    // one region). The BASE prompt is ONE clean cond for ANY cast size:
    // every character's text stays in it (style is bit-identical from 1 to N
    // characters by construction); layout comes from the stage pose CN.
    // Identity comes from the per-character detailer chain in refine step 2.
    var regionalIds = opts.regionalCharIds || [];
    var basePChars = pChars;
    // With 2+ placed characters their LoRAs leave the global stack (two
    // strong character LoRAs bleed into each other whole-frame) — each is
    // applied at FULL strength inside its own silhouette by its identity
    // pass instead. Single character: LoRA stays global as always.
    var staged = regionalIds.length >= 2;
    var loraChars = staged
        ? pChars.filter(function (c) { return regionalIds.indexOf(c.id) < 0; })
        : pChars;
    var loraEntities = [rvStyle].concat(loraChars, [pAct, pLoc]);
    var negEntities = [rvStyle].concat(pChars, [pAct, pLoc]);

    var resolvedPrompt = SB.buildResolvedPrompt({
        quality: SB.BASE_QUALITY_PROMPT,
        style: rvStyle,
        composition: selComp ? SB.compAnglePrompt(selComp, SB.COMP_PROMPTS) : "",
        angle: selAngle ? SB.compAnglePrompt(selAngle, SB.ANGLE_PROMPTS) : "",
        // ONE clean scene cond, cast size irrelevant: characters + action +
        // location + expression all in the base (layout-base architecture).
        characters: basePChars,
        action: pAct,
        location: pLoc,
        expression: pExpr,
        extra: [opts.extraPrompt || "", positivePrompt].filter(Boolean).join(", "),
    });
    var loraStack = SB.buildLoraStackList(loraEntities);

    // Per-entity negative additions (arch-profile `negativeAdd`) — applied on
    // the direct path; carried onto the resolved views by resolveLibsForArch.
    var negAdds = negEntities.map(function (e) {
        return e ? (e.negativeAdd || "").trim() : "";
    }).filter(Boolean);
    if (negAdds.length) {
        negativePrompt = [negativePrompt].concat(negAdds).filter(Boolean).join(", ");
    }

    return {
        params: {
            seed: s.imgSeed, width: archWidth, height: archHeight,
            positive_prompt: positivePrompt,
            negative_prompt: negativePrompt,
            checkpoint: checkpoint,
            model_arch: modelArch,
            steps: SB.archSetting(s, modelArch, "steps"),
            cfg: SB.archSetting(s, modelArch, "cfg"),
            sampler: SB.archSetting(s, modelArch, "sampler"),
            output_prefix: outputPrefix,
            resolved_prompt: resolvedPrompt,
            lora_stack: loraStack,
        },
        meta: meta,
        // Arch-resolved character views + style, so callers can build per-
        // character region prompts (regional prompting): style + desc + triggers.
        resolvedChars: rvChars,
        resolvedStyle: rvStyle,
        // Layout-base architecture: no masked background layer, no attention
        // patch — kept as inert keys for caller compatibility.
        backgroundPrompt: "",
        attentionCouple: false,
        acUnsupportedArch: null,
        // 2+ placed characters → their identity comes from per-character
        // detailer passes (refine step 2), not the base stack.
        stagedIdentity: staged,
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
    function waitForJob(clientId, promptId, stepLabel, stepNum) {
        return new Promise(function (resolve, reject) {
            SB.jobs.start({
                type: "image", comfyUrl: comfy,
                // Carry the target context + step so a refresh mid-refine
                // resume-saves the result into the CORRECT step (2/3), not step 1.
                // Shot refines pass opts.shotIdx; entity refines pass
                // opts.entityId/entityType.
                shotIdx: (opts.shotIdx != null ? opts.shotIdx : null),
                entityId: opts.entityId || null,
                entityType: opts.entityType || null,
                clientId: clientId, promptId: promptId,
                meta: { refineStep: stepLabel, _refine: stepNum },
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

        var s2result = await waitForJob(s2data.client_id, s2data.prompt_id, "Step 2 (refine)", 2);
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

        var s3result = await waitForJob(s3data.client_id, s3data.prompt_id, "Step 3 (upscale)", 3);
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
