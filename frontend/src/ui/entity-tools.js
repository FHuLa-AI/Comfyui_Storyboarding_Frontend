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
    var allSources = charAssets.concat(charEdits);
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

    // Build flat list from assets (already flat — images and edits)
    var sources = assetList.slice(0, 20).map(function (a) {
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
            meta: { charTag: (entity.tag || "").trim(), editPrompt: aPosePrompt },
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
                        sourceEntity: aposeMeta,
                        params: body,
                        expression: "default",
                    });
                    // Enable ref sheet button
                    var refBtn = document.getElementById("refSheetGenBtn");
                    if (refBtn) { refBtn.disabled = false; refBtn.title = ""; }
                    // Refresh the A-Pose picker so a newly added pose is selectable
                    // right away (appears once the character has 2+ A-Poses).
                    try {
                        var apPanel = document.getElementById("aposePanel");
                        if (apPanel && charEntity && SB._aposeSelectorHtml) {
                            var oldPk = apPanel.querySelector("#aposePicker");
                            if (oldPk) oldPk.remove();
                            var pkHtml = SB._aposeSelectorHtml(charEntity);
                            if (pkHtml) {
                                var refStrip = apPanel.querySelector("#aposeRefSheet");
                                if (refStrip) refStrip.insertAdjacentHTML("beforebegin", pkHtml);
                                else apPanel.insertAdjacentHTML("beforeend", pkHtml);
                                SB._wireAposePicker(apPanel);
                            }
                            var slidesA = SB._aposeSlides || [];
                            var sA = slidesA[SB._aposeSlideIdx];
                            if (sA && sA.entity && sA.entity.id === charEntity.id) sA.url = editUrl;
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

            SB._startGenTracking("Ref sheet — " + view.label, { source: "entity" });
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
        }

        if (!viewUrls.length) throw new Error("No views generated");

        // Save individual view URLs to entity.media.refViews
        var charList = SB.loadEntities("characters");
        var ch = charList.find(function (e) { return e.id === entity.id; });
        if (ch) {
            var media = SB._ensureEntityMedia(ch);
            viewUrls.forEach(function (v) {
                media.refViews[v.label.toLowerCase().replace(/[\s\/]+/g, "_")] = {
                    url: v.url,
                    label: v.label,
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
                var apPanel = document.getElementById("aposePanel");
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
        if (progressEl && progressEl.isConnected) progressEl.style.display = "none";
        buttonEl.disabled = false;
        buttonEl.innerHTML = SB.icon("grid", 14) + " Ref";
    } catch (err) {
        console.error("Reference sheet error:", err);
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
// Saved reference sheet — inline viewer
// ===========================================================================

/**
 * Build the inline "saved reference sheet" strip shown in the A-Pose panel.
 * Returns a thumbnail of the saved composite (clickable to expand) when the
 * entity has one, otherwise an empty string.
 */
SB._refSheetStripHtml = function (entity) {
    var media = entity && entity.media;
    var url = media && media.refSheetUrl;
    if (!url) return '';
    var esc = SB.escapeHtml;
    return '<div class="apose-refsheet" id="aposeRefSheet" data-entity-id="' + esc(entity.id) + '" title="Click to expand reference sheet">' +
        '<img class="apose-refsheet-thumb" src="' + esc(SB.resolveImageUrl(url)) + '" alt="Saved reference sheet" />' +
        '<span class="apose-refsheet-label">' + SB.icon("grid", 11) + ' Ref sheet</span>' +
    '</div>';
};

/**
 * Open a modal showing the saved composite reference sheet plus each
 * individual generated view, with a download link for the composite.
 */
SB._showRefSheetModal = function (entity) {
    var media = entity && entity.media;
    if (!media || !media.refSheetUrl) { alert("No reference sheet saved for this character yet."); return; }
    var esc = SB.escapeHtml;

    var existing = document.getElementById("refSheetViewOverlay");
    if (existing) existing.remove();

    var views = media.refViews || {};
    var viewThumbs = Object.keys(views).map(function (k) {
        var v = views[k];
        if (!v || !v.url) return '';
        var u = esc(SB.resolveImageUrl(v.url));
        var lbl = esc(v.label || k);
        return '<button type="button" class="refsheet-view-thumb" data-full="' + u + '" data-label="' + lbl + '" title="Click to view full size">' +
            '<img src="' + u + '" alt="' + lbl + '" />' +
            '<span>' + lbl + '</span>' +
        '</button>';
    }).join('');

    var safeName = (entity.name || "character").replace(/[^\w-]+/g, "_");

    var overlay = document.createElement("div");
    overlay.id = "refSheetViewOverlay";
    overlay.className = "import-review-overlay";
    overlay.innerHTML = '<div class="import-review-modal" style="max-width:900px;">' +
        '<div class="import-review-header">' +
            '<h3>' + esc(entity.name || "Character") + ' — Reference Sheet</h3>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div style="padding:0.8rem 1rem;overflow:auto;max-height:70vh;">' +
            '<img src="' + esc(SB.resolveImageUrl(media.refSheetUrl)) + '" alt="Reference sheet" style="max-width:100%;display:block;margin:0 auto;border-radius:6px;" />' +
            (viewThumbs
                ? '<div class="refsheet-views-title">Individual views <span style="opacity:0.6;">— click to view full size</span></div>' +
                  '<div class="refsheet-views" style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem;justify-content:center;">' + viewThumbs + '</div>'
                : '') +
        '</div>' +
        '<div class="import-review-footer">' +
            '<a class="btn btn-ghost" href="' + esc(SB.resolveImageUrl(media.refSheetUrl)) + '" download="' + safeName + '_refsheet.png">' + SB.icon("download", 13) + ' Download</a>' +
            '<button class="btn btn-primary" data-action="close">Close</button>' +
        '</div>' +
    '</div>';

    document.body.appendChild(overlay);
    overlay.querySelector('.import-review-close').addEventListener('click', function () { overlay.remove(); });
    overlay.querySelector('[data-action="close"]').addEventListener('click', function () { overlay.remove(); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });

    // Click an individual view thumbnail → open it full size in a lightbox.
    overlay.querySelectorAll('.refsheet-view-thumb').forEach(function (t) {
        t.addEventListener('click', function () {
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
 * Build a thumbnail strip for selecting the active A-Pose. Returns an empty
 * string unless the entity has 2+ A-Poses (no point picking from one).
 */
SB._aposeSelectorHtml = function (entity) {
    var media = entity && entity.media;
    if (!media || !media.aposes || media.aposes.length < 2) return '';
    var activeIdx = media.activeAPoseIdx || 0;
    if (activeIdx >= media.aposes.length) activeIdx = 0;
    var esc = SB.escapeHtml;
    var thumbs = media.aposes.map(function (ap, i) {
        var sel = i === activeIdx ? ' apose-pick--active' : '';
        return '<button type="button" class="apose-pick' + sel + '" data-apose-idx="' + i + '" title="A-Pose ' + (i + 1) + '">' +
            '<img src="' + esc(SB.resolveImageUrl(ap.url)) + '" alt="A-Pose ' + (i + 1) + '" />' +
        '</button>';
    }).join('');
    return '<div class="apose-picker" id="aposePicker" data-entity-id="' + esc(entity.id) + '">' + thumbs + '</div>';
};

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

/**
 * Wire click handlers on the A-Pose picker within a panel element. Selecting a
 * thumbnail updates the active A-Pose, the preview image, the highlight, and
 * the in-memory slide model so prev/next stays consistent.
 */
SB._wireAposePicker = function (panelEl) {
    if (!panelEl) return;
    var picker = panelEl.querySelector("#aposePicker");
    if (!picker) return;
    var entId = picker.dataset.entityId;
    picker.querySelectorAll(".apose-pick").forEach(function (btn) {
        btn.addEventListener("click", function () {
            var idx = parseInt(btn.dataset.aposeIdx, 10) || 0;
            var newUrl = SB._setActiveApose(entId, idx);
            if (!newUrl) return;
            picker.querySelectorAll(".apose-pick").forEach(function (b) { b.classList.remove("apose-pick--active"); });
            btn.classList.add("apose-pick--active");
            var previewEl = panelEl.querySelector("#aposePreview");
            if (previewEl) {
                previewEl.innerHTML = '<img src="' + SB.escapeHtml(SB.resolveImageUrl(newUrl)) + '" alt="A-Pose" />';
            }
            var slides = SB._aposeSlides || [];
            var s = slides[SB._aposeSlideIdx];
            if (s && s.entity && s.entity.id === entId) s.url = newUrl;
        });
    });
};
// (end of entity-tools.js)
