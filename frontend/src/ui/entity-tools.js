/**
 * entity-tools.js — A-Pose generation, reference sheets, composite.
 */
window.SB = window.SB || {};


/**
 * A-Pose generation via instruct-edit workflow.
 * Uses a gallery image (user-selected or latest) as the source, then sends it
 * through the edit/instruct endpoint with the A-Pose prompt.
 * Prompt comes from: entity.aPosePrompt (override) → settings.aPosePrompt (global default).
 */
SB._generateAPose = async function (entity, buttonEl) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Please configure backend API and ComfyUI URL first."); return; }

    // Determine source image — query asset registry for character images
    var charAssets = SB.assets.query({ entityId: entity.id, type: "image" });
    var charEdits = SB.assets.query({ entityId: entity.id, type: "edit" });
    // Merge images + edits ordered newest-first so a large set of plain images
    // can't crowd edits out of the picker.
    var allSources = charAssets.concat(charEdits).sort(function (a, b) {
        return (b.createdAt || 0) - (a.createdAt || 0);
    });
    if (!allSources.length) {
        alert("Generate at least one image for this character first (use Quick Image), then use A-Pose to convert it.");
        return;
    }

    if (allSources.length === 1) {
        SB._runAPoseGeneration(entity, allSources[0].url, buttonEl);
    } else {
        SB._showAPoseSourcePicker(entity, allSources, buttonEl);
    }
};

/**
 * Show a small overlay to pick which gallery image to use as A-Pose source.
 */
