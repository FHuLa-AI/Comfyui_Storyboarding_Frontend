/**
 * character-views.js — Generate a 3-view set from a selected reference image.
 *
 * From one user-selected reference image this produces:
 *   1. Face close-up, front view
 *   2. Face close-up, right side view
 *   3. Full body, three-quarter view
 * …via the same Qwen camera-edit endpoint (/api/edit/camera) used by the
 * reference-sheet flow. The three results plus the original reference are then
 * composited into a fixed 1024x1536 four-quadrant sheet. The two rows use
 * DIFFERENT vertical dividers: the top (face) row splits near the middle, while
 * the bottom (figure) row's divider sits further right so the reference cell is
 * wider than the full-body cell.
 *
 *      ┌──────────┬──────────┐
 *      │  Face    │  Face    │   top row: two 512x614 cells, each 5:6
 *      │  Front   │  Side    │
 *      ├──────────┴──┬───────┤
 *      │  Reference  │ Full  │   bottom row: reference 640x922 (100:144),
 *      │  100:144    │ Body  │   full body 384x922 (5:12)
 *      └─────────────┴───────┘
 *
 * Unlike the reference sheet, this is built from an arbitrary selected image
 * (not the A-Pose), so it offers a source picker like the A-Pose flow.
 */
window.SB = window.SB || {};

/**
 * The three views that get generated. The selected reference fills the 4th
 * quadrant directly and is never regenerated. Prompts follow the camera-edit
 * grammar used elsewhere: "<sks> <angle> <height> <shot-type>".
 */
// width/height request each view at its target crop aspect (≈1 MP, multiples
// of 16) so the camera-edit output is framed correctly and the composite needs
// little to no cropping: faces 880x1056 = 5:6, full body 640x1536 = 5:12.
SB._charViewDefs = [
    { key: "face_front", label: "Face Front", prompt: "<sks> front view eye-level shot face close-up shot",     width: 880, height: 1056 },
    { key: "face_side",  label: "Face Side",  prompt: "<sks> right side view eye-level shot face close-up shot", width: 880, height: 1056 },
    { key: "full_body",  label: "Full Body",  prompt: "<sks> three-quarter view eye-level shot full body shot",  width: 640, height: 1536 },
];

// Composite geometry (pixels). 1024x1536. The top (close-up) row is shorter
// than the bottom (figure) row, and each row has its own vertical divider:
// the top splits near the middle, the bottom further right (reference wider
// than full body). Tweak these to re-tune the layout.
SB._CV_W = 1024;
SB._CV_H = 1536;
SB._CV_TOP_H = 614;            // ~40% — face close-up row height
SB._CV_BOT_H = SB._CV_H - SB._CV_TOP_H; // 922 — reference + full body row height
// Splits chosen so each cell's aspect matches the required crop. Generated
// images (16:9 from ComfyUI) are cover-cropped to fill these cells.
SB._CV_TOP_SPLIT = 512;       // top split → face front 512x614 (5:6) | face side 512x614 (5:6)
SB._CV_BOT_SPLIT = 640;       // bottom split → reference 640x922 (100:144) | full body 384x922 (5:12)

/**
 * Entry point — gather candidate source images for the character, then either
 * run directly (single candidate) or show a picker (multiple).
 */
SB._generateCharacterViews = function (entity, buttonEl) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Please configure backend API and ComfyUI URL first."); return; }
    if (!entity || !entity.id) return;

    // Candidate sources: generated images, edits, and A-Poses for this entity.
    var imgs  = SB.assets.query({ entityId: entity.id, type: "image" });
    var edits = SB.assets.query({ entityId: entity.id, type: "edit" });
    var aposes = SB.assets.query({ entityId: entity.id, type: "apose" });
    // Merge all candidate types into one list ordered newest-first by
    // createdAt. Concatenating by type would let a large set of plain images
    // crowd out every edit/A-Pose once the picker cap is hit, so interleave
    // them instead so all source kinds stay reachable.
    var allSources = imgs.concat(edits).concat(aposes).sort(function (a, b) {
        return (b.createdAt || 0) - (a.createdAt || 0);
    });
    if (!allSources.length) {
        alert("Generate at least one image for this character first (use Quick Image), then pick it as the reference.");
        return;
    }

    if (allSources.length === 1) {
        SB._runCharacterViewsGeneration(entity, allSources[0].url, buttonEl);
    } else {
        SB._showCharViewsSourcePicker(entity, allSources, buttonEl);
    }
};