SB._showAPoseSourcePicker = function (entity, assetList, buttonEl) {
    var existing = document.getElementById("aposePickerOverlay");
    if (existing) existing.remove();

    var esc = SB.escapeHtml;
    var overlay = document.createElement("div");
    overlay.id = "aposePickerOverlay";
    overlay.className = "import-review-overlay";

    // Build flat list from assets (already flat — images and edits). No cap:
    // the grid below scrolls (max-height + overflow), so showing every source
    // costs nothing and avoids hiding valid references.
    var sources = assetList.map(function (a) {
        var label = a.type === "edit" ? "edit" : "img";
        if (a.params && a.params._step) label = "S" + a.params._step;
        return { url: a.url, label: label };
    });

    var thumbsHtml = sources.map(function (src, idx) {
        return '<div class="apose-source-thumb' + (idx === 0 ? ' apose-source-thumb--selected' : '') + '" data-source-url="' + esc(src.url) + '">' +
            '<img src="' + esc(SB.resolveThumbUrl(src.url)) + '" alt="source" />' +
            '<span class="apose-source-step">' + esc(src.label) + '</span>' +
        '</div>';
    }).join('');

    overlay.innerHTML = '<div class="import-review-modal" style="max-width:560px;">' +
        '<div class="import-review-header">' +
            '<h3>Select source image for A-Pose</h3>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div style="padding:0.6rem 0.8rem;">' +
            '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:0.4rem;max-height:340px;overflow-y:auto;">' +
                thumbsHtml +
            '</div>' +
        '</div>' +
        '<div class="import-review-footer">' +
            '<button class="btn btn-ghost" data-action="cancel">Cancel</button>' +
            '<button class="btn btn-primary" data-action="confirm">' + SB.icon("body", 13) + ' Generate A-Pose</button>' +
        '</div>' +
    '</div>';

    document.body.appendChild(overlay);

    var selectedUrl = sources.length ? sources[0].url : null;

    overlay.querySelectorAll('.apose-source-thumb').forEach(function (thumb) {
        thumb.addEventListener('click', function () {
            overlay.querySelectorAll('.apose-source-thumb').forEach(function (t) { t.classList.remove('apose-source-thumb--selected'); });
            thumb.classList.add('apose-source-thumb--selected');
            selectedUrl = thumb.dataset.sourceUrl;
        });
    });

    overlay.querySelector('.import-review-close').addEventListener('click', function () { overlay.remove(); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('[data-action="cancel"]').addEventListener('click', function () { overlay.remove(); });
    overlay.querySelector('[data-action="confirm"]').addEventListener('click', function () {
        if (!selectedUrl) return;
        overlay.remove();
        SB._runAPoseGeneration(entity, selectedUrl, buttonEl);
    });
};

/**
 * Execute the A-Pose generation via edit/instruct.
 */
SB._runAPoseGeneration = async function (entity, sourceImageUrl, buttonEl) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    var s = SB.loadSettings();

    // Determine prompt: entity override → global default
    var aPosePrompt = (entity.aPosePrompt || "").trim() || s.aPosePrompt ||
        "<sks> front view eye-level shot full body shot";

    buttonEl.disabled = true;
    buttonEl.innerHTML = SB.icon("body", 14) + " Queuing...";
    var statusEl = document.getElementById("aposeStatus");
    var progressEl = document.getElementById("aposeProgress");
    var fillEl = document.getElementById("aposeFill");
    var pctEl = document.getElementById("aposePct");
    var previewEl = document.getElementById("aposePreview");

    var headers = SB.comfyHeaders();

    var body = {
        image_url: sourceImageUrl,
        edit_instruction: aPosePrompt,
        seed: SB._randomSeed(),
    };

    try {
        var res = await fetch(apiBase + "/api/edit/instruct", {
            method: "POST", headers: headers, body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "A-Pose queue failed");

        buttonEl.innerHTML = SB.icon("body", 14) + " Generating...";
        if (progressEl) progressEl.style.display = "";

        var aposeMeta = {
            style:     null,
            character: { id: entity.id, name: entity.name, tag: entity.tag },
            action:    null,
            location:  null,
        };

        SB._startGenTracking("A-Pose", { source: "entity" });
        SB.jobs.start({
            type: "edit_instruct", entityId: entity.id, entityType: "characters",
            comfyUrl: comfy, clientId: data.client_id, promptId: data.prompt_id,
            meta: { charTag: (entity.tag || "").trim(), editPrompt: aPosePrompt, sourceUrl: sourceImageUrl, _apose: true },
            onProgress: function (job, info) {
                if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                SB._updateMiniPreviewProgress(info.percent || 0);
                try {
                    if (buttonEl.isConnected) buttonEl.innerHTML = SB.icon("body", 14) + " " + info.percent + "%";
                    if (fillEl && fillEl.isConnected) fillEl.style.width = info.percent + "%";
                    if (pctEl && pctEl.isConnected) pctEl.textContent = info.percent + "%";
                } catch (e) {}
            },
            onPreview: function (job, pvData) {
                if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                SB._updateMiniPreviewImage(pvData.url);
                try {
                    if (previewEl && previewEl.isConnected && pvData && pvData.url) {
                        previewEl.innerHTML = '<img src="' + pvData.url + '" alt="A-Pose preview" />';
                    }
                } catch (e) {}
            },
            onComplete: function (job, result) {
                SB._endGenTracking();
                var editUrl = result.editUrl || (result.outputs && result.outputs.length ? result.outputs[0] : null);
                if (editUrl) {
                    var charList = SB.loadEntities("characters");
                    var charEntity = charList.find(function (e) { return e.id === entity.id; });
                    if (charEntity) {
                        var media = SB._ensureEntityMedia(charEntity);
                        media.aposes.push({
                            url: editUrl,
                            sourceUrl: sourceImageUrl,
                            prompt: aPosePrompt,
                            createdAt: Date.now(),
                        });
                        media.activeAPoseIdx = media.aposes.length - 1;
                        SB.saveEntities("characters", charList);
                    }
                    if (previewEl && previewEl.isConnected) {
                        previewEl.innerHTML = '<img src="' + SB.resolveImageUrl(editUrl) + '" alt="A-Pose" />';
                    }
                    SB.assets.add({
                        url: editUrl,
                        type: "apose",
                        renderMode: "sprite",
                        // Link to the image the A-Pose was generated from so it
                        // nests under that image's gallery book (like edits).
                        parentUrl: sourceImageUrl,
                        sourceEntity: aposeMeta,
                        params: body,
                        expression: "default",
                    });
                    // Refresh the inline Ref Sheet view (so the A-Pose cell shows
                    // the new pose) if this character's panel is on screen.
                    try {
                        if (SB._charRefMode && SB.state && SB.state.activeEntity &&
                            SB.state.activeEntity.characters === charEntity.id &&
                            SB.renderEntityPreview) {
                            SB.renderEntityPreview("characters", SB.getPreviewTitleForType("characters"));
                        }
                    } catch (e) {}
                }
                if (progressEl && progressEl.isConnected) progressEl.style.display = "none";
                if (buttonEl && buttonEl.isConnected) { buttonEl.disabled = false; buttonEl.innerHTML = SB.icon("body", 14) + " A-Pose"; }
                if (statusEl && statusEl.isConnected) statusEl.textContent = "Done!";
            },
            onError: function () {
                SB._endGenTracking();
                if (progressEl && progressEl.isConnected) progressEl.style.display = "none";
                if (buttonEl && buttonEl.isConnected) { buttonEl.disabled = false; buttonEl.innerHTML = SB.icon("body", 14) + " A-Pose"; }
                if (statusEl && statusEl.isConnected) statusEl.textContent = "Error";
            },
        });

    } catch (err) {
        console.error("A-Pose generation error:", err);
        if (statusEl) statusEl.textContent = "Error: " + err.message;
        if (progressEl) progressEl.style.display = "none";
        buttonEl.disabled = false;
        buttonEl.innerHTML = SB.icon("body", 14) + " A-Pose";
    }
};


// Multi-view Character Reference Sheet Generator
// ===========================================================================

/**
 * All available ref sheet views. "Front" is the A-Pose itself and is never
 * re-generated — it's included automatically when the character has one.
 */
SB._refSheetViews = [
    { key: "front",      prompt: "<sks> front view eye-level shot full body shot",      label: "Front" },
    { key: "left",       prompt: "<sks> left side view eye-level shot full body shot",  label: "Left" },
    { key: "back",       prompt: "<sks> back view eye-level shot full body shot",       label: "Back" },
    { key: "right",      prompt: "<sks> right side view eye-level shot full body shot", label: "Right" },
    { key: "three_qtr",  prompt: "<sks> three-quarter view eye-level shot full body shot", label: "3/4 View" },
    { key: "above",      prompt: "<sks> front view high-angle shot full body shot",     label: "Above" },
];

/**
 * Show a pose-picker dialog so the user can choose which ref views to generate.
 * The A-Pose (front) is always included if it exists and is not re-generated.
 */
SB._generateRefSheet = function (entity, buttonEl) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }
    if (!entity || !entity.id) return;

    // Reload the entity from storage — the panel's cached object can be stale
    // (e.g. a newer A-Pose was generated without a panel re-render), which
    // would otherwise make us pick the wrong / first A-Pose.
    var fresh = SB.loadEntities("characters").find(function (e) { return e.id === entity.id; });
    if (fresh) entity = fresh;

    // Reference sheets are always built from the generated A-Pose so every
    // view shares a consistent base. (A separate "from image" function can be
    // added later for sourcing off an arbitrary reference image.)
    var aPoseUrl = SB._activeAPoseUrl(entity);
    if (!aPoseUrl) { alert("Generate an A-Pose for this character first — the reference sheet is built from the A-Pose."); return; }
    var sourceUrl = aPoseUrl;

    var hasAPose = true;
    var esc = SB.escapeHtml;

    // Remove existing overlay if any
    var existing = document.getElementById("refSheetPickerOverlay");
    if (existing) existing.remove();

    var overlay = document.createElement("div");
    overlay.id = "refSheetPickerOverlay";
    overlay.className = "import-review-overlay";

    // Build checkboxes for each view
    var viewsHtml = SB._refSheetViews.map(function (v) {
        var isFront = v.key === "front";
        // Front is the A-Pose — always included (locked on) if entity has one,
        // otherwise offered as a generatable option
        var checked = isFront ? hasAPose : (v.key === "left" || v.key === "back" || v.key === "right");
        var disabled = isFront && hasAPose;
        var note = isFront && hasAPose ? ' <span style="opacity:0.6;font-size:0.75rem;">(uses A-Pose)</span>' : '';
        return '<label class="ref-pose-option" style="display:flex;align-items:center;gap:0.5rem;padding:0.35rem 0;cursor:' + (disabled ? 'default' : 'pointer') + ';">' +
            '<input type="checkbox" data-view-key="' + v.key + '"' +
                (checked ? ' checked' : '') +
                (disabled ? ' disabled' : '') + ' />' +
            '<span>' + esc(v.label) + note + '</span>' +
        '</label>';
    }).join('');

    overlay.innerHTML = '<div class="import-review-modal" style="max-width:400px;">' +
        '<div class="import-review-header">' +
            '<h3>Reference Sheet Poses</h3>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div style="padding:0.6rem 1rem;">' +
            '<div style="font-size:0.8rem;opacity:0.7;margin-bottom:0.5rem;">Select which poses to generate for the reference sheet.</div>' +
            viewsHtml +
        '</div>' +
        '<div class="import-review-footer">' +
            '<button class="btn btn-ghost" data-action="cancel">Cancel</button>' +
            '<button class="btn btn-primary" data-action="confirm">' + SB.icon("grid", 13) + ' Generate</button>' +
        '</div>' +
    '</div>';

    document.body.appendChild(overlay);

    overlay.querySelector('.import-review-close').addEventListener('click', function () { overlay.remove(); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('[data-action="cancel"]').addEventListener('click', function () { overlay.remove(); });
    overlay.querySelector('[data-action="confirm"]').addEventListener('click', function () {
        var selectedKeys = [];
        overlay.querySelectorAll('input[type="checkbox"]').forEach(function (cb) {
            if (cb.checked) selectedKeys.push(cb.dataset.viewKey);
        });
        if (!selectedKeys.length) { alert("Select at least one pose."); return; }
        overlay.remove();
        SB._runRefSheetGeneration(entity, selectedKeys, buttonEl);
    });
};

/**
 * Execute ref sheet generation for the selected views.
 * The "front" view uses the existing A-Pose instead of generating a new one.
 */
SB._runRefSheetGeneration = async function (entity, selectedKeys, buttonEl) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    // Reload fresh so we read the current active A-Pose, not a stale cache.
    var freshEntity = SB.loadEntities("characters").find(function (e) { return e.id === entity.id; });
    if (freshEntity) entity = freshEntity;
    var aPoseUrl = SB._activeAPoseUrl(entity);
    if (!aPoseUrl) {
        alert("Generate an A-Pose for this character first — the reference sheet is built from the A-Pose.");
        if (buttonEl) { buttonEl.disabled = false; buttonEl.innerHTML = SB.icon("grid", 14) + " Ref"; }
        return;
    }
    var sourceUrl = aPoseUrl;

    // Original reference image, auto-added as an extra reference on each
    // generated view so likeness stays consistent across angles. Prefer the
    // image the active A-Pose was generated from; fall back to the latest
    // gallery image for the character.
    var aposeObj = null;
    if (entity.media && entity.media.aposes && entity.media.aposes.length) {
        var apIdx = entity.media.activeAPoseIdx || 0;
        if (apIdx >= entity.media.aposes.length) apIdx = 0;
        aposeObj = entity.media.aposes[apIdx];
    }
    var latestAsset = SB.assets.query({ entityId: entity.id, type: "image" })[0];
    var originalRefUrl = (aposeObj && aposeObj.sourceUrl) || (latestAsset ? latestAsset.url : null);

    // Separate front (A-Pose) from views that need generation
    var hasAPoseFront = selectedKeys.indexOf("front") !== -1 && aPoseUrl;
    var viewsToGenerate = [];
    selectedKeys.forEach(function (key) {
        if (key === "front" && aPoseUrl) return; // skip — use A-Pose directly
        var viewDef = SB._refSheetViews.find(function (v) { return v.key === key; });
        if (viewDef) viewsToGenerate.push(viewDef);
    });

    var totalSteps = viewsToGenerate.length;
    buttonEl.disabled = true;
    buttonEl.textContent = "0/" + (totalSteps + (hasAPoseFront ? 1 : 0));
    var statusEl = document.getElementById("aposeStatus");
    var previewEl = document.getElementById("aposePreview");
    var progressEl = document.getElementById("aposeProgress");
    var fillEl = document.getElementById("aposeFill");
    var pctEl = document.getElementById("aposePct");
    if (statusEl) statusEl.textContent = "Generating reference sheet...";
    if (progressEl) progressEl.style.display = "";

    var headers = SB.comfyHeaders();
    var viewUrls = [];

    // Add A-Pose as front view immediately (no generation needed)
    if (hasAPoseFront) {
        viewUrls.push({ url: aPoseUrl, label: "Front" });
    }

    // Persist a resumable session record. The ref-sheet workflow is an
    // in-memory loop, so without this a page refresh mid-generation loses
    // every queued view and the final composite never runs. The record is
    // updated as views complete and deleted on success (see _resumeRefSheets).
    var rsRecord = {
        entityId:   entity.id,
        entityName: entity.name,
        comfyUrl:   comfy,
        done:       viewUrls.slice(),   // completed views incl. front A-Pose
        pending:    [],                  // [{ label, promptId }] still generating
        createdAt:  Date.now(),
    };
    SB._saveRefSheetRecord(rsRecord);

    try {
        for (var vi = 0; vi < viewsToGenerate.length; vi++) {
            var view = viewsToGenerate[vi];
            var displayIdx = viewUrls.length + 1;
            var displayTotal = totalSteps + (hasAPoseFront ? 1 : 0);
            buttonEl.textContent = displayIdx + "/" + displayTotal + " " + view.label;

            var body = {
                image_url: sourceUrl,
                camera_prompt: view.prompt,
                reference_images: (originalRefUrl && originalRefUrl !== sourceUrl) ? [originalRefUrl] : [],
                lora_strength: 1.0,
                seed: SB._randomSeed(),
            };

            var res = await fetch(apiBase + "/api/edit/camera", {
                method: "POST", headers: headers, body: JSON.stringify(body),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || "Failed for " + view.label);

            // Mark this view as in-flight in the persisted record so a refresh
            // can re-attach to it by prompt_id.
            rsRecord.pending.push({ label: view.label, promptId: data.prompt_id });
            SB._saveRefSheetRecord(rsRecord);

            SB._startGenTracking("Ref sheet — " + view.label, { source: "entity", type: "characters", entityId: entity.id });
            var viewUrl = await new Promise(function (resolve) {
                SB.jobs.start({
                    type: "edit_camera", shotIdx: -1, comfyUrl: comfy,
                    clientId: data.client_id, promptId: data.prompt_id,
                    meta: { view: view.label },
                    onProgress: function (job, info) {
                        if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                        SB._updateMiniPreviewProgress(info.percent || 0);
                        try {
                            buttonEl.textContent = displayIdx + "/" + displayTotal + " " + info.percent + "%";
                            if (fillEl && fillEl.isConnected) fillEl.style.width = info.percent + "%";
                            if (pctEl && pctEl.isConnected) pctEl.textContent = view.label + " " + info.percent + "%";
                        } catch (e) {}
                    },
                    onPreview: function (job, pvData) {
                        if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                        SB._updateMiniPreviewImage(pvData.url);
                        try {
                            if (previewEl && previewEl.isConnected && pvData && pvData.url) {
                                previewEl.innerHTML = '<img src="' + pvData.url + '" alt="' + view.label + ' preview" />';
                            }
                        } catch (e) {}
                    },
                    onComplete: function (job, result) { SB._endGenTracking(); resolve(result.editUrl || null); },
                    onError: function () { SB._endGenTracking(); resolve(null); },
                });
            });
            if (viewUrl) viewUrls.push({ url: viewUrl, label: view.label });

            // Update the persisted record: this view is no longer pending.
            rsRecord.pending = rsRecord.pending.filter(function (p) { return p.promptId !== data.prompt_id; });
            if (viewUrl) rsRecord.done.push({ label: view.label, url: viewUrl });
            SB._saveRefSheetRecord(rsRecord);
        }

        if (!viewUrls.length) throw new Error("No views generated");

        // Save individual view URLs to entity.media.refViews. Key by the
        // canonical view-def key (front/left/back/... — NOT a label slug) and
        // record the prompt + kind so a single view can later be redone and the
        // sheet recomposited. The label→def lookup uses _refSheetViews.
        var charList = SB.loadEntities("characters");
        var ch = charList.find(function (e) { return e.id === entity.id; });
        if (ch) {
            var media = SB._ensureEntityMedia(ch);
            viewUrls.forEach(function (v) {
                var vdef = SB._refSheetViews.find(function (d) { return d.label === v.label; });
                var vkey = vdef ? vdef.key : v.label.toLowerCase().replace(/[\s\/]+/g, "_");
                media.refViews[vkey] = {
                    url: v.url,
                    label: v.label,
                    key: vkey,
                    prompt: vdef ? vdef.prompt : null,
                    kind: "refsheet",
                    createdAt: Date.now(),
                };
            });
            SB.saveEntities("characters", charList);
        }

        buttonEl.textContent = "Compositing...";
        var sheetDataUrl = await SB._compositeRefSheet(viewUrls, entity.name);

        if (sheetDataUrl) {
            // Reload entity list to get latest state
            charList = SB.loadEntities("characters");
            ch = charList.find(function (e) { return e.id === entity.id; });
            if (ch) {
                var media = SB._ensureEntityMedia(ch);
                media.refSheetUrl = sheetDataUrl;
                SB.saveEntities("characters", charList);
            }

            if (previewEl && previewEl.isConnected) {
                previewEl.innerHTML = '<img src="' + sheetDataUrl + '" alt="Reference Sheet" />';
            }
            if (statusEl && statusEl.isConnected) statusEl.textContent = "Reference sheet complete!";

            // Surface the saved ref-sheet strip inline right away so it's
            // viewable without waiting for a panel re-render.
            try {
                var apPanel = document.getElementById("charRefPanel");
                if (apPanel && ch && SB._refSheetStripHtml) {
                    var oldStrip = apPanel.querySelector("#aposeRefSheet");
                    if (oldStrip) oldStrip.remove();
                    var stripHtml = SB._refSheetStripHtml(ch);
                    if (stripHtml) {
                        apPanel.insertAdjacentHTML("beforeend", stripHtml);
                        var newStrip = apPanel.querySelector("#aposeRefSheet");
                        if (newStrip) newStrip.addEventListener("click", function () { SB._showRefSheetModal(ch); });
                    }
                }
            } catch (e) {}
        }
        // Workflow finished (composite saved) — drop the resumable record.
        SB._clearRefSheetRecord(entity.id);
        if (progressEl && progressEl.isConnected) progressEl.style.display = "none";
        buttonEl.disabled = false;
        buttonEl.innerHTML = SB.icon("grid", 14) + " Ref";
    } catch (err) {
        console.error("Reference sheet error:", err);
        SB._clearRefSheetRecord(entity.id);
        if (statusEl) statusEl.textContent = "Error: " + err.message;
        if (progressEl && progressEl.isConnected) progressEl.style.display = "none";
        buttonEl.disabled = false;
        buttonEl.innerHTML = SB.icon("grid", 14) + " Ref";
    }
};
SB._compositeRefSheet = async function (viewUrls, characterName) {
    var images = [];
    for (var i = 0; i < viewUrls.length; i++) {
        var img = await new Promise(function (resolve) {
            var im = new Image();
            im.crossOrigin = "anonymous";
            im.onload = function () { resolve(im); };
            im.onerror = function () { resolve(null); };
            im.src = SB.resolveImageUrl(viewUrls[i].url);
        });
        if (img) images.push({ img: img, label: viewUrls[i].label });
    }
    if (!images.length) return null;

    var cellW = images[0].img.naturalWidth;
    var cellH = images[0].img.naturalHeight;
    // Dynamic grid: pick columns based on image count
    var count = images.length;
    var cols = count <= 2 ? count : count <= 4 ? 2 : 3;
    var rows = Math.ceil(count / cols);
    var pad = 20;
    var titleH = 60;
    var labelH = 30;
    var sheetW = cols * cellW + (cols + 1) * pad;
    var sheetH = titleH + rows * (cellH + labelH) + (rows + 1) * pad;

    var canvas = document.createElement("canvas");
    canvas.width = sheetW;
    canvas.height = sheetH;
    var ctx = canvas.getContext("2d");

    ctx.fillStyle = "#1a1a2e";
    ctx.fillRect(0, 0, sheetW, sheetH);

    ctx.fillStyle = "#e2e8f0";
    ctx.font = "bold 32px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText((characterName || "Character") + " Reference Sheet", sheetW / 2, titleH - 15);

    for (var v = 0; v < images.length; v++) {
        var col = v % cols;
        var row = Math.floor(v / cols);
        var x = pad + col * (cellW + pad);
        var y = titleH + pad + row * (cellH + labelH + pad);
        ctx.drawImage(images[v].img, x, y, cellW, cellH);
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillRect(x, y + cellH, cellW, labelH);
        ctx.fillStyle = "#f59e0b";
        ctx.font = "bold 18px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(images[v].label, x + cellW / 2, y + cellH + labelH - 8);
    }

    return canvas.toDataURL("image/png");
};

// ===========================================================================
// Redo a single view (both the reference-sheet and multi-view workflows)
// ===========================================================================

/**
 * Descriptor that lets the redo + recomposite logic stay agnostic about which
 * sheet it's operating on. `kind` is "refsheet" or "charviews".
 */
SB._sheetSpec = function (kind) {
    if (kind === "charviews") {
        return {
            kind: "charviews",
            defs: SB._charViewDefs,
            // Source/views/composite now live on the ACTIVE sheet object
            // (media.charViewsSheets[activeCharViewsIdx]); see _activeSheet.
            source: function (e) { var s = SB._activeSheet(e, "charviews"); return s ? s.source : null; },
            redoable: function () { return true; },
            recomposite: function (e) { return SB._recompositeCharViews(e); },
        };
    }
    return {
        kind: "refsheet",
        // A dedicated A-Pose cell (the base the views derive from), the standard
        // reference angles, PLUS the showcase multi-view angles — all generatable.
        defs: [{ key: "apose", prompt: null, label: "A-Pose" }]
            .concat(SB._refSheetViews)
            .concat(SB._charViewDefs || []),
        // Ref Sheet and Multiview are two views of the SAME sheet: ref views
        // generate from the SELECTED multiview sheet's source (shared + stable),
        // falling back to the active A-Pose.
        source: function (e) { var cv = SB._activeSheet(e, "charviews"); return (cv && cv.source) || SB._activeAPoseUrl(e); },
        // A-Pose has its own generation path (not the camera redo).
        redoable: function (key) { return key !== "apose"; },
        recomposite: function (e) { return SB._recompositeRefSheet(e); },
    };
};

// ---- Merged-sheet helpers ----
// Ref Sheet + Multiview are two views of ONE sheet. Each view keeps its own
// composite image; a view cell rebuilds whichever composite its key feeds.
SB._sheetUrlField = function (kind) { return kind === "refsheet" ? "refSheetUrl" : "sheetUrl"; };
SB._keyCompositeKind = function (key) {
    return (SB._charViewDefs || []).some(function (d) { return d.key === key; }) ? "charviews" : "refsheet";
};

/**
 * Pure helper: build the ordered list of cells for the inline sheet view of a
 * character (used by the per-cell Ref / Views panel). Each cell describes one
 * slot in the sheet so the renderer can decide whether to show an image, a
 * "Redo" control, or a "+ Generate" button — without itself touching the DOM.
 *
 * Cell shape: {
 *   key:         string,        // view def key, or "_source" for the read-only ref cell
 *   label:       string,
 *   url:         string|null,   // image URL, or null when not yet generated
 *   generatable: boolean,       // true when this cell can be (re)generated via _redoSheetView
 *   isFront:     boolean,       // refsheet: this cell IS the A-Pose (read-only base)
 *   isSource:    boolean,       // charviews: this cell IS the chosen reference image (read-only)
 *   prompt:      string|null,
 * }
 *
 * Ordering: for "charviews" the generatable view defs come first (in def order)
 * followed by the read-only reference cell; for "refsheet" the front (A-Pose)
 * cell is emitted in its def position and is never independently generatable.
 */
SB._buildSheetCells = function (entity, kind) {
    var spec = SB._sheetSpec(kind);
    var sheet = SB._activeSheet ? SB._activeSheet(entity, kind) : null;
    var views = (sheet && sheet.views) || {};
    var cells = [];

    (spec.defs || []).forEach(function (d) {
        if (kind === "refsheet" && d.key === "apose") {
            // Dedicated A-Pose cell — its own generation path; it's the base the
            // other reference views derive from.
            cells.push({
                key: "apose", label: d.label,
                url: SB._activeAPoseUrl(entity) || null,
                generatable: true, isFront: false, isSource: false, isApose: true,
                prompt: null,
            });
            return;
        }
        var v = views[d.key];
        // Merged sheet: a view cell's image is shared across both views (the
        // showcase angles appear in Ref Sheet and Multiview alike), so show any
        // stored url for this def key regardless of which view generated it.
        var url = (v && v.url) ? v.url : null;
        cells.push({
            key: d.key, label: d.label, url: url,
            urlNoBg: (v && v.urlNoBg) || null,
            generatable: !!spec.redoable(d.key),
            isFront: false, isSource: false,
            prompt: d.prompt || null,
        });
    });

    if (kind === "charviews") {
        var sourceCell = {
            key: "_source", label: "Reference",
            url: spec.source(entity) || null,
            generatable: false, isFront: false, isSource: true,
            prompt: null,
        };
        // Place the reference in the bottom-left slot so the 2-column grid
        // mirrors the saved contact-sheet layout:
        //   face front | face side
        //   reference  | full body
        cells.splice(2, 0, sourceCell);
    }

    return cells;
};

// ===========================================================================
// Inline per-cell sheet view (Ref / Views) — rendered into #charRefPanel
// instead of firing a batch generation. Each cell is an image (+ Redo) or a
// "+ Generate" button; the whole thing reuses _redoSheetView for per-cell
// generation so there is a single generation path.
// ===========================================================================

// Panel display mode: null = default A-Pose view; "refsheet" | "charviews" =
// inline sheet view. renderEntityPreview honours this so the sheet view sticks
// across the panel re-renders that happen when a view finishes generating.
SB._charRefMode = null;

// In-flight per-cell generation state, keyed by "entityId|kind|viewKey" →
// { pct, previewUrl }. Kept outside the DOM so a panel re-render (which rebuilds
// every cell) can restore the live progress/preview overlay for cells that are
// still generating, instead of dropping back to a "+" and losing the preview.
SB._cellGenState = {};
SB._cellGenKey = function (entityId, kind, key) { return entityId + "|" + kind + "|" + key; };
// Which background variant a cell is currently showing (true = no-bg). Kept in a
// module map so it survives panel re-renders.
SB._cellBgVariant = SB._cellBgVariant || {};

/** Set the source image of the active sheet of `kind` (creating one if none). */
SB._setSheetSource = function (entityId, kind, url) {
    var list = SB.loadEntities("characters");
    var ent = list.find(function (e) { return e.id === entityId; });
    if (!ent) return;
    var sheet = SB._ensureActiveSheet(ent, kind, url);
    sheet.source = url;
    SB.saveEntities("characters", list);
};

/**
 * Rebuild the active sheet's composite from its current source + stored views
 * and persist it. Lets the contact sheet reflect a new reference image (the
 * source / front cell) without regenerating any views.
 */
SB._recompositeActiveSheet = async function (entityId, kind) {
    var ch = SB.loadEntities("characters").find(function (e) { return e.id === entityId; });
    if (!ch) return;
    var sheetUrl = await SB._sheetSpec(kind).recomposite(ch);
    if (!sheetUrl) return;
    var list = SB.loadEntities("characters");
    var e2 = list.find(function (e) { return e.id === entityId; });
    var sheet = SB._activeSheet(e2, kind);
    if (sheet) { sheet[SB._sheetUrlField(kind)] = sheetUrl; SB.saveEntities("characters", list); }
};

/**
 * Gather candidate reference images for a character and let the user pick one,
 * calling onPick(url). Auto-picks when there is only a single candidate.
 */
SB._pickSheetSource = function (entity, kind, onPick) {
    var imgs   = SB.assets.query({ entityId: entity.id, type: "image" });
    var edits  = SB.assets.query({ entityId: entity.id, type: "edit" });
    var aposes = SB.assets.query({ entityId: entity.id, type: "apose" });
    var allSources = imgs.concat(edits).concat(aposes).sort(function (a, b) {
        return (b.createdAt || 0) - (a.createdAt || 0);
    });
    if (!allSources.length) {
        alert("Generate at least one image for this character first (use Quick Image), then pick it as the reference.");
        return;
    }
    if (allSources.length === 1) { onPick(allSources[0].url); return; }
    SB._showCharViewsSourcePicker(entity, allSources, null, onPick);
};

/** Switch the active sheet of `kind` by delta (wraps). Persists + returns true. */
SB._switchSheet = function (entityId, kind, delta) {
    var list = SB.loadEntities("characters");
    var ent = list.find(function (e) { return e.id === entityId; });
    if (!ent) return false;
    var media = SB._ensureEntityMedia(ent);
    var ck = SB._sheetCollKey(kind);
    var arr = media[ck.list] || [];
    if (arr.length < 2) return false;
    var idx = (media[ck.idx] || 0) + delta;
    idx = ((idx % arr.length) + arr.length) % arr.length;
    media[ck.idx] = idx;
    SB.saveEntities("characters", list);
    return true;
};

/**
 * Switch #charRefPanel into the inline sheet view for `kind`
 * ("refsheet" | "charviews"). Ref defaults its source to the A-Pose; Views
 * prompts for a reference image the first time. Both support multiple sheets.
 */
SB._openCharRefSheet = function (entity, kind) {
    var panel = document.getElementById("charRefContent") || document.getElementById("charRefPanel");
    if (!panel || !entity) return;
    var fresh = SB.loadEntities("characters").find(function (e) { return e.id === entity.id; }) || entity;

    if (kind === "refsheet") {
        if (!SB._activeSheet(fresh, "refsheet") && !SB._activeAPoseUrl(fresh)) {
            alert("Generate an A-Pose first, or use Views to build a sheet from any reference image.");
            return;
        }
        // Ensure an active ref sheet exists, defaulting its source to the A-Pose.
        if (!SB._activeSheet(fresh, "refsheet")) {
            var list = SB.loadEntities("characters");
            var e2 = list.find(function (e) { return e.id === fresh.id; });
            SB._addSheet(e2, "refsheet", SB._activeAPoseUrl(e2));
            SB.saveEntities("characters", list);
            fresh = e2;
        }
        SB._renderCharRefSheetView(panel, fresh, "refsheet");
        return;
    }

    // charviews — needs a chosen reference source image.
    var active = SB._activeSheet(fresh, "charviews");
    if (active && active.source) { SB._renderCharRefSheetView(panel, fresh, "charviews"); return; }
    SB._pickSheetSource(fresh, "charviews", function (selectedUrl) {
        SB._setSheetSource(fresh.id, "charviews", selectedUrl);
        var e2 = SB.loadEntities("characters").find(function (e) { return e.id === fresh.id; }) || fresh;
        SB._renderCharRefSheetView(panel, e2, "charviews");
    });
};

/**
 * Flatten a gallery book into a pickable image list (base → step 2 → step 3 →
 * each edit/view), deduped by URL. Pure — used by the per-cell image picker.
 */
SB._bookImageList = function (book) {
    if (!book) return [];
    var out = [];
    if (book.url) out.push({ url: book.url, label: "Base" });
    var steps = book.steps || {};
    ["2", "3"].forEach(function (s) {
        var u = Array.isArray(steps[s]) ? steps[s][0] : steps[s];
        if (u) out.push({ url: u, label: "Step " + s });
    });
    (book.edits || []).forEach(function (ed) {
        if (!ed || !ed.url) return;
        var t = ed.type || "edit";
        var label = t === "apose" ? "A-Pose" : t === "instruct" ? "Edit" : t;
        out.push({ url: ed.url, label: label });
    });
    var seen = {}, dedup = [];
    out.forEach(function (it) { if (it.url && !seen[it.url]) { seen[it.url] = 1; dedup.push(it); } });
    return dedup;
};

/**
 * Assign an existing image URL directly into one sheet cell (view) and
 * recomposite — WITHOUT registering anything in the gallery (no new base, no
 * parent promotion). For manually dropping a chosen frame into a cell.
 */
SB._assignViewImage = async function (entityId, kind, key, url) {
    if (!url) return null;
    var charList = SB.loadEntities("characters");
    var ch = charList.find(function (e) { return e.id === entityId; });
    if (!ch) return null;
    var spec = SB._sheetSpec(kind);
    var def = (spec.defs || []).find(function (d) { return d.key === key; });
    var source = (spec.source && spec.source(ch)) || url;
    var sheet = SB._ensureActiveSheet(ch, kind, source);
    var prev = sheet.views[key] || {};
    sheet.views[key] = {
        url: url, label: prev.label || (def && def.label) || key,
        key: key, kind: kind, manual: true, createdAt: Date.now(),
    };
    SB.saveEntities("characters", charList);

    // Rebuild the composite this KEY feeds (so a shared cell updates the right
    // composite), store it in that composite's field.
    var compKind = SB._keyCompositeKind(key);
    var sheetUrl = await SB._sheetSpec(compKind).recomposite(ch);
    if (sheetUrl) {
        charList = SB.loadEntities("characters");
        ch = charList.find(function (e) { return e.id === entityId; });
        var s2 = SB._ensureActiveSheet(ch, kind, source);
        s2[SB._sheetUrlField(compKind)] = sheetUrl;
        SB.saveEntities("characters", charList);
    }
    return ch;
};

/** Small modal listing candidate images; calls onPick(url) on selection,
 *  and onClose() whenever it closes (pick or cancel). */
SB._openCellImagePicker = function (images, titleLabel, onPick, onClose) {
    if (!images || !images.length) { alert("No images available to pick from."); return; }
    var esc = SB.escapeHtml;
    var existing = document.getElementById("cellImagePickerOverlay");
    if (existing) existing.remove();
    var overlay = document.createElement("div");
    overlay.id = "cellImagePickerOverlay";
    overlay.className = "import-review-overlay";
    var thumbs = images.map(function (im) {
        return '<div class="apose-source-thumb" data-pick-url="' + esc(im.url) + '">' +
            '<img src="' + esc(SB.resolveThumbUrl(im.url)) + '" alt="img" />' +
            '<span class="apose-source-step">' + esc(im.label || "") + '</span>' +
        '</div>';
    }).join('');
    overlay.innerHTML = '<div class="import-review-modal" style="max-width:560px;">' +
        '<div class="import-review-header"><h3>Choose image for ' + esc(titleLabel || "cell") + '</h3>' +
        '<button class="import-review-close">&times;</button></div>' +
        '<div style="padding:0.6rem 0.8rem;"><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:0.4rem;max-height:360px;overflow-y:auto;">' + thumbs + '</div></div>' +
    '</div>';
    document.body.appendChild(overlay);
    function close() { overlay.remove(); if (typeof onClose === "function") onClose(); }
    overlay.querySelector('.import-review-close').addEventListener('click', close);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    overlay.querySelectorAll('.apose-source-thumb').forEach(function (t) {
        t.addEventListener('click', function () { var u = t.dataset.pickUrl; close(); if (u && onPick) onPick(u); });
    });
};

/**
 * Render the per-cell grid for a sheet into the panel and wire its controls.
 * Pure data comes from _buildSheetCells; generation is delegated to
 * _redoSheetView (with onComplete re-rendering this view in place).
 */
SB._renderCharRefSheetView = function (panel, entity, kind) {
    if (!panel || !entity) return;
    // Always read fresh so the sheet count/index and views are current.
    entity = SB.loadEntities("characters").find(function (e) { return e.id === entity.id; }) || entity;
    SB._charRefMode = kind;
    var esc = SB.escapeHtml;
    var entityId = entity.id;
    var cells = SB._buildSheetCells(entity, kind);
    var title = kind === "charviews" ? "Character Views" : "Reference Sheet";
    var missingCount = cells.filter(function (c) { return c.generatable && !c.url; }).length;

    var media = SB._ensureEntityMedia(entity);
    var ck = SB._sheetCollKey(kind);
    var sheetCount = (media[ck.list] || []).length;
    var sheetIdx = media[ck.idx] || 0;
    if (sheetIdx >= sheetCount) sheetIdx = 0;
    var _activeS = SB._activeSheet(entity, kind);
    var activeSheetUrl = _activeS && _activeS[SB._sheetUrlField(kind)];

    function cellHtml(c) {
        var badge = c.isFront ? ' <span style="opacity:.7;">(A-Pose)</span>'
            : c.isSource ? ' <span style="opacity:.7;">(reference)</span>' : '';
        var inner;
        // A cell that is mid-generation always renders the live overlay, so the
        // progress/preview survives panel re-renders that happen during the job.
        var gen = SB._cellGenState[SB._cellGenKey(entityId, kind, c.key)];
        if (gen) {
            inner = '<img class="cell-preview" alt="preview" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;' + (gen.previewUrl ? '' : 'display:none;') + '"' + (gen.previewUrl ? ' src="' + esc(gen.previewUrl) + '"' : '') + ' />' +
                '<span class="cell-progress" style="position:relative;z-index:1;font-size:0.78rem;color:#fff;background:rgba(0,0,0,0.6);padding:2px 8px;border-radius:10px;">' + (gen.pct || 0) + '%</span>';
            return '<div class="char-ref-cell" data-key="' + esc(c.key) + '" style="position:relative;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--surf2);min-height:120px;display:flex;align-items:center;justify-content:center;">' + inner + '</div>';
        }
        if (c.url) {
            var redo = c.generatable
                ? '<button type="button" class="cell-redo btn btn-ghost btn-small" data-key="' + esc(c.key) + '" title="Regenerate" style="position:absolute;top:4px;right:4px;padding:2px 6px;">' + SB.icon("refresh-cw", 12) + '</button>'
                : '';
            // Background variants: a cell can hold a with-bg and a no-bg version
            // (both stored). Toggle which is shown, or generate the no-bg one.
            var bgKey = SB._cellGenKey(entityId, kind, c.key);
            var showNoBg = !!((SB._cellBgVariant || {})[bgKey] && c.urlNoBg);
            var displayUrl = showNoBg ? c.urlNoBg : c.url;
            var bgCtrl = "";
            if (!c.isApose && !c.isSource) {
                bgCtrl = c.urlNoBg
                    ? '<button type="button" class="cell-bgtoggle btn btn-ghost btn-small" data-key="' + esc(c.key) + '" title="Toggle background on/off" style="position:absolute;bottom:22px;right:4px;padding:2px 6px;z-index:2;font-size:0.66rem;">' + (showNoBg ? "No-BG" : "BG") + '</button>'
                    : '<button type="button" class="cell-bgremove btn btn-ghost btn-small" data-key="' + esc(c.key) + '" title="Generate a background-removed version" style="position:absolute;bottom:22px;right:4px;padding:2px 6px;z-index:2;">✂</button>';
            }
            inner = '<img src="' + esc(SB.resolveImageUrl(displayUrl)) + '" alt="' + esc(c.label) + '" style="width:100%;height:100%;object-fit:cover;display:block;' + (showNoBg ? 'background:conic-gradient(#7a7a7a 90deg,#9a9a9a 0 180deg,#7a7a7a 0 270deg,#9a9a9a 0) 0 0/16px 16px;' : '') + '" />' +
                redo + bgCtrl +
                '<span style="position:absolute;left:0;right:0;bottom:0;font-size:0.7rem;background:rgba(0,0,0,0.6);color:#fff;padding:2px 5px;">' + esc(c.label) + badge + '</span>';
        } else if (c.generatable) {
            inner = '<button type="button" class="cell-gen" data-key="' + esc(c.key) + '" style="width:100%;height:100%;min-height:120px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;background:transparent;border:none;color:var(--text);cursor:pointer;">' +
                '<span style="font-size:1.7rem;line-height:1;">+</span>' +
                '<span style="font-size:0.78rem;opacity:0.85;">' + esc(c.label) + '</span>' +
            '</button>';
        } else {
            inner = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:120px;opacity:0.6;font-size:0.78rem;text-align:center;padding:6px;">' +
                (SB.icon ? SB.icon(kind === "charviews" ? "user" : "body", 22) : "") +
                '<div style="margin-top:4px;">' + esc(c.label) + badge + '</div>' +
            '</div>';
        }
        return '<div class="char-ref-cell" data-key="' + esc(c.key) + '" style="position:relative;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--surf2);min-height:120px;">' + inner + '</div>';
    }

    panel.classList.add("char-ref-panel--visible");
    panel.innerHTML =
        '<div style="display:flex;flex-direction:column;height:100%;min-height:0;">' +
            '<div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;padding:0.5rem 0.6rem;">' +
                '<button type="button" class="btn btn-ghost btn-small" id="charRefBackBtn">' + SB.icon("chevron-left", 14) + ' Back</button>' +
                '<span style="font-weight:600;">' + esc(title) + '</span>' +
                (function () {
                    var su = SB._sheetSpec(kind).source(entity);
                    return su
                        ? '<img id="charRefSrcThumb" src="' + esc(SB.resolveImageUrl(su)) + '" alt="source" title="Source image — click to change" style="width:30px;height:30px;object-fit:cover;border-radius:5px;border:1px solid var(--border);cursor:pointer;margin-left:0.2rem;" />'
                        : '<span id="charRefSrcThumb" title="No source — click to set" style="width:30px;height:30px;border-radius:5px;border:1px dashed var(--border);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;margin-left:0.2rem;opacity:0.6;">' + (SB.icon ? SB.icon("image", 14) : "") + '</span>';
                })() +
                (sheetCount > 1
                    ? '<span style="display:inline-flex;align-items:center;gap:2px;margin-left:0.2rem;">' +
                        '<button type="button" class="btn btn-ghost btn-small" id="charRefPrevSheet" title="Previous sheet">' + SB.icon("chevron-left", 13) + '</button>' +
                        '<span style="font-size:0.78rem;opacity:0.8;">' + (sheetIdx + 1) + '/' + sheetCount + '</span>' +
                        '<button type="button" class="btn btn-ghost btn-small" id="charRefNextSheet" title="Next sheet">' + SB.icon("chevron-right", 13) + '</button>' +
                      '</span>'
                    : '') +
                '<span style="flex:1;"></span>' +
                (kind === "charviews" ? '<button type="button" class="btn btn-primary btn-small" id="charRefShowcaseBtn"' + (activeSheetUrl ? '' : ' disabled title="Build the views first"') + '>' + SB.icon("video", 13) + ' Showcase</button>' : '') +
                '<button type="button" class="btn btn-ghost btn-small" id="charRefChangeSrcBtn" title="Use a different reference image for this sheet">' + SB.icon("image", 13) + ' Source</button>' +
                '<button type="button" class="btn btn-ghost btn-small" id="charRefNewSheetBtn" title="Start a new sheet from another reference image">' + SB.icon("plus", 13) + ' New</button>' +
            '</div>' +
            '<div style="flex:1;min-height:0;overflow-y:auto;display:grid;grid-template-columns:repeat(2,1fr);gap:0.4rem;padding:0 0.6rem;">' +
                cells.map(cellHtml).join('') +
            '</div>' +
            '<div class="apose-overlay" style="position:static;">' +
                '<div class="apose-progress" id="aposeProgress" style="display:none;">' +
                    '<div class="shot-video-progress-track"><div class="shot-video-progress-fill" id="aposeFill"></div></div>' +
                    '<span id="aposePct"></span>' +
                '</div>' +
                '<div style="display:flex;gap:0.4rem;align-items:center;padding:0.5rem 0.6rem;">' +
                    '<button type="button" class="btn btn-primary btn-small" id="charRefGenAllBtn"' + (missingCount ? '' : ' disabled') + '>' + SB.icon("grid", 13) + ' Generate all missing' + (missingCount ? ' (' + missingCount + ')' : '') + '</button>' +
                    '<button type="button" class="btn btn-ghost btn-small" id="charRefDownloadBtn"' + (activeSheetUrl ? '' : ' disabled title="Generate the views first"') + '>' + SB.icon("download", 13) + ' Download</button>' +
                    '<span class="apose-status" id="aposeStatus"></span>' +
                '</div>' +
            '</div>' +
        '</div>';

    function freshEntity() {
        return SB.loadEntities("characters").find(function (e) { return e.id === entityId; }) || entity;
    }
    function reopen(ch) { SB._renderCharRefSheetView(panel, ch || freshEntity(), kind); }

    var backBtn = panel.querySelector("#charRefBackBtn");
    if (backBtn) backBtn.addEventListener("click", function () {
        SB._charRefMode = null;
        SB.renderEntityPreview("characters", SB.getPreviewTitleForType("characters"));
    });

    var prevSheet = panel.querySelector("#charRefPrevSheet");
    if (prevSheet) prevSheet.addEventListener("click", function () {
        if (SB._switchSheet(entityId, kind, -1)) reopen();
    });
    var nextSheet = panel.querySelector("#charRefNextSheet");
    if (nextSheet) nextSheet.addEventListener("click", function () {
        if (SB._switchSheet(entityId, kind, 1)) reopen();
    });
    // Ref Sheet shares the SELECTED multiview sheet's source, so changing the
    // source from either view targets the multiview ("charviews") sheet.
    var srcKind = (kind === "refsheet") ? "charviews" : kind;
    function pickSource() {
        SB._pickSheetSource(freshEntity(), srcKind, function (url) {
            SB._setSheetSource(entityId, srcKind, url);
            // Rebuild the composite so the contact sheet uses the new reference
            // immediately, even if no views are regenerated.
            SB._recompositeActiveSheet(entityId, srcKind).then(function () { reopen(); });
        });
    }
    var changeSrcBtn = panel.querySelector("#charRefChangeSrcBtn");
    if (changeSrcBtn) changeSrcBtn.addEventListener("click", pickSource);
    var srcThumb = panel.querySelector("#charRefSrcThumb");
    if (srcThumb) srcThumb.addEventListener("click", pickSource);
    var newSheetBtn = panel.querySelector("#charRefNewSheetBtn");
    if (newSheetBtn) newSheetBtn.addEventListener("click", function () {
        SB._pickSheetSource(freshEntity(), kind, function (url) {
            var list = SB.loadEntities("characters");
            var ent = list.find(function (e) { return e.id === entityId; });
            if (!ent) return;
            SB._addSheet(ent, kind, url);
            SB.saveEntities("characters", list);
            // Composite the new sheet's reference right away.
            SB._recompositeActiveSheet(entityId, kind).then(function () { reopen(); });
        });
    });
    var downloadBtn = panel.querySelector("#charRefDownloadBtn");
    if (downloadBtn) downloadBtn.addEventListener("click", function () {
        var s = SB._activeSheet(freshEntity(), kind);
        var composite = s && s[SB._sheetUrlField(kind)];
        if (!composite) { alert("No composite yet — generate the views first."); return; }
        var safe = (entity.name || "character").replace(/[^\w-]+/g, "_");
        var a = document.createElement("a");
        a.href = SB.resolveImageUrl(composite);
        a.download = safe + (kind === "charviews" ? "_views.png" : "_refsheet.png");
        document.body.appendChild(a);
        a.click();
        a.remove();
    });
    var showcaseBtn = panel.querySelector("#charRefShowcaseBtn");
    if (showcaseBtn) showcaseBtn.addEventListener("click", function () {
        if (SB.showcaseUI && SB.showcaseUI.open) SB.showcaseUI.open(freshEntity());
    });

    // Start generation for one cell. The live state lives in SB._cellGenState
    // (not the DOM), so progress/preview survive panel re-renders during the
    // job; the DOM is always re-queried fresh by data-key.
    function generateCell(key, btn, onComplete) {
        var gkey = SB._cellGenKey(entityId, kind, key);
        SB._cellGenState[gkey] = { pct: 0, previewUrl: null };
        // Immediate feedback: turn this cell into the overlay now.
        var cell0 = panel.querySelector('.char-ref-cell[data-key="' + key + '"]');
        if (cell0) {
            cell0.style.display = "flex";
            cell0.style.alignItems = "center";
            cell0.style.justifyContent = "center";
            cell0.innerHTML =
                '<img class="cell-preview" alt="preview" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;" />' +
                '<span class="cell-progress" style="position:relative;z-index:1;font-size:0.78rem;color:#fff;background:rgba(0,0,0,0.6);padding:2px 8px;border-radius:10px;">0%</span>';
        }
        function syncDom() {
            var st = SB._cellGenState[gkey];
            if (!st) return;
            var p = document.getElementById("charRefPanel");
            var cEl = p && p.querySelector('.char-ref-cell[data-key="' + key + '"]');
            if (!cEl) return;
            var pr = cEl.querySelector(".cell-progress");
            if (pr) pr.textContent = (st.pct || 0) + "%";
            var im = cEl.querySelector(".cell-preview");
            if (im && st.previewUrl) { im.src = st.previewUrl; im.style.display = "block"; }
        }
        return SB._redoSheetView(entityId, kind, key, btn, {
            onComplete: function (ch) { delete SB._cellGenState[gkey]; if (onComplete) onComplete(ch); },
            onPct: function (label, pct) { var st = SB._cellGenState[gkey]; if (st) st.pct = pct; syncDom(); },
            onPreview: function (url) { var st = SB._cellGenState[gkey]; if (st && url) st.previewUrl = url; syncDom(); },
        }).then(function (r) { delete SB._cellGenState[gkey]; return r; });
    }

    // Generate a background-removed version of a cell's image and store it
    // alongside the original (both kept). Shows the no-bg variant when done.
    async function genCellNoBg(key) {
        var fresh = freshEntity();
        var sh = SB._activeSheet(fresh, kind);
        var v = sh && sh.views && sh.views[key];
        var srcUrl = v && v.url;
        if (!srcUrl) return;
        var apiBase = SB.getApiBaseUrl(), comfy = SB.getComfyUrl();
        if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }
        var gkey = SB._cellGenKey(entityId, kind, key);
        SB._cellGenState[gkey] = { pct: 0, previewUrl: null };
        var cell0 = panel.querySelector('.char-ref-cell[data-key="' + key + '"]');
        if (cell0) {
            cell0.style.display = "flex"; cell0.style.alignItems = "center"; cell0.style.justifyContent = "center";
            cell0.innerHTML = '<span class="cell-progress" style="font-size:0.72rem;color:#fff;background:rgba(0,0,0,0.6);padding:2px 8px;border-radius:10px;">Removing BG…</span>';
        }
        try {
            var res = await fetch(apiBase + "/api/edit/remove-bg", { method: "POST", headers: SB.comfyHeaders(), body: JSON.stringify({ image_url: srcUrl }) });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || "Background removal failed");
            if (SB._startGenTracking) SB._startGenTracking("Remove BG — " + key, { source: "entity", type: "characters", entityId: entityId });
            var editUrl = await new Promise(function (resolve, reject) {
                SB.jobs.start({
                    type: "bg_remove", entityId: entityId, entityType: "characters", comfyUrl: comfy,
                    clientId: data.client_id, promptId: data.prompt_id, meta: { cellKey: key },
                    onComplete: function (job, result) { resolve(result && result.editUrl); },
                    onError: function () { reject(new Error("Background removal failed")); },
                });
            });
            if (SB._endGenTracking) SB._endGenTracking();
            delete SB._cellGenState[gkey];
            if (editUrl) {
                var list = SB.loadEntities("characters");
                var ch = list.find(function (e) { return e.id === entityId; });
                var sh2 = SB._activeSheet(ch, kind);
                if (sh2 && sh2.views && sh2.views[key]) { sh2.views[key].urlNoBg = editUrl; SB.saveEntities("characters", list); }
                SB._cellBgVariant[gkey] = true;   // show the freshly-made no-bg version
            }
            reopen();
        } catch (err) {
            delete SB._cellGenState[gkey];
            console.error("[bg-remove]", err);
            alert("Couldn't remove background: " + err.message);
            reopen();
        }
    }

    panel.querySelectorAll(".cell-gen, .cell-redo").forEach(function (btn) {
        btn.addEventListener("click", function () {
            var k = btn.dataset.key;
            if (k === "apose") {
                // A-Pose has its own flow (source picker + instruct edit).
                if (SB._generateAPose) SB._generateAPose(freshEntity(), btn);
                return;
            }
            generateCell(k, btn, function (ch) { reopen(ch); });
        });
    });

    // Background-variant controls: toggle which variant shows, or generate the
    // no-bg version (both variants are stored on the view).
    panel.querySelectorAll(".cell-bgtoggle").forEach(function (btn) {
        btn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            var bgKey = SB._cellGenKey(entityId, kind, btn.dataset.key);
            SB._cellBgVariant[bgKey] = !SB._cellBgVariant[bgKey];
            reopen();
        });
    });
    panel.querySelectorAll(".cell-bgremove").forEach(function (btn) {
        btn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            genCellNoBg(btn.dataset.key);
        });
    });

    // Click a cell's image → open the full-size image (current variant) in a lightbox.
    cells.forEach(function (c) {
        if (!c.url) return;
        var el = panel.querySelector('.char-ref-cell[data-key="' + c.key + '"]');
        var img = el && el.querySelector("img");
        if (!img) return;
        img.style.cursor = "zoom-in";
        img.addEventListener("click", function (ev) {
            ev.stopPropagation();
            var bgKey = SB._cellGenKey(entityId, kind, c.key);
            var u = (SB._cellBgVariant[bgKey] && c.urlNoBg) ? c.urlNoBg : c.url;
            if (SB._showRefViewLightbox) SB._showRefViewLightbox(SB.resolveImageUrl(u), c.label, (entity.name || "character"));
        });
    });

    // Per-cell image assignment: drag a gallery book onto a view cell (or click
    // its "set image" button) to drop any frame from that book straight into the
    // cell — no new gallery entry. View cells assign that view; the reference
    // cell sets the sheet source.
    cells.forEach(function (c) {
        if (!(c.generatable || c.isSource) || c.isApose) return;
        var el = panel.querySelector('.char-ref-cell[data-key="' + c.key + '"]');
        if (!el) return;

        function applyUrl(url) {
            if (!url) return;
            if (c.isSource) {
                SB._setSheetSource(entityId, kind, url);
                SB._recompositeActiveSheet(entityId, kind).then(function () { reopen(); });
            } else {
                SB._assignViewImage(entityId, kind, c.key, url).then(function (ch) { reopen(ch); });
            }
        }

        var pick = document.createElement("button");
        pick.type = "button";
        pick.className = "cell-setimg btn btn-ghost btn-small";
        pick.title = "Set image from gallery";
        pick.style.cssText = "position:absolute;top:4px;left:4px;padding:2px 6px;z-index:2;";
        pick.innerHTML = SB.icon("image", 12);
        pick.addEventListener("click", function (ev) {
            ev.stopPropagation();
            var all = [], seen = {};
            (SB.assets.queryAsBooks(entityId) || []).forEach(function (b) {
                SB._bookImageList(b).forEach(function (im) { if (!seen[im.url]) { seen[im.url] = 1; all.push(im); } });
            });
            el.classList.add("cell-target-active");
            SB._openCellImagePicker(all, c.label, applyUrl, function () { el.classList.remove("cell-target-active"); });
        });
        el.appendChild(pick);

        el.addEventListener("dragover", function (ev) { ev.preventDefault(); el.classList.add("cell-drop-hover"); });
        el.addEventListener("dragleave", function () { el.classList.remove("cell-drop-hover"); });
        el.addEventListener("drop", function (ev) {
            ev.preventDefault();
            el.classList.remove("cell-drop-hover");
            var bookUrl = ev.dataTransfer.getData("application/x-sb-book") || ev.dataTransfer.getData("text/plain");
            if (!bookUrl) return;
            var book = (SB.assets.queryAsBooks(entityId) || []).find(function (b) {
                return b.url === bookUrl || SB._bookImageList(b).some(function (im) { return im.url === bookUrl; });
            });
            var list = book ? SB._bookImageList(book) : [{ url: bookUrl, label: "Image" }];
            if (list.length === 1) applyUrl(list[0].url);
            else {
                el.classList.add("cell-target-active");
                SB._openCellImagePicker(list, c.label, applyUrl, function () { el.classList.remove("cell-target-active"); });
            }
        });
    });

    var genAll = panel.querySelector("#charRefGenAllBtn");
    if (genAll) genAll.addEventListener("click", function () {
        var missing = SB._buildSheetCells(freshEntity(), kind)
            .filter(function (c) { return c.generatable && !c.url && !c.isApose; })
            .map(function (c) { return c.key; });
        if (!missing.length) return;
        genAll.disabled = true;
        (async function () {
            for (var i = 0; i < missing.length; i++) {
                // Empty onComplete suppresses the modal + mid-loop re-render;
                // each cell shows its own overlay, then we re-render once at end.
                await generateCell(missing[i], genAll, function () {});
            }
            reopen();
        })();
    });
};