/**
 * Overlay to choose which gallery image is the reference for the 3 views.
 * Mirrors the A-Pose source picker.
 */
SB._showCharViewsSourcePicker = function (entity, assetList, buttonEl, onConfirm) {
    var existing = document.getElementById("charViewsPickerOverlay");
    if (existing) existing.remove();

    var esc = SB.escapeHtml;
    var overlay = document.createElement("div");
    overlay.id = "charViewsPickerOverlay";
    overlay.className = "import-review-overlay";

    // Show every candidate — the grid below scrolls (max-height + overflow),
    // so there's no layout reason to cap the list and hide valid references.
    var sources = assetList.map(function (a) {
        var label = a.type === "edit" ? "edit" : a.type === "apose" ? "pose" : "img";
        if (a.params && a.params._step) label = "S" + a.params._step;
        return { url: a.url, label: label };
    });

    var thumbsHtml = sources.map(function (src, idx) {
        return '<div class="apose-source-thumb' + (idx === 0 ? ' apose-source-thumb--selected' : '') + '" data-source-url="' + esc(src.url) + '">' +
            '<img src="' + esc(SB.resolveThumbUrl(src.url)) + '" alt="source" />' +
            '<span class="apose-source-step">' + esc(src.label) + '</span>' +
        '</div>';
    }).join('');

    // When called with an onConfirm callback the picker is just selecting the
    // reference image (the new per-cell sheet flow); otherwise it kicks off the
    // legacy one-shot "generate all views" run.
    var pickMode = typeof onConfirm === "function";
    var subText = pickMode
        ? "This image becomes the sheet’s reference. You then generate each view from it."
        : "Generates a face front, face side, and full-body 3/4 view from this image.";
    var confirmLabel = pickMode
        ? (SB.icon("image", 13) + " Select reference")
        : (SB.icon("user", 13) + " Generate Views");

    overlay.innerHTML = '<div class="import-review-modal" style="max-width:560px;">' +
        '<div class="import-review-header">' +
            '<h3>Select reference image</h3>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div style="padding:0.6rem 0.8rem;">' +
            '<div style="font-size:0.8rem;opacity:0.7;margin-bottom:0.5rem;">' + subText + '</div>' +
            '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:0.4rem;max-height:340px;overflow-y:auto;">' +
                thumbsHtml +
            '</div>' +
        '</div>' +
        '<div class="import-review-footer">' +
            '<button class="btn btn-ghost" data-action="cancel">Cancel</button>' +
            '<button class="btn btn-primary" data-action="confirm">' + confirmLabel + '</button>' +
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
        if (typeof onConfirm === "function") onConfirm(selectedUrl);
        else SB._runCharacterViewsGeneration(entity, selectedUrl, buttonEl);
    });
};

/**
 * Sequentially generate the three views off the selected reference, then build
 * and save the 1024x1536 composite sheet.
 */
SB._runCharacterViewsGeneration = async function (entity, sourceUrl, buttonEl) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    var defs = SB._charViewDefs;
    var total = defs.length;

    var origLabel = buttonEl ? buttonEl.innerHTML : "";
    if (buttonEl) { buttonEl.disabled = true; }
    var statusEl   = document.getElementById("aposeStatus");
    var previewEl  = document.getElementById("aposePreview");
    var progressEl = document.getElementById("aposeProgress");
    var fillEl     = document.getElementById("aposeFill");
    var pctEl      = document.getElementById("aposePct");
    if (statusEl)   statusEl.textContent = "Generating character views...";
    if (progressEl) progressEl.style.display = "";

    var headers = SB.comfyHeaders();
    var results = {}; // key -> url

    try {
        for (var i = 0; i < defs.length; i++) {
            var def = defs[i];
            if (buttonEl) buttonEl.textContent = (i + 1) + "/" + total + " " + def.label;

            var body = {
                image_url: sourceUrl,
                camera_prompt: def.prompt,
                reference_images: [],
                lora_strength: 1.0,
                seed: SB._randomSeed(),
                width: def.width,    // target output aspect (backend sizes the
                height: def.height,  // generation canvas to these dims)
            };

            var res = await fetch(apiBase + "/api/edit/camera", {
                method: "POST", headers: headers, body: JSON.stringify(body),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || ("Failed for " + def.label));

            SB._startGenTracking("Views — " + def.label, { source: "entity", type: "characters", entityId: entity.id });
            var url = await new Promise(function (resolve) {
                var capturedDef = def, capturedIdx = i;
                SB.jobs.start({
                    type: "edit_camera", shotIdx: -1, comfyUrl: comfy,
                    clientId: data.client_id, promptId: data.prompt_id,
                    meta: { view: capturedDef.label },
                    onProgress: function (job, info) {
                        if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                        SB._updateMiniPreviewProgress(info.percent || 0);
                        try {
                            if (buttonEl) buttonEl.textContent = (capturedIdx + 1) + "/" + total + " " + info.percent + "%";
                            if (fillEl && fillEl.isConnected) fillEl.style.width = info.percent + "%";
                            if (pctEl && pctEl.isConnected) pctEl.textContent = capturedDef.label + " " + info.percent + "%";
                        } catch (e) {}
                    },
                    onPreview: function (job, pvData) {
                        if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                        SB._updateMiniPreviewImage(pvData.url);
                        try {
                            if (previewEl && previewEl.isConnected && pvData && pvData.url) {
                                previewEl.innerHTML = '<img src="' + pvData.url + '" alt="' + capturedDef.label + ' preview" />';
                            }
                        } catch (e) {}
                    },
                    onComplete: function (job, result) { SB._endGenTracking(); resolve(result.editUrl || null); },
                    onError: function () { SB._endGenTracking(); resolve(null); },
                });
            });
            if (!url) throw new Error("No output for " + def.label);
            results[def.key] = url;

            // Persist each generated view on the entity + asset registry.
            var charList = SB.loadEntities("characters");
            var ch = charList.find(function (e) { return e.id === entity.id; });
            if (ch) {
                var media = SB._ensureEntityMedia(ch);
                // Record key/prompt/kind so this single view can be redone later
                // and the composite rebuilt (see SB._redoSheetView).
                media.refViews[def.key] = {
                    url: url, label: def.label, key: def.key,
                    prompt: def.prompt, kind: "charviews", createdAt: Date.now(),
                };
                SB.saveEntities("characters", charList);
            }
            // Attach the view to the source reference image as a derivative,
            // like an edit/step, so it nests under that image's gallery book
            // (type "edit" + parentUrl is what queryAsBooks groups by parent).
            // Inherit the parent's entity refs when available; fall back to the
            // character wrap so the view still resolves to this entity.
            var parentAsset = SB.assets.getByUrl(sourceUrl);
            SB.assets.add({
                url: url,
                type: "edit",
                parentUrl: sourceUrl,
                sourceEntity: (parentAsset && parentAsset.sourceEntity) ||
                    { style: null, character: { id: entity.id, name: entity.name, tag: entity.tag }, action: null, location: null },
                prompt: def.prompt,
                meta: { editType: def.key },
                params: body,
            });

            // Surface it right away — the source image gains a "book" badge and
            // the view appears among its derivatives.
            try { if (SB.renderEntityGallery) SB.renderEntityGallery("characters", entity.id); } catch (e) {}
        }

        if (buttonEl) buttonEl.textContent = "Compositing...";
        var sheetUrl = await SB._compositeCharacterViews(sourceUrl, results, entity.name);

        if (sheetUrl) {
            var charList2 = SB.loadEntities("characters");
            var ch2 = charList2.find(function (e) { return e.id === entity.id; });
            if (ch2) {
                var media2 = SB._ensureEntityMedia(ch2);
                media2.charViewsSheetUrl = sheetUrl;
                // Persist the reference source so a single view can be redone
                // and the 4-quadrant sheet recomposited (the reference fills the
                // bottom-left quadrant and is never regenerated).
                media2.charViewsSourceUrl = sourceUrl;
                SB.saveEntities("characters", charList2);
            }
            if (previewEl && previewEl.isConnected) {
                previewEl.innerHTML = '<img src="' + sheetUrl + '" alt="Character views" />';
            }
            if (statusEl && statusEl.isConnected) statusEl.textContent = "Character views complete!";
            if (SB.toast) SB.toast("Character views for " + (entity.name || "character") + " finished");
        }
    } catch (err) {
        console.error("Character views error:", err);
        if (statusEl) statusEl.textContent = "Error: " + err.message;
    } finally {
        if (progressEl && progressEl.isConnected) progressEl.style.display = "none";
        if (buttonEl) { buttonEl.disabled = false; buttonEl.innerHTML = origLabel || (SB.icon("user", 14) + " Views"); }
    }
};