/**
 * Resolve the {sourceUrl, originalRefUrl} a reference-sheet view generates
 * from. Mirrors the logic in _runRefSheetGeneration so a redo reproduces the
 * same conditioning (A-Pose base + original reference for likeness).
 */
SB._refSheetSourceRefs = function (entity) {
    // Source = the selected multiview sheet's source (shared + stable), matching
    // _sheetSpec("refsheet").source.
    var cv = SB._activeSheet(entity, "charviews");
    var sourceUrl = (cv && cv.source) || SB._activeAPoseUrl(entity);
    var aposeObj = null;
    if (entity.media && entity.media.aposes && entity.media.aposes.length) {
        var apIdx = entity.media.activeAPoseIdx || 0;
        if (apIdx >= entity.media.aposes.length) apIdx = 0;
        aposeObj = entity.media.aposes[apIdx];
    }
    // Likeness reference must be STABLE (a moving "latest asset" made each cell
    // condition on a different image). Use the A-Pose's own source, else the
    // shared source itself (→ no extra reference image).
    var originalRefUrl = (aposeObj && aposeObj.sourceUrl) || sourceUrl;
    return { sourceUrl: sourceUrl, originalRefUrl: originalRefUrl };
};

/**
 * Generate one camera-edit view and resolve to its output URL (or throw).
 * Shared by the redo flow; mirrors a single iteration of the generation loops.
 *   def     — a view def ({ key, label, prompt, width?, height? })
 *   opts    — { referenceImages?, onPct?(label,pct), onPreview?(url) }
 */
SB._regenerateSingleView = async function (def, sourceUrl, opts) {
    opts = opts || {};
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) throw new Error("Configure backend API and ComfyUI URL first.");
    if (!sourceUrl) throw new Error("No source image for " + def.label + ".");

    var body = {
        image_url: sourceUrl,
        camera_prompt: def.prompt,
        reference_images: opts.referenceImages || [],
        lora_strength: 1.0,
        seed: SB._randomSeed(),
    };
    if (def.width)  body.width  = def.width;
    if (def.height) body.height = def.height;

    var res = await fetch(apiBase + "/api/edit/camera", {
        method: "POST", headers: SB.comfyHeaders(), body: JSON.stringify(body),
    });
    var data = await res.json();
    if (!res.ok) throw new Error(data.error || ("Failed for " + def.label));

    // Surface the queued prompt id so callers can persist a resume record
    // before awaiting completion (so a page refresh mid-job isn't lost).
    if (opts.onQueued) { try { opts.onQueued(data.prompt_id, body); } catch (e) {} }

    SB._startGenTracking("Redo — " + def.label, { source: "entity", type: "characters", entityId: opts.entityId || null });
    var url = await new Promise(function (resolve) {
        SB.jobs.start({
            type: "edit_camera", shotIdx: -1, comfyUrl: comfy,
            clientId: data.client_id, promptId: data.prompt_id,
            meta: { view: def.label },
            onProgress: function (job, info) {
                if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                SB._updateMiniPreviewProgress(info.percent || 0);
                if (opts.onPct) { try { opts.onPct(def.label, info.percent || 0); } catch (e) {} }
            },
            onPreview: function (job, pvData) {
                if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                SB._updateMiniPreviewImage(pvData.url);
                if (opts.onPreview && pvData && pvData.url) { try { opts.onPreview(pvData.url); } catch (e) {} }
            },
            onComplete: function (job, result) { SB._endGenTracking(); resolve(result.editUrl || null); },
            onError: function () { SB._endGenTracking(); resolve(null); },
        });
    });
    if (!url) throw new Error("No output for " + def.label);
    return { url: url, body: body };
};