/**
 * Build the 1024x1536 four-quadrant composite. Each image is drawn with
 * "cover" fit (fill the cell, crop overflow, centred) so cells are gap-free.
 * Quadrants:
 *   TL = face front, TR = face side, BL = reference, BR = full body.
 * `results` is { face_front, face_side, full_body } of image URLs.
 * Returns a PNG data URL, or null on failure.
 */
SB._compositeCharacterViews = async function (sourceUrl, results, characterName) {
    function load(url) {
        return new Promise(function (resolve) {
            if (!url) { resolve(null); return; }
            var im = new Image();
            im.crossOrigin = "anonymous";
            im.onload = function () { resolve(im); };
            im.onerror = function () { resolve(null); };
            im.src = SB.resolveImageUrl(url);
        });
    }

    var faceFront = await load(results.face_front);
    var faceSide  = await load(results.face_side);
    var reference = await load(sourceUrl);
    var fullBody  = await load(results.full_body);

    var W = SB._CV_W, H = SB._CV_H, topH = SB._CV_TOP_H, botH = SB._CV_BOT_H;
    var topSplit = SB._CV_TOP_SPLIT, botSplit = SB._CV_BOT_SPLIT;

    var canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#1a1a2e";
    ctx.fillRect(0, 0, W, H);

    // Draw an image into a cell using cover fit (no distortion, no gaps).
    function drawCover(img, cx, cy, cw, chh) {
        if (!img) {
            ctx.fillStyle = "#2a2a3e";
            ctx.fillRect(cx, cy, cw, chh);
            return;
        }
        var iw = img.naturalWidth, ih = img.naturalHeight;
        var scale = Math.max(cw / iw, chh / ih);
        var dw = iw * scale, dh = ih * scale;
        var dx = cx + (cw - dw) / 2;
        var dy = cy + (chh - dh) / 2;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx, cy, cw, chh);
        ctx.clip();
        ctx.drawImage(img, dx, dy, dw, dh);
        ctx.restore();
    }

    // TL face front, TR face side, BL reference, BR full body — note the two
    // rows use different vertical dividers (topSplit vs botSplit).
    drawCover(faceFront, 0,        0,    topSplit,     topH);  // red    — TL
    drawCover(faceSide,  topSplit, 0,    W - topSplit, topH);  // green  — TR
    drawCover(reference, 0,        topH, botSplit,     botH);  // blue   — BL
    drawCover(fullBody,  botSplit, topH, W - botSplit, botH);  // yellow — BR

    return canvas.toDataURL("image/png");
};