/**
 * Rebuild the reference-sheet composite from the currently-stored views.
 * Ordered by the canonical _refSheetViews order (front first).
 */
SB._recompositeRefSheet = async function (entity) {
    var sheet = SB._activeSheet(entity, "refsheet");
    var views = (sheet && sheet.views) || {};
    var source = (sheet && sheet.source) || SB._activeAPoseUrl(entity);
    var viewUrls = [];
    SB._refSheetViews.forEach(function (d) {
        if (d.key === "front") {
            // front = the generated front view if present, else the source/A-Pose.
            var fv = views.front;
            var furl = (fv && fv.url) || source;
            if (furl) viewUrls.push({ url: furl, label: d.label });
            return;
        }
        var v = views[d.key];
        if (v && v.url) viewUrls.push({ url: v.url, label: v.label || d.label });
    });
    if (!viewUrls.length) return null;
    return SB._compositeRefSheet(viewUrls, entity.name);
};

/**
 * Rebuild the multi-view (character-views) 4-quadrant composite from the
 * stored views + the persisted reference source.
 */
SB._recompositeCharViews = async function (entity) {
    var sheet = SB._activeSheet(entity, "charviews");
    if (!sheet || !sheet.source) return null;
    var views = sheet.views || {};
    var results = {};
    SB._charViewDefs.forEach(function (d) {
        var v = views[d.key];
        if (v && v.url) results[d.key] = v.url;
    });
    return SB._compositeCharacterViews(sheet.source, results, entity.name);
};

/** Persistent record key for an in-flight per-cell view job. */
SB._viewJobKey = function (promptId) { return "bw_viewjob_" + promptId; };

/**
 * Store a finished view's URL onto the active sheet, register it as a derivative
 * asset, and recomposite + save the sheet. Shared by the live redo flow and the
 * post-refresh resume flow. Returns the fresh character entity (or null).
 */
SB._storeViewResult = async function (entityId, kind, key, def, source, url, body) {
    var charList = SB.loadEntities("characters");
    var ch = charList.find(function (e) { return e.id === entityId; });
    if (!ch) return null;
    var sheet = SB._ensureActiveSheet(ch, kind, source);
    var prev = sheet.views[key] || {};
    sheet.views[key] = {
        url: url,
        label: prev.label || (def && def.label) || key,
        key: key,
        prompt: def && def.prompt,
        kind: kind,
        createdAt: Date.now(),
    };
    SB.saveEntities("characters", charList);

    // Register the new view as a derivative of its source image.
    try {
        var parentAsset = SB.assets.getByUrl(source);
        SB.assets.add({
            url: url,
            type: "edit",
            parentUrl: source,
            sourceEntity: (parentAsset && parentAsset.sourceEntity) ||
                { style: null, character: { id: ch.id, name: ch.name, tag: ch.tag }, action: null, location: null },
            prompt: def && def.prompt,
            meta: { editType: key, redo: true },
            params: body,
        });
    } catch (e) {}

    // Recomposite the composite this KEY feeds (showcase angles → the multiview
    // contact sheet; ref angles → the reference grid) and store it in that
    // composite's field — the two composites stay separate + unchanged in layout.
    var compKind = SB._keyCompositeKind(key);
    var sheetUrl = await SB._sheetSpec(compKind).recomposite(ch);
    if (sheetUrl) {
        charList = SB.loadEntities("characters");
        ch = charList.find(function (e) { return e.id === entityId; });
        var sheet2 = SB._ensureActiveSheet(ch, kind, source);
        sheet2[SB._sheetUrlField(compKind)] = sheetUrl;
        SB.saveEntities("characters", charList);
    }
    return ch;
};

/**
 * Redo a single view, then rebuild and re-save the composite sheet.
 * `kind` selects the workflow; `key` is the view def key to regenerate.
 */
SB._redoSheetView = async function (entityId, kind, key, btnEl, opts) {
    opts = opts || {};
    var spec = SB._sheetSpec(kind);
    var def = spec.defs.find(function (d) { return d.key === key; });
    if (!def || !spec.redoable(key)) return;

    // Always read fresh state — the modal's entity object can be stale.
    var entity = SB.loadEntities("characters").find(function (e) { return e.id === entityId; });
    if (!entity) return;
    var source = spec.source(entity);
    if (!source) { alert("Missing source image — can't redo this view."); return; }

    var refs = [];
    if (kind === "refsheet") {
        var sr = SB._refSheetSourceRefs(entity);
        if (sr.originalRefUrl && sr.originalRefUrl !== source) refs = [sr.originalRefUrl];
    }

    var statusEl   = document.getElementById("aposeStatus");
    var progressEl = document.getElementById("aposeProgress");
    var fillEl     = document.getElementById("aposeFill");
    var pctEl      = document.getElementById("aposePct");
    var origLabel  = btnEl ? btnEl.innerHTML : "";
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = "..."; }
    if (statusEl) statusEl.textContent = "Redoing " + def.label + "...";
    if (progressEl) progressEl.style.display = "";

    var pendingKey = null;   // persistent resume record key (set once queued)

    try {
        var out = await SB._regenerateSingleView(def, source, {
            referenceImages: refs,
            entityId: entityId,
            onQueued: function (promptId, reqBody) {
                // Persist enough to re-attach + apply the result after a refresh.
                pendingKey = SB._viewJobKey(promptId);
                try {
                    SB.db.set(pendingKey, JSON.stringify({
                        entityId: entityId, kind: kind, key: key,
                        label: def.label, prompt: def.prompt, source: source,
                        promptId: promptId, comfyUrl: SB.getComfyUrl(),
                        body: reqBody, createdAt: Date.now(),
                    }));
                } catch (e) {}
            },
            onPct: function (label, pct) {
                if (btnEl && btnEl.isConnected) btnEl.textContent = pct + "%";
                if (fillEl && fillEl.isConnected) fillEl.style.width = pct + "%";
                if (pctEl && pctEl.isConnected) pctEl.textContent = label + " " + pct + "%";
                if (typeof opts.onPct === "function") { try { opts.onPct(label, pct); } catch (e) {} }
            },
            onPreview: function (url) {
                if (typeof opts.onPreview === "function") { try { opts.onPreview(url); } catch (e) {} }
            },
        });

        var ch = await SB._storeViewResult(entityId, kind, key, def, source, out.url, out.body);
        if (!ch) throw new Error("Character no longer exists.");

        // Result is in hand — drop the resume record.
        if (pendingKey) { try { SB.db.remove(pendingKey); } catch (e) {} pendingKey = null; }

        if (statusEl && statusEl.isConnected) statusEl.textContent = def.label + " redone!";
        if (SB.toast) SB.toast(def.label + " regenerated");

        // Refresh the inline strips on the fresh state. By default re-open the
        // modal; callers in the inline panel pass opts.onComplete to re-render
        // the in-panel sheet view instead (see _renderCharRefSheetView).
        SB._refreshSheetStrips(ch);
        if (typeof opts.onComplete === "function") opts.onComplete(ch);
        else SB._showRefSheetModal(ch, kind);
    } catch (err) {
        console.error("Redo view error:", err);
        if (pendingKey) { try { SB.db.remove(pendingKey); } catch (e) {} }
        if (statusEl && statusEl.isConnected) statusEl.textContent = "Error: " + err.message;
        if (btnEl && btnEl.isConnected) { btnEl.disabled = false; btnEl.innerHTML = origLabel; }
    } finally {
        if (progressEl && progressEl.isConnected) progressEl.style.display = "none";
    }
};

/**
 * After a page refresh, re-attach to any per-cell view jobs that were in flight
 * (records written by _redoSheetView's onQueued). Reuses _resolveRefSheetView to
 * check ComfyUI history / re-track the WebSocket, then applies the result to the
 * sheet and refreshes the panel if it's showing that character.
 */
SB._resumeViewJobs = async function () {
    if (!SB.db || !SB.db.keys) return;
    var cutoff = Date.now() - 30 * 60 * 1000;
    var apiBase = SB.getApiBaseUrl();
    var keys = SB.db.keys().filter(function (k) { return k.indexOf("bw_viewjob_") === 0; });
    keys.forEach(function (k) {
        var rec;
        try { rec = JSON.parse(SB.db.get(k)); } catch (e) { SB.db.remove(k); return; }
        if (!rec || !rec.promptId || !rec.entityId) { SB.db.remove(k); return; }
        if (rec.createdAt && rec.createdAt < cutoff) { SB.db.remove(k); return; }
        var comfy = rec.comfyUrl || SB.getComfyUrl();
        var def = { key: rec.key, label: rec.label, prompt: rec.prompt };
        SB._resolveRefSheetView(apiBase, comfy, rec.promptId, async function (url) {
            try {
                if (url) {
                    await SB._storeViewResult(rec.entityId, rec.kind, rec.key, def, rec.source, url, rec.body || {});
                    // If the panel is showing this character + kind, refresh it.
                    if (SB._charRefMode === rec.kind && SB._charRefLastEntityId === rec.entityId) {
                        var panel = document.getElementById("charRefContent") || document.getElementById("charRefPanel");
                        var ent = SB.loadEntities("characters").find(function (e) { return e.id === rec.entityId; });
                        if (panel && ent) SB._renderCharRefSheetView(panel, ent, rec.kind);
                    }
                    var ent2 = SB.loadEntities("characters").find(function (e) { return e.id === rec.entityId; });
                    if (ent2) SB._refreshSheetStrips(ent2);
                }
            } catch (e) { console.warn("[viewjob] resume apply failed", e); }
            SB.db.remove(k);
        });
    });
};

/**
 * Update the inline sheet thumbnails in the A-Pose panel after a redo, so the
 * panel reflects the new composite without a full re-render.
 */
SB._refreshSheetStrips = function (entity) {
    try {
        var apPanel = document.getElementById("charRefPanel");
        if (!apPanel || !entity || !entity.media) return;
        var rsSheet = SB._activeSheet(entity, "refsheet");
        var rs = apPanel.querySelector("#aposeRefSheet img");
        if (rs && rsSheet && rsSheet.refSheetUrl) rs.src = SB.resolveImageUrl(rsSheet.refSheetUrl);
        var cvSheet = SB._activeSheet(entity, "charviews");
        var cv = apPanel.querySelector("#aposeCharViews img");
        if (cv && cvSheet && cvSheet.sheetUrl) cv.src = SB.resolveImageUrl(cvSheet.sheetUrl);
    } catch (e) {}
};

// ===========================================================================
// Resumable reference-sheet sessions (survive page refresh)
// ===========================================================================

SB._refSheetRecordKey = function (entityId) { return "bw_refsheet_" + entityId; };

SB._saveRefSheetRecord = function (rec) {
    try { SB.db.set(SB._refSheetRecordKey(rec.entityId), JSON.stringify(rec)); } catch (e) {}
};

SB._clearRefSheetRecord = function (entityId) {
    try { SB.db.remove(SB._refSheetRecordKey(entityId)); } catch (e) {}
};

/**
 * Resume any reference-sheet sessions left unfinished by a page refresh.
 * Called once at startup (from main.js) after SB.db is warm. For each
 * persisted record it re-resolves the still-pending views — by polling
 * history if ComfyUI already finished, or re-tracking the WebSocket if it's
 * still generating — then runs the composite and saves the sheet.
 */
SB._resumeRefSheets = async function () {
    if (!SB.db || !SB.db.keys) return;
    var cutoff = Date.now() - 30 * 60 * 1000;
    var keys = SB.db.keys().filter(function (k) { return k.indexOf("bw_refsheet_") === 0; });
    for (var i = 0; i < keys.length; i++) {
        var rec;
        try { rec = JSON.parse(SB.db.get(keys[i])); } catch (e) { SB.db.remove(keys[i]); continue; }
        if (!rec || !rec.entityId) { SB.db.remove(keys[i]); continue; }
        if (rec.createdAt && rec.createdAt < cutoff) { SB.db.remove(keys[i]); continue; }
        console.log("[refsheet] Resuming session for", rec.entityName, "— done:", (rec.done || []).length, "pending:", (rec.pending || []).length);
        if (!rec.pending || !rec.pending.length) {
            // All views finished before the refresh, but the composite never
            // got saved — just finish it.
            SB._finishResumedRefSheet(rec);
        } else {
            SB._resumeOneRefSheet(rec);
        }
    }
};

SB._resumeOneRefSheet = function (rec) {
    var apiBase = SB.getApiBaseUrl();
    var comfy = rec.comfyUrl || SB.getComfyUrl();
    rec.pending.slice().forEach(function (p) {
        SB._resolveRefSheetView(apiBase, comfy, p.promptId, function (url) {
            rec.pending = rec.pending.filter(function (x) { return x.promptId !== p.promptId; });
            if (url) rec.done.push({ label: p.label, url: url });
            SB._saveRefSheetRecord(rec);
            if (!rec.pending.length) SB._finishResumedRefSheet(rec);
        });
    });
};

/**
 * Resolve one pending view's output URL. If ComfyUI already has the result in
 * history, return it immediately; otherwise re-attach WebSocket tracking and
 * fetch the result once it completes.
 */
SB._resolveRefSheetView = function (apiBase, comfy, promptId, cb) {
    var headers = { "x-comfyui-url": comfy, "x-comfyui-client-id": SB.comfyClientId };
    var histUrl = apiBase + "/api/history/" + promptId + "?by_node=true";
    fetch(histUrl, { headers: headers })
        .then(function (r) { return r.json(); })
        .then(function (hist) {
            var url = SB._extractEditUrl(hist, "edit_camera");
            if (url) { cb(url); return; }
            // Not finished yet — re-track and wait for completion.
            SB.comfyWs.track(comfy, SB.comfyClientId, promptId, {
                onComplete: function () {
                    fetch(histUrl, { headers: headers })
                        .then(function (r) { return r.json(); })
                        .then(function (h2) { cb(SB._extractEditUrl(h2, "edit_camera")); })
                        .catch(function () { cb(null); })
                        .then(function () { SB.comfyWs.untrack(promptId); });
                },
                onExecutionError: function () { cb(null); SB.comfyWs.untrack(promptId); },
            });
        })
        .catch(function () { cb(null); });
};

/**
 * All views resolved — composite them into the sheet, save it on the entity,
 * and clear the resumable record.
 */
SB._finishResumedRefSheet = async function (rec) {
    try {
        var views = (rec.done || []).filter(function (v) { return v && v.url; });
        if (!views.length) { SB._clearRefSheetRecord(rec.entityId); return; }

        // Persist individual view URLs back onto the entity.
        var charList = SB.loadEntities("characters");
        var ch = charList.find(function (e) { return e.id === rec.entityId; });
        if (ch) {
            var media = SB._ensureEntityMedia(ch);
            views.forEach(function (v) {
                var vdef = SB._refSheetViews.find(function (d) { return d.label === v.label; });
                var vkey = vdef ? vdef.key : v.label.toLowerCase().replace(/[\s\/]+/g, "_");
                media.refViews[vkey] = {
                    url: v.url, label: v.label, key: vkey,
                    prompt: vdef ? vdef.prompt : null, kind: "refsheet",
                    createdAt: Date.now(),
                };
            });
            SB.saveEntities("characters", charList);
        }

        var sheetDataUrl = await SB._compositeRefSheet(views, rec.entityName);
        if (sheetDataUrl) {
            charList = SB.loadEntities("characters");
            ch = charList.find(function (e) { return e.id === rec.entityId; });
            if (ch) {
                var m2 = SB._ensureEntityMedia(ch);
                m2.refSheetUrl = sheetDataUrl;
                SB.saveEntities("characters", charList);
            }
            console.log("[refsheet] Resumed session complete for", rec.entityName);
            if (SB.toast) SB.toast("Reference sheet for " + (rec.entityName || "character") + " finished");
            // If the A-Pose panel for this character is on screen, surface the
            // saved ref-sheet strip inline (same as the live flow does).
            try {
                var apPanel = document.getElementById("charRefPanel");
                if (apPanel && ch && SB._refSheetStripHtml) {
                    var oldStrip = apPanel.querySelector("#aposeRefSheet");
                    if (oldStrip) oldStrip.remove();
                    var stripHtml = SB._refSheetStripHtml(ch);
                    if (stripHtml) {
                        apPanel.insertAdjacentHTML("beforeend", stripHtml);
                        var newStrip = apPanel.querySelector("#aposeRefSheet");
                        if (newStrip) newStrip.addEventListener("click", function () { SB._showRefSheetModal(ch); });
                    }
                }
            } catch (e) {}
        }
    } catch (e) {
        console.warn("[refsheet] resume finish error:", e);
    }
    SB._clearRefSheetRecord(rec.entityId);
};

// ===========================================================================
// Saved reference sheet — inline viewer
// ===========================================================================

/**
 * Build the inline "saved reference sheet" strip shown in the A-Pose panel.
 * Returns a thumbnail of the saved composite (clickable to expand) when the
 * entity has one, otherwise an empty string.
 */
SB._refSheetStripHtml = function (entity) {
    var sheet = SB._activeSheet(entity, "refsheet");
    var url = sheet && sheet.refSheetUrl;
    if (!url) return '';
    var esc = SB.escapeHtml;
    return '<div class="apose-refsheet" id="aposeRefSheet" data-entity-id="' + esc(entity.id) + '" title="Click to expand reference sheet">' +
        '<img class="apose-refsheet-thumb" src="' + esc(SB.resolveImageUrl(url)) + '" alt="Saved reference sheet" />' +
        '<span class="apose-refsheet-label">' + SB.icon("grid", 11) + ' Ref sheet</span>' +
    '</div>';
};

/**
 * Inline strip for the saved multi-view (character-views) sheet — mirrors the
 * reference-sheet strip and opens the same modal (kind="charviews").
 */
SB._charViewsStripHtml = function (entity) {
    var sheet = SB._activeSheet(entity, "charviews");
    var url = sheet && sheet.sheetUrl;
    if (!url) return '';
    var esc = SB.escapeHtml;
    return '<div class="apose-refsheet" id="aposeCharViews" data-entity-id="' + esc(entity.id) + '" title="Click to expand character views">' +
        '<img class="apose-refsheet-thumb" src="' + esc(SB.resolveImageUrl(url)) + '" alt="Saved character views" />' +
        '<span class="apose-refsheet-label">' + SB.icon("user", 11) + ' Views</span>' +
    '</div>';
};

/**
 * Open a modal showing the saved composite sheet plus each individual view,
 * with a download link and a per-view "Redo" control. Handles both the
 * reference-sheet and the multi-view (character-views) workflows via `kind`
 * ("refsheet" | "charviews").
 */
SB._showRefSheetModal = function (entity, kind) {
    kind = kind || "refsheet";
    var spec = SB._sheetSpec(kind);
    var media = entity && entity.media;
    var compositeUrl = media && media[spec.compositeField];
    var sheetTitle = kind === "charviews" ? "Character Views" : "Reference Sheet";
    if (!compositeUrl) { alert("No " + sheetTitle.toLowerCase() + " saved for this character yet."); return; }
    var esc = SB.escapeHtml;

    var existing = document.getElementById("refSheetViewOverlay");
    if (existing) existing.remove();

    var views = media.refViews || {};
    // Render thumbs in the canonical def order, then any leftover legacy
    // entries. Only show views belonging to this sheet kind (legacy entries
    // with no `kind` are treated as reference-sheet views).
    var seen = {};
    var ordered = [];
    spec.defs.forEach(function (d) {
        var v = views[d.key];
        if (v && v.url && (v.kind === kind || (!v.kind && kind === "refsheet"))) {
            ordered.push({ key: d.key, v: v, def: d });
            seen[d.key] = true;
        }
    });
    Object.keys(views).forEach(function (k) {
        if (seen[k]) return;
        var v = views[k];
        if (!v || !v.url) return;
        if (v.kind === kind || (!v.kind && kind === "refsheet")) {
            var def = spec.defs.find(function (d) { return d.key === (v.key || k); });
            ordered.push({ key: v.key || k, v: v, def: def || null });
        }
    });

    var viewThumbs = ordered.map(function (item) {
        var v = item.v;
        var u = esc(SB.resolveImageUrl(v.url));
        var lbl = esc(v.label || item.key);
        var canRedo = item.def && spec.redoable(item.def.key);
        var redoBtn = canRedo
            ? '<span class="refsheet-view-redo" data-redo-key="' + esc(item.def.key) + '" title="Regenerate this view">' + SB.icon("refresh-cw", 12) + ' Redo</span>'
            : '';
        return '<div class="refsheet-view-thumb" data-full="' + u + '" data-label="' + lbl + '" title="Click image to view full size">' +
            '<img src="' + u + '" alt="' + lbl + '" />' +
            '<span>' + lbl + '</span>' +
            redoBtn +
        '</div>';
    }).join('');

    var safeName = (entity.name || "character").replace(/[^\w-]+/g, "_");
    var dlSuffix = kind === "charviews" ? "_views.png" : "_refsheet.png";

    var overlay = document.createElement("div");
    overlay.id = "refSheetViewOverlay";
    overlay.className = "import-review-overlay";
    overlay.innerHTML = '<div class="import-review-modal" style="max-width:900px;">' +
        '<div class="import-review-header">' +
            '<h3>' + esc(entity.name || "Character") + ' — ' + sheetTitle + '</h3>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div style="padding:0.8rem 1rem;overflow:auto;max-height:70vh;">' +
            '<img src="' + esc(SB.resolveImageUrl(compositeUrl)) + '" alt="' + esc(sheetTitle) + '" style="max-width:100%;display:block;margin:0 auto;border-radius:6px;" />' +
            (viewThumbs
                ? '<div class="refsheet-views-title">Individual views <span style="opacity:0.6;">— click an image to enlarge, or Redo to regenerate</span></div>' +
                  '<div class="refsheet-views" style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem;justify-content:center;">' + viewThumbs + '</div>'
                : '') +
        '</div>' +
        '<div class="import-review-footer">' +
            '<a class="btn btn-ghost" href="' + esc(SB.resolveImageUrl(compositeUrl)) + '" download="' + safeName + dlSuffix + '">' + SB.icon("download", 13) + ' Download</a>' +
            '<button class="btn btn-primary" data-action="close">Close</button>' +
        '</div>' +
    '</div>';

    document.body.appendChild(overlay);
    overlay.querySelector('.import-review-close').addEventListener('click', function () { overlay.remove(); });
    overlay.querySelector('[data-action="close"]').addEventListener('click', function () { overlay.remove(); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });

    // Redo button → regenerate just this view and recomposite (re-opens modal).
    overlay.querySelectorAll('.refsheet-view-redo').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            SB._redoSheetView(entity.id, kind, btn.dataset.redoKey, btn);
        });
    });

    // Click an individual view image → open it full size in a lightbox.
    overlay.querySelectorAll('.refsheet-view-thumb').forEach(function (t) {
        t.addEventListener('click', function (e) {
            if (e.target.closest('.refsheet-view-redo')) return; // redo handled above
            SB._showRefViewLightbox(t.dataset.full, t.dataset.label, safeName);
        });
    });
};

/**
 * Lightweight full-size viewer for a single reference-sheet view image.
 * Layers above the ref-sheet modal; click the backdrop to close.
 */
SB._showRefViewLightbox = function (url, label, baseName) {
    if (!url) return;
    var esc = SB.escapeHtml;
    var existing = document.getElementById("refViewLightbox");
    if (existing) existing.remove();

    var dlName = (baseName || "character") + "_" +
        String(label || "view").toLowerCase().replace(/[^\w-]+/g, "_") + ".png";

    var lb = document.createElement("div");
    lb.id = "refViewLightbox";
    lb.className = "refview-lightbox";
    lb.innerHTML = '<div class="refview-lightbox-inner">' +
            '<img src="' + esc(url) + '" alt="' + esc(label || "") + '" />' +
            '<div class="refview-lightbox-bar">' +
                '<span>' + esc(label || "") + '</span>' +
                '<a class="btn btn-ghost btn-small" href="' + esc(url) + '" download="' + esc(dlName) + '" target="_blank" rel="noopener">' + SB.icon("download", 12) + ' Download</a>' +
            '</div>' +
        '</div>';

    document.body.appendChild(lb);
    lb.addEventListener('click', function (e) {
        if (e.target.closest('a')) return; // let the download link work
        lb.remove();
    });
};

// ===========================================================================
// A-Pose picker — choose the active A-Pose when a character has several
// ===========================================================================

/**
 * Persist the active A-Pose index for an entity. Returns the new active URL.
 */
SB._setActiveApose = function (entityId, idx) {
    var list = SB.loadEntities("characters");
    var ent = list.find(function (e) { return e.id === entityId; });
    if (!ent) return null;
    var media = SB._ensureEntityMedia(ent);
    if (idx < 0 || idx >= media.aposes.length) return null;
    media.activeAPoseIdx = idx;
    SB.saveEntities("characters", list);
    return media.aposes[idx].url || null;
};

// (end of entity-tools.js)
