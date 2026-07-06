/**
 * shot-edit.js — Image editing modes: inpaint, instruct, color-paint, outpaint, SAM, bg-remove, camera.
 */
window.SB = window.SB || {};

/**
 * Auto-save an edit result to the shot + gallery when the edit overlay
 * has been disconnected (user navigated away mid-generation).
 * Stores it on the shot so the user doesn't lose work.
 */
SB._autoSaveEditResult = function (editUrl, shotIdx, editType, editPrompt) {
    if (!editUrl) return;
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) return;

    // Save to asset registry
    var stepImg = SB._currentStepImage(shot);
    if (stepImg) {
        SB.assets.addEdit(stepImg, editUrl, editType || "instruct", editPrompt || "");
    }

    // Stash the pending result in the current step's edits array
    var step = shot._viewStep || 1;
    var stepEntry = SB._mediaStep(shot, step);
    stepEntry.edits.push({
        url: editUrl,
        type: editType || "instruct",
        prompt: editPrompt || "",
        ts: Date.now(),
    });
    SB.saveStoryboardShots(SB.state.storyboardShots);
    console.log("[auto-save] Edit result saved for shot", shotIdx, "step", step, ":", editType);
};

// ---- Reference image picker for edit modes ----

SB._refPickerHtml = function (shotIdx) {
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) return "";
    var esc = SB.escapeHtml;

    // Collect candidate reference images from the shot's entities
    var candidates = [];
    var entityTypes = [
        { key: "characterId", type: "characters", label: "Character" },
        { key: "styleId",     type: "styles",     label: "Style" },
        { key: "locationId",  type: "locations",  label: "Location" },
    ];
    entityTypes.forEach(function (et) {
        var entityId = shot[et.key];
        if (!entityId) return;
        var entities = SB.loadEntities(et.type);
        var entity = entities.find(function (e) { return e.id === entityId; });
        if (!entity) return;
        // Get latest asset image for this entity
        var latestAsset = SB.assets.query({ entityId: entityId, type: "image" })[0];
        var latestUrl = latestAsset ? latestAsset.url : null;
        if (latestUrl) {
            candidates.push({
                url: latestUrl,
                label: et.label + ": " + entity.name,
                entityType: et.type,
                entityId: entityId,
            });
        }
        // Also check for A-Pose reference
        if (entity.aPoseUrl) {
            candidates.push({
                url: entity.aPoseUrl,
                label: et.label + " (A-Pose): " + entity.name,
                entityType: et.type,
                entityId: entityId,
            });
        }
    });

    if (!candidates.length) return "";

    var html = '<div class="edit-ref-picker">' +
        '<label>Reference images <span class="edit-hint">(up to 2, for character/style consistency)</span></label>' +
        '<div class="edit-ref-candidates" id="editRefCandidates">';
    candidates.forEach(function (c, i) {
        html += '<label class="edit-ref-item">' +
            '<input type="checkbox" data-ref-url="' + esc(c.url) + '" class="edit-ref-check" />' +
            '<img src="' + esc(SB.resolveImageUrl(c.url)) + '" class="edit-ref-thumb" title="' + esc(c.label) + '" />' +
            '<span class="edit-ref-label">' + esc(c.label) + '</span>' +
        '</label>';
    });
    html += '</div></div>';
    return html;
};

SB._collectRefImages = function (panel) {
    var refs = [];
    var checks = panel.querySelectorAll(".edit-ref-check:checked");
    checks.forEach(function (cb) {
        if (refs.length < 2) refs.push(cb.dataset.refUrl);
    });
    return refs;
};

SB._wireRefPicker = function (panel) {
    // Limit selection to 2
    var container = panel.querySelector("#editRefCandidates");
    if (!container) return;
    container.addEventListener("change", function () {
        var checked = container.querySelectorAll(".edit-ref-check:checked");
        if (checked.length > 2) {
            // Uncheck the last one that was checked
            var all = container.querySelectorAll(".edit-ref-check");
            for (var i = all.length - 1; i >= 0; i--) {
                if (all[i].checked && checked.length > 2) {
                    all[i].checked = false;
                    checked = container.querySelectorAll(".edit-ref-check:checked");
                }
            }
        }
    });
};

// ---- Edit panel rendering (inpaint / instruct modes) ----

SB._renderEditPanel = function (shotIdx, mode, overlay) {
    var esc = SB.escapeHtml;
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._currentStepImage(shot)) return;
    var panel = overlay.querySelector("#shotEditPanel");
    if (!panel) return;
    var s = SB.loadSettings();

    // Deactivate any previous mask/paint canvas overlay
    if (panel._deactivateMask) { panel._deactivateMask(); panel._deactivateMask = null; }

    // Remove outpaint preview overlay from image area when leaving outpaint mode
    var imageArea = overlay.querySelector("#shotImageArea");
    if (imageArea) {
        var oldOverlay = imageArea.querySelector(".outpaint-preview-overlay");
        if (oldOverlay) oldOverlay.remove();
    }

    // Helper: standard Qwen edit params row
    function paramsRowHtml() {
        return '<div class="edit-params-row">' +
            '<label>Steps <input type="number" id="editSteps" value="' + (s.editSteps || 4) + '" min="1" class="edit-param-input" /></label>' +
            '<label>CFG <input type="number" id="editCfgVal" value="' + (s.editCfg || 1) + '" step="0.1" min="0" class="edit-param-input" /></label>' +
            '<label>Denoise <input type="number" id="editDenoiseVal" value="' + (s.editDenoise || 1) + '" step="0.01" min="0" max="1" class="edit-param-input" /></label>' +
            '<label>Seed <input type="number" id="editSeedVal" value="' + (s.editSeed || -1) + '" class="edit-param-input" /></label>' +
        '</div>';
    }

    // ── Instruct mode ──────────────────────────────────────────────────────
    if (mode === "instruct") {
        var refPickerHtml = SB._refPickerHtml(shotIdx);
        panel.innerHTML =
            '<div class="edit-instruct-panel">' +
                '<div class="edit-field">' +
                    '<label>Edit instruction</label>' +
                    '<textarea id="editInstruction" rows="3" placeholder="e.g. Make the character wear a red hat"></textarea>' +
                    '<div class="edit-presets">' +
                        '<button class="btn btn-ghost btn-xs edit-preset-btn" data-preset="Remove the selected object from the image and fill with appropriate background" title="Object Removal">🗑️ Remove Object</button>' +
                        '<button class="btn btn-ghost btn-xs edit-preset-btn" data-preset="Enhance the image quality, improve lighting and colors" title="Enhance">✨ Enhance</button>' +
                        '<button class="btn btn-ghost btn-xs edit-translate-btn" id="editTranslateZh" title="Translate instruction to Chinese for better Qwen results">🇨🇳 → 中文</button>' +
                    '</div>' +
                '</div>' +
                refPickerHtml +
                '<div class="edit-field">' +
                    '<label>Negative prompt</label>' +
                    '<input type="text" id="editNegPrompt" value="' + esc(s.editNegativePrompt || "") + '" />' +
                '</div>' +
                paramsRowHtml() +
                '<div class="edit-actions">' +
                    '<button class="btn btn-primary btn-small" id="editRunInstruct">Run Instruct Edit</button>' +
                    '<span class="edit-status" id="editStatus"></span>' +
                '</div>' +
                '<div class="edit-result" id="editResult"></div>' +
            '</div>';

        SB._wireRefPicker(panel);

        // Preset buttons fill the instruction textarea
        panel.querySelectorAll(".edit-preset-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
                panel.querySelector("#editInstruction").value = btn.dataset.preset;
            });
        });

        // Translate to Chinese button
        var translateBtn = panel.querySelector("#editTranslateZh");
        if (translateBtn) {
            translateBtn.addEventListener("click", function () {
                SB._translateEditPrompt(panel.querySelector("#editInstruction"), translateBtn);
            });
        }

        panel.querySelector("#editRunInstruct").addEventListener("click", function () {
            SB._runInstructEdit(shotIdx, overlay);
        });

    // ── Color-paint mode ───────────────────────────────────────────────────
    } else if (mode === "colorpaint") {
        var cpRefPickerHtml = SB._refPickerHtml(shotIdx);
        panel.innerHTML =
            '<div class="edit-colorpaint-panel">' +
                '<div class="edit-field">' +
                    '<label>Paint color onto the image, then describe the edit</label>' +
                    '<textarea id="editColorPaintPrompt" rows="3" placeholder="e.g. Replace the red painted area with a lush garden"></textarea>' +
                '</div>' +
                cpRefPickerHtml +
                '<div class="edit-paint-tools">' +
                    '<label>Color <input type="color" id="editPaintColor" value="#ff0000" class="edit-color-input" /></label>' +
                    '<label>Brush <input type="range" id="editPaintBrush" min="5" max="80" value="30" class="edit-brush-slider" /></label>' +
                    '<label>Opacity <input type="range" id="editPaintOpacity" min="50" max="100" value="100" class="edit-brush-slider" /></label>' +
                    '<button class="btn btn-ghost btn-small" id="editPaintClear">Clear</button>' +
                '</div>' +
                paramsRowHtml() +
                '<div class="edit-actions">' +
                    '<button class="btn btn-primary btn-small" id="editRunColorPaint">' + SB.icon("paintbrush", 14) + ' Run Color Paint</button>' +
                    '<span class="edit-status" id="editStatus"></span>' +
                '</div>' +
                '<div class="edit-result" id="editResult"></div>' +
            '</div>';

        // Activate color painting on the main image canvas
        SB._activateColorPaintCanvas(panel, overlay);
        SB._wireRefPicker(panel);

        panel.querySelector("#editRunColorPaint").addEventListener("click", function () {
            SB._runColorPaintEdit(shotIdx, overlay);
        });

    // ── Outpaint mode ──────────────────────────────────────────────────────
    } else if (mode === "outpaint") {
        // Detect current image dimensions for smart presets
        var mainImg = overlay.querySelector("#shotMainImage");
        var natW = (mainImg && mainImg.naturalWidth) || parseInt(s.imgWidth) || 768;
        var natH = (mainImg && mainImg.naturalHeight) || parseInt(s.imgHeight) || 1360;
        var ratio = natW / natH;
        // Build preset buttons based on current ratio
        var presetHtml = '<div class="outpaint-presets">';
        if (ratio > 1.2) {
            // Landscape → offer portrait + square
            presetHtml += '<button class="btn btn-ghost btn-small outpaint-preset-btn" data-preset="9:16">→ 9:16 Portrait</button>';
            presetHtml += '<button class="btn btn-ghost btn-small outpaint-preset-btn" data-preset="1:1">→ 1:1 Square</button>';
        } else if (ratio < 0.8) {
            // Portrait → offer landscape + square
            presetHtml += '<button class="btn btn-ghost btn-small outpaint-preset-btn" data-preset="16:9">→ 16:9 Landscape</button>';
            presetHtml += '<button class="btn btn-ghost btn-small outpaint-preset-btn" data-preset="1:1">→ 1:1 Square</button>';
        } else {
            // Roughly square → offer both
            presetHtml += '<button class="btn btn-ghost btn-small outpaint-preset-btn" data-preset="16:9">→ 16:9 Landscape</button>';
            presetHtml += '<button class="btn btn-ghost btn-small outpaint-preset-btn" data-preset="9:16">→ 9:16 Portrait</button>';
        }
        presetHtml += '</div>';

        panel.innerHTML =
            '<div class="edit-outpaint-panel">' +
                '<div class="edit-field"><label>Quick convert (' + natW + '×' + natH + ')</label>' + presetHtml + '</div>' +
                '<div class="edit-field">' +
                    '<label>Custom extension (px)</label>' +
                    '<div class="outpaint-dirs">' +
                        '<label>Top <input type="number" id="outpaintTop" value="0" min="0" class="edit-param-input" /></label>' +
                        '<label>Bottom <input type="number" id="outpaintBottom" value="0" min="0" class="edit-param-input" /></label>' +
                        '<label>Left <input type="number" id="outpaintLeft" value="0" min="0" class="edit-param-input" /></label>' +
                        '<label>Right <input type="number" id="outpaintRight" value="0" min="0" class="edit-param-input" /></label>' +
                    '</div>' +
                '</div>' +
                '<div class="edit-field">' +
                    '<label>Fill color <input type="color" id="outpaintColor" value="#888888" class="edit-color-input" /></label>' +
                '</div>' +
                '<div class="edit-field">' +
                    '<label>Instruction</label>' +
                    '<textarea id="outpaintPrompt" rows="2" placeholder="Extend the scene naturally into the colored area, maintaining consistent style and lighting"></textarea>' +
                '</div>' +
                paramsRowHtml() +
                '<div class="edit-actions">' +
                    '<button class="btn btn-primary btn-small" id="editRunOutpaint">' + SB.icon("layout", 14) + ' Outpaint</button>' +
                    '<span class="edit-status" id="editStatus"></span>' +
                '</div>' +
                '<div class="edit-result" id="editResult"></div>' +
            '</div>';

        // Wire preset buttons — fill in extension values centered
        panel.querySelectorAll(".outpaint-preset-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
                var preset = btn.dataset.preset;
                var targetW, targetH;
                if (preset === "16:9") { targetW = Math.max(natW, Math.round(natH * 16 / 9)); targetH = natH; }
                else if (preset === "9:16") { targetW = natW; targetH = Math.max(natH, Math.round(natW * 16 / 9)); }
                else { var maxDim = Math.max(natW, natH); targetW = maxDim; targetH = maxDim; }
                var extW = Math.max(0, targetW - natW);
                var extH = Math.max(0, targetH - natH);
                panel.querySelector("#outpaintLeft").value = Math.floor(extW / 2);
                panel.querySelector("#outpaintRight").value = Math.ceil(extW / 2);
                panel.querySelector("#outpaintTop").value = Math.floor(extH / 2);
                panel.querySelector("#outpaintBottom").value = Math.ceil(extH / 2);
                panel.querySelectorAll(".outpaint-preset-btn").forEach(function (b) { b.classList.remove("active"); });
                btn.classList.add("active");
            });
        });

        panel.querySelector("#editRunOutpaint").addEventListener("click", function () {
            SB._runOutpaintEdit(shotIdx, overlay);
        });

    // ── SAM segment mode ───────────────────────────────────────────────────
    } else if (mode === "sam") {
        panel.innerHTML =
            '<div class="edit-sam-panel">' +
                '<div class="edit-field">' +
                    '<p class="edit-hint">Auto-segment the image into clickable regions. ' +
                    'Select regions to build a mask, then use it for editing or background removal.</p>' +
                '</div>' +
                '<div class="edit-actions">' +
                    '<button class="btn btn-primary btn-small" id="editRunSam">' + SB.icon("grid", 14) + ' Segment Image</button>' +
                    '<span class="edit-status" id="editStatus"></span>' +
                '</div>' +
                '<div class="sam-tools" id="samTools" style="display:none;">' +
                    '<button class="btn btn-ghost btn-small" id="samSelectAll">Select All</button>' +
                    '<button class="btn btn-ghost btn-small" id="samInvert">Invert</button>' +
                    '<button class="btn btn-ghost btn-small" id="samClear">Clear</button>' +
                    '<label>Opacity <input type="range" id="samOpacity" min="20" max="80" value="50" class="edit-brush-slider" /></label>' +
                '</div>' +
                '<div class="sam-actions" id="samActions" style="display:none;">' +
                    '<button class="btn btn-primary btn-small" id="samRemoveBg">' + SB.icon("layers", 14) + ' Remove BG</button>' +
                    '<button class="btn btn-ghost btn-small" id="samToColorPaint">' + SB.icon("paintbrush", 14) + ' Edit Region</button>' +
                    '<button class="btn btn-ghost btn-small" id="samExportMask">' + SB.icon("download", 14) + ' Export Mask</button>' +
                '</div>' +
                '<div class="edit-result" id="editResult"></div>' +
            '</div>';

        panel.querySelector("#editRunSam").addEventListener("click", function () {
            SB._runSamSegment(shotIdx, overlay);
        });

    // ── Remove BG mode ─────────────────────────────────────────────────────
    } else if (mode === "rmbg") {
        panel.innerHTML =
            '<div class="edit-rmbg-panel">' +
                '<div class="edit-field">' +
                    '<p class="edit-hint">Remove the background from the current image using ' +
                    'your configured background removal workflow (bg_remove.json).</p>' +
                '</div>' +
                '<div class="edit-actions">' +
                    '<button class="btn btn-primary btn-small" id="editRunRmbg">' + SB.icon("layers", 14) + ' Remove Background</button>' +
                    '<span class="edit-status" id="editStatus"></span>' +
                '</div>' +
                '<div class="edit-result" id="editResult"></div>' +
            '</div>';

        panel.querySelector("#editRunRmbg").addEventListener("click", function () {
            SB._runRemoveBg(shotIdx, overlay);
        });

    // ── Style Transfer mode ────────────────────────────────────────────────
    } else if (mode === "style") {
        // Build a style-specific reference picker (only style entities)
        var styleRefHtml = (function () {
            var shot = SB.state.storyboardShots[shotIdx];
            if (!shot) return "";
            var styleEsc = SB.escapeHtml;
            var cands = [];
            // Gather ALL style entity gallery images
            var styleId = shot.styleId;
            if (styleId) {
                var styles = SB.loadEntities("styles");
                var styleEntity = styles.find(function (e) { return e.id === styleId; });
                if (styleEntity) {
                    var styleAssets = SB.assets.query({ entityId: styleId, type: "image" });
                    styleAssets.forEach(function (a) {
                        if (a.url) cands.push({ url: a.url, label: styleEntity.name });
                    });
                }
            }
            // Also offer all other style entities' latest images
            var allStyles = SB.loadEntities("styles");
            allStyles.forEach(function (se) {
                if (se.id === styleId) return; // already added above
                var latestAsset = SB.assets.query({ entityId: se.id, type: "image" })[0];
                if (latestAsset) cands.push({ url: latestAsset.url, label: se.name });
            });
            if (!cands.length) return '<p class="edit-hint">No style reference images available. Generate images for a Style entity first.</p>';
            var h = '<div class="edit-ref-picker">' +
                '<label>Style reference image <span class="edit-hint">(pick 1 style to transfer)</span></label>' +
                '<div class="edit-ref-candidates edit-style-candidates" id="editStyleCandidates">';
            cands.forEach(function (c) {
                h += '<label class="edit-ref-item">' +
                    '<input type="radio" name="styleRef" data-ref-url="' + styleEsc(c.url) + '" class="edit-style-radio" />' +
                    '<img src="' + styleEsc(SB.resolveImageUrl(c.url)) + '" class="edit-ref-thumb" title="' + styleEsc(c.label) + '" />' +
                    '<span class="edit-ref-label">' + styleEsc(c.label) + '</span>' +
                '</label>';
            });
            h += '</div></div>';
            return h;
        })();

        panel.innerHTML =
            '<div class="edit-style-panel">' +
                '<div class="edit-field">' +
                    '<label>Style transfer instruction</label>' +
                    '<textarea id="editStyleInstruction" rows="2" placeholder="Apply the artistic style from the reference image to this scene"></textarea>' +
                    '<div class="edit-presets">' +
                        '<button class="btn btn-ghost btn-xs edit-translate-btn" id="editStyleTranslateZh" title="Translate to Chinese for better Qwen results">🇨🇳 → 中文</button>' +
                    '</div>' +
                '</div>' +
                styleRefHtml +
                '<div class="edit-field">' +
                    '<label>Negative prompt</label>' +
                    '<input type="text" id="editStyleNeg" value="' + esc(s.editNegativePrompt || "") + '" placeholder="Negative prompt" />' +
                '</div>' +
                paramsRowHtml() +
                '<div class="edit-actions">' +
                    '<button class="btn btn-primary btn-small" id="editRunStyle">' + SB.icon("image", 14) + ' Transfer Style</button>' +
                    '<span class="edit-status" id="editStatus"></span>' +
                '</div>' +
                '<div class="edit-result" id="editResult"></div>' +
            '</div>';

        panel.querySelector("#editRunStyle").addEventListener("click", function () {
            SB._runStyleTransfer(shotIdx, overlay);
        });

        // Translate to Chinese button
        var styleTransBtn = panel.querySelector("#editStyleTranslateZh");
        if (styleTransBtn) {
            styleTransBtn.addEventListener("click", function () {
                SB._translateEditPrompt(panel.querySelector("#editStyleInstruction"), styleTransBtn);
            });
        }

    // ── Inpaint mode (legacy binary mask) ──────────────────────────────────
    } else if (mode === "inpaint") {
        panel.innerHTML =
            '<div class="edit-inpaint-panel">' +
                '<div class="edit-field">' +
                    '<textarea id="editInpaintPrompt" rows="2" placeholder="What to paint in masked area..."></textarea>' +
                '</div>' +
                '<div class="edit-field">' +
                    '<input type="text" id="editInpaintNeg" value="' + esc(s.editNegativePrompt || "") + '" placeholder="Negative prompt" />' +
                '</div>' +
                paramsRowHtml() +
                '<div class="edit-actions">' +
                    '<button class="btn btn-primary btn-small" id="editRunInpaint">' + SB.icon("eraser", 14) + ' Mask Inpaint</button>' +
                    '<span class="edit-status" id="editStatus"></span>' +
                '</div>' +
                '<div class="edit-result" id="editResult"></div>' +
            '</div>';

        // Activate mask painting on the main image canvas
        var imageArea = overlay.querySelector("#shotImageArea");
        var mainImg2 = overlay.querySelector("#shotMainImage");
        var canvas = overlay.querySelector("#shotMaskCanvas");
        var maskTools = overlay.querySelector("#shotMaskTools");
        var brushSlider = overlay.querySelector("#shotBrushSize");
        var clearBtn = overlay.querySelector("#shotClearMask");

        if (imageArea && canvas && mainImg2) {
            imageArea.classList.add("mask-active");
            if (maskTools) maskTools.style.display = "";

            var ctx = canvas.getContext("2d");
            var brushSize = 30;
            var painting = false;

            function initMaskCanvas() {
                var rect = mainImg2.getBoundingClientRect();
                canvas.width = Math.round(rect.width);
                canvas.height = Math.round(rect.height);
                panel._maskNatW = mainImg2.naturalWidth || rect.width;
                panel._maskNatH = mainImg2.naturalHeight || rect.height;
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }

            if (mainImg2.complete && mainImg2.naturalWidth) {
                initMaskCanvas();
            } else {
                mainImg2.addEventListener("load", initMaskCanvas);
            }

            if (brushSlider) brushSlider.addEventListener("input", function () {
                brushSize = parseInt(this.value, 10);
            });
            if (clearBtn) clearBtn.addEventListener("click", function () {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            });

            function getPos(e) {
                var rect = canvas.getBoundingClientRect();
                var x = (e.clientX || (e.touches && e.touches[0].clientX) || 0) - rect.left;
                var y = (e.clientY || (e.touches && e.touches[0].clientY) || 0) - rect.top;
                return { x: x, y: y };
            }
            function drawDot(pos) {
                ctx.fillStyle = "rgba(255,255,255,0.8)";
                ctx.beginPath();
                ctx.arc(pos.x, pos.y, brushSize / 2, 0, Math.PI * 2);
                ctx.fill();
            }
            canvas.addEventListener("mousedown", function (e) { painting = true; drawDot(getPos(e)); });
            canvas.addEventListener("mousemove", function (e) { if (painting) drawDot(getPos(e)); });
            canvas.addEventListener("mouseup", function () { painting = false; });
            canvas.addEventListener("mouseleave", function () { painting = false; });
            canvas.addEventListener("touchstart", function (e) { e.preventDefault(); painting = true; drawDot(getPos(e)); });
            canvas.addEventListener("touchmove", function (e) { e.preventDefault(); if (painting) drawDot(getPos(e)); });
            canvas.addEventListener("touchend", function () { painting = false; });

            panel._deactivateMask = function () {
                imageArea.classList.remove("mask-active");
                if (maskTools) maskTools.style.display = "none";
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            };
        }

        panel.querySelector("#editRunInpaint").addEventListener("click", function () {
            SB._runInpaintEdit(shotIdx, overlay, canvas);
        });
    }
};

// ---- Export mask canvas to a full-resolution black/white mask data URL ----

SB._exportMask = function (canvas, fullWidth, fullHeight) {
    // Create a temp canvas at full image resolution
    var tmp = document.createElement("canvas");
    tmp.width = fullWidth;
    tmp.height = fullHeight;
    var tctx = tmp.getContext("2d");
    // Fill black (unmask everything)
    tctx.fillStyle = "#000";
    tctx.fillRect(0, 0, fullWidth, fullHeight);
    // Draw the user mask scaled up — white areas become the edit mask
    tctx.drawImage(canvas, 0, 0, fullWidth, fullHeight);
    return tmp.toDataURL("image/png");
};

// ---- Run inpaint edit ----

SB._runInpaintEdit = async function (shotIdx, overlay, maskCanvas) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._currentStepImage(shot)) return;

    var panel = overlay.querySelector("#shotEditPanel");
    var prompt = panel.querySelector("#editInpaintPrompt").value.trim();
    if (!prompt) { alert("Enter a prompt describing what to paint."); return; }

    var statusEl = panel.querySelector("#editStatus");
    var runBtn = panel.querySelector("#editRunInpaint");
    runBtn.disabled = true;
    statusEl.textContent = "Uploading mask...";

    // Determine which step image to use
    var imgUrl = SB._currentStepImage(shot);

    // Get full-res dimensions (stored during canvas init, fallback to settings)
    var natW = panel._maskNatW || SB.getSetting("imgWidth") || 768;
    var natH = panel._maskNatH || SB.getSetting("imgHeight") || 1360;
    var maskData = SB._exportMask(maskCanvas, natW, natH);

    // Qwen-Image-Edit-2511 lightning defaults (4 steps, cfg 1, denoise 1)
    var body = {
        image_url: imgUrl,
        mask: maskData,
        positive_prompt: prompt,
        seed: parseInt(panel.querySelector("#editSeedVal").value, 10) || SB._randomSeed(),
    };

    var headers = SB.comfyHeaders();

    try {
        statusEl.textContent = "Queuing inpaint...";
        var res = await fetch(apiBase + "/api/edit/inpaint", {
            method: "POST", headers: headers, body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Inpaint queue failed");

        statusEl.textContent = "Generating...";

        // Hide mask canvas during generation so preview overlay is visible
        var imageArea = overlay.querySelector("#shotImageArea");
        if (imageArea) {
            imageArea.classList.remove("mask-active");
            var mc = imageArea.querySelector("#shotMaskCanvas");
            var mt = imageArea.querySelector("#shotMaskTools");
            if (mc) mc.style.display = "none";
            if (mt) mt.style.display = "none";
        }

        var inpaintPromptId = data.prompt_id;
        var _ipPreviewOvl = overlay.querySelector("#shotPreviewOverlay");
        var _ipPreviewImg = overlay.querySelector("#shotPreviewImg");
        var _ipPreviewLbl = overlay.querySelector("#shotPreviewLabel");
        SB._startGenTracking("Inpaint", { source: "shot", shotIdx: shotIdx });
        await new Promise(function (resolve, reject) {
            SB.jobs.start({
                type: "edit_inpaint", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: inpaintPromptId,
                meta: { editPrompt: prompt, shotId: shot && shot.id },
                onProgress: function (job, info) {
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Step " + info.step + "/" + info.totalSteps; } catch (e) {}
                    try {
                        if (_ipPreviewOvl && _ipPreviewOvl.isConnected) _ipPreviewOvl.style.display = "";
                        if (_ipPreviewLbl && _ipPreviewLbl.isConnected) _ipPreviewLbl.textContent = "Inpainting — step " + info.step + "/" + info.totalSteps;
                    } catch (e) {}
                    try {
                        SB._updateMiniPreviewProgress(info.percent || 0, "Inpaint — " + (info.percent != null ? info.percent + "%" : "step " + info.step + "/" + info.totalSteps));
                        if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    try {
                        if (_ipPreviewOvl && _ipPreviewOvl.isConnected) _ipPreviewOvl.style.display = "";
                        if (_ipPreviewImg && _ipPreviewImg.isConnected) _ipPreviewImg.src = pvData.url;
                    } catch (e) {}
                    try {
                        if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                        SB._updateMiniPreviewImage(pvData.url);
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (_ipPreviewOvl && _ipPreviewOvl.isConnected) _ipPreviewOvl.style.display = "none"; } catch (e) {}
                    var editUrl = result.editUrl;
                    if (editUrl && overlay && overlay.isConnected) {
                        SB._showEditResult(panel, editUrl, SB._effShotIdx(shot, shotIdx), overlay, "inpaint", prompt);
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Done!";
                    } else if (editUrl) {
                        SB._autoSaveEditResult(editUrl, SB._effShotIdx(shot, shotIdx), "inpaint", prompt);
                    }
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error"; } catch (e) {}
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
            });
        });
    } catch (err) {
        console.error("Inpaint edit error:", err);
        statusEl.textContent = "Error: " + err.message;
        runBtn.disabled = false;
    }
};

// ---- Run instruct edit ----

SB._runInstructEdit = async function (shotIdx, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._currentStepImage(shot)) return;

    var panel = overlay.querySelector("#shotEditPanel");
    var instruction = panel.querySelector("#editInstruction").value.trim();
    if (!instruction) { alert("Enter an edit instruction."); return; }

    var statusEl = panel.querySelector("#editStatus");
    var runBtn = panel.querySelector("#editRunInstruct");
    runBtn.disabled = true;
    statusEl.textContent = "Queuing...";

    var imgUrl = SB._currentStepImage(shot);

    // Collect reference images if any are selected
    var refImages = SB._collectRefImages(panel);

    // Qwen-Image-Edit-2511 lightning defaults (4 steps, cfg 1, denoise 1)
    var body = {
        image_url: imgUrl,
        edit_instruction: instruction,
        seed: parseInt(panel.querySelector("#editSeedVal").value, 10) || SB._randomSeed(),
    };
    if (refImages.length) body.reference_images = refImages;

    var headers = SB.comfyHeaders();

    try {
        var res = await fetch(apiBase + "/api/edit/instruct", {
            method: "POST", headers: headers, body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Instruct edit queue failed");

        statusEl.textContent = "Generating...";

        var instructPromptId = data.prompt_id;
        var _insPreviewOvl = overlay.querySelector("#shotPreviewOverlay");
        var _insPreviewImg = overlay.querySelector("#shotPreviewImg");
        var _insPreviewLbl = overlay.querySelector("#shotPreviewLabel");
        SB._startGenTracking("Instruct edit", { source: "shot", shotIdx: shotIdx });
        await new Promise(function (resolve, reject) {
            SB.jobs.start({
                type: "edit_instruct", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: instructPromptId,
                meta: { editPrompt: instruction, shotId: shot && shot.id },
                onProgress: function (job, info) {
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Step " + info.step + "/" + info.totalSteps; } catch (e) {}
                    try {
                        if (_insPreviewOvl && _insPreviewOvl.isConnected) _insPreviewOvl.style.display = "";
                        if (_insPreviewLbl && _insPreviewLbl.isConnected) _insPreviewLbl.textContent = "Editing — step " + info.step + "/" + info.totalSteps;
                    } catch (e) {}
                    try {
                        SB._updateMiniPreviewProgress(info.percent || 0, "Instruct edit — " + (info.percent != null ? info.percent + "%" : "step " + info.step + "/" + info.totalSteps));
                        if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    try {
                        if (_insPreviewOvl && _insPreviewOvl.isConnected) _insPreviewOvl.style.display = "";
                        if (_insPreviewImg && _insPreviewImg.isConnected) _insPreviewImg.src = pvData.url;
                    } catch (e) {}
                    try {
                        if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                        SB._updateMiniPreviewImage(pvData.url);
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (_insPreviewOvl && _insPreviewOvl.isConnected) _insPreviewOvl.style.display = "none"; } catch (e) {}
                    var editUrl = result.editUrl;
                    if (editUrl && overlay && overlay.isConnected) {
                        SB._showEditResult(panel, editUrl, SB._effShotIdx(shot, shotIdx), overlay, "instruct", instruction);
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Done!";
                    } else if (editUrl) {
                        SB._autoSaveEditResult(editUrl, SB._effShotIdx(shot, shotIdx), "instruct", instruction);
                    }
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error"; } catch (e) {}
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
            });
        });
    } catch (err) {
        console.error("Instruct edit error:", err);
        statusEl.textContent = "Error: " + err.message;
        runBtn.disabled = false;
    }
};

// ---- Activate color-paint canvas overlay on the main image ----

SB._activateColorPaintCanvas = function (panel, overlay) {
    var imageArea = overlay.querySelector("#shotImageArea");
    var mainImg = overlay.querySelector("#shotMainImage");
    var canvas = overlay.querySelector("#shotMaskCanvas");
    if (!imageArea || !mainImg || !canvas) return;

    imageArea.classList.add("mask-active");
    canvas.style.display = "";

    var ctx = canvas.getContext("2d");
    var painting = false;

    // Read controls from the panel
    var colorInput = panel.querySelector("#editPaintColor");
    var brushInput = panel.querySelector("#editPaintBrush");
    var opacityInput = panel.querySelector("#editPaintOpacity");
    var clearBtn = panel.querySelector("#editPaintClear");

    function initCanvas() {
        var rect = mainImg.getBoundingClientRect();
        canvas.width = Math.round(rect.width);
        canvas.height = Math.round(rect.height);
        panel._paintNatW = mainImg.naturalWidth || rect.width;
        panel._paintNatH = mainImg.naturalHeight || rect.height;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    if (mainImg.complete && mainImg.naturalWidth) {
        initCanvas();
    } else {
        mainImg.addEventListener("load", initCanvas);
    }

    if (clearBtn) clearBtn.addEventListener("click", function () {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    });

    function getPos(e) {
        var rect = canvas.getBoundingClientRect();
        var x = (e.clientX || (e.touches && e.touches[0].clientX) || 0) - rect.left;
        var y = (e.clientY || (e.touches && e.touches[0].clientY) || 0) - rect.top;
        return { x: x, y: y };
    }

    function drawDot(pos) {
        var color = colorInput ? colorInput.value : "#ff0000";
        var opacity = opacityInput ? parseInt(opacityInput.value, 10) / 100 : 1;
        var brush = brushInput ? parseInt(brushInput.value, 10) : 30;
        // Convert hex to rgba
        var r = parseInt(color.slice(1, 3), 16);
        var g = parseInt(color.slice(3, 5), 16);
        var b = parseInt(color.slice(5, 7), 16);
        ctx.fillStyle = "rgba(" + r + "," + g + "," + b + "," + opacity + ")";
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, brush / 2, 0, Math.PI * 2);
        ctx.fill();
    }

    canvas.addEventListener("mousedown", function (e) { painting = true; drawDot(getPos(e)); });
    canvas.addEventListener("mousemove", function (e) { if (painting) drawDot(getPos(e)); });
    canvas.addEventListener("mouseup", function () { painting = false; });
    canvas.addEventListener("mouseleave", function () { painting = false; });
    canvas.addEventListener("touchstart", function (e) { e.preventDefault(); painting = true; drawDot(getPos(e)); });
    canvas.addEventListener("touchmove", function (e) { e.preventDefault(); if (painting) drawDot(getPos(e)); });
    canvas.addEventListener("touchend", function () { painting = false; });

    // Store deactivation callback
    panel._deactivateMask = function () {
        imageArea.classList.remove("mask-active");
        canvas.style.display = "";
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
};

// ---- Run color-paint edit ----

SB._runColorPaintEdit = async function (shotIdx, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._currentStepImage(shot)) return;

    var panel = overlay.querySelector("#shotEditPanel");
    var instruction = panel.querySelector("#editColorPaintPrompt").value.trim();
    if (!instruction) { alert("Enter an instruction describing the edit."); return; }

    var statusEl = panel.querySelector("#editStatus");
    var runBtn = panel.querySelector("#editRunColorPaint");
    runBtn.disabled = true;
    statusEl.textContent = "Compositing...";

    // Get the current source image
    var imgUrl = SB._currentStepImage(shot);

    var mainImg = overlay.querySelector("#shotMainImage");
    var paintCanvas = overlay.querySelector("#shotMaskCanvas");
    var natW = panel._paintNatW || mainImg.naturalWidth || 768;
    var natH = panel._paintNatH || mainImg.naturalHeight || 1360;

    // Composite: draw source image at full resolution, then overlay the paint canvas
    try {
        var compositeCanvas = document.createElement("canvas");
        compositeCanvas.width = natW;
        compositeCanvas.height = natH;
        var cctx = compositeCanvas.getContext("2d");

        // Load source image onto composite canvas
        var srcImg = new Image();
        srcImg.crossOrigin = "anonymous";
        var compositedDataUrl = await new Promise(function (resolve, reject) {
            srcImg.onload = function () {
                cctx.drawImage(srcImg, 0, 0, natW, natH);
                // Overlay the paint canvas scaled to full resolution
                if (paintCanvas) {
                    cctx.drawImage(paintCanvas, 0, 0, natW, natH);
                }
                resolve(compositeCanvas.toDataURL("image/png"));
            };
            srcImg.onerror = function () { reject(new Error("Failed to load source image for compositing")); };
            srcImg.src = SB.resolveImageUrl(imgUrl);
        });

        statusEl.textContent = "Queuing color-paint edit...";

        // Collect reference images if any are selected
        var cpRefImages = SB._collectRefImages(panel);

        var body = {
            composited_image: compositedDataUrl,
            edit_instruction: instruction,
            seed: parseInt(panel.querySelector("#editSeedVal").value, 10) || SB._randomSeed(),
        };
        if (cpRefImages.length) body.reference_images = cpRefImages;

        var headers = SB.comfyHeaders();

        var res = await fetch(apiBase + "/api/edit/color-paint", {
            method: "POST", headers: headers, body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Color-paint edit queue failed");

        statusEl.textContent = "Generating...";

        // Hide paint canvas during generation
        var imageArea = overlay.querySelector("#shotImageArea");
        if (imageArea) {
            imageArea.classList.remove("mask-active");
            var mc = imageArea.querySelector("#shotMaskCanvas");
            if (mc) mc.style.display = "none";
        }

        var cpPromptId = data.prompt_id;
        var _cpPrevOvl = overlay.querySelector("#shotPreviewOverlay");
        var _cpPrevImg = overlay.querySelector("#shotPreviewImg");
        var _cpPrevLbl = overlay.querySelector("#shotPreviewLabel");
        SB._startGenTracking("Color paint", { source: "shot", shotIdx: shotIdx });
        await new Promise(function (resolve) {
            SB.jobs.start({
                type: "edit_color_paint", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: cpPromptId,
                meta: { editPrompt: instruction, shotId: shot && shot.id },
                onProgress: function (job, info) {
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Step " + info.step + "/" + info.totalSteps; } catch (e) {}
                    try {
                        if (_cpPrevOvl && _cpPrevOvl.isConnected) _cpPrevOvl.style.display = "";
                        if (_cpPrevLbl && _cpPrevLbl.isConnected) _cpPrevLbl.textContent = "Color-paint — step " + info.step + "/" + info.totalSteps;
                    } catch (e) {}
                    try {
                        SB._updateMiniPreviewProgress(info.percent || 0, "Color paint — " + (info.percent != null ? info.percent + "%" : "step " + info.step + "/" + info.totalSteps));
                        if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    try {
                        if (_cpPrevOvl && _cpPrevOvl.isConnected) _cpPrevOvl.style.display = "";
                        if (_cpPrevImg && _cpPrevImg.isConnected) _cpPrevImg.src = pvData.url;
                    } catch (e) {}
                    try {
                        if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                        SB._updateMiniPreviewImage(pvData.url);
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (_cpPrevOvl && _cpPrevOvl.isConnected) _cpPrevOvl.style.display = "none"; } catch (e) {}
                    var editUrl = result.editUrl;
                    if (editUrl && overlay && overlay.isConnected) {
                        SB._showEditResult(panel, editUrl, SB._effShotIdx(shot, shotIdx), overlay, "colorpaint", instruction);
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Done!";
                    } else if (editUrl) {
                        SB._autoSaveEditResult(editUrl, SB._effShotIdx(shot, shotIdx), "colorpaint", instruction);
                    }
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error"; } catch (e) {}
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
            });
        });
    } catch (err) {
        console.error("Color-paint edit error:", err);
        statusEl.textContent = "Error: " + err.message;
        runBtn.disabled = false;
    }
};

// ---- Run outpaint edit ----

SB._runOutpaintEdit = async function (shotIdx, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._currentStepImage(shot)) return;

    var panel = overlay.querySelector("#shotEditPanel");
    var statusEl = panel.querySelector("#editStatus");
    var runBtn = panel.querySelector("#editRunOutpaint");
    runBtn.disabled = true;
    statusEl.textContent = "Building expanded canvas...";

    // Read extension values
    var extTop = parseInt(panel.querySelector("#outpaintTop").value, 10) || 0;
    var extBottom = parseInt(panel.querySelector("#outpaintBottom").value, 10) || 0;
    var extLeft = parseInt(panel.querySelector("#outpaintLeft").value, 10) || 0;
    var extRight = parseInt(panel.querySelector("#outpaintRight").value, 10) || 0;

    if (extTop + extBottom + extLeft + extRight === 0) {
        alert("Set at least one direction to extend.");
        runBtn.disabled = false;
        statusEl.textContent = "";
        return;
    }

    var fillColor = panel.querySelector("#outpaintColor").value || "#888888";
    var instruction = panel.querySelector("#outpaintPrompt").value.trim() ||
        "Extend the scene naturally into the colored area, maintaining consistent style and lighting";

    // Get the current source image
    var imgUrl = SB._currentStepImage(shot);

    try {
        // Load source image and build expanded canvas
        var srcImg = new Image();
        srcImg.crossOrigin = "anonymous";
        var compositedDataUrl = await new Promise(function (resolve, reject) {
            srcImg.onload = function () {
                var origW = srcImg.naturalWidth;
                var origH = srcImg.naturalHeight;
                var newW = origW + extLeft + extRight;
                var newH = origH + extTop + extBottom;

                var canvas = document.createElement("canvas");
                canvas.width = newW;
                canvas.height = newH;
                var ctx = canvas.getContext("2d");

                // Fill entire canvas with the fill color
                ctx.fillStyle = fillColor;
                ctx.fillRect(0, 0, newW, newH);

                // Draw original image at its offset position
                ctx.drawImage(srcImg, extLeft, extTop, origW, origH);

                resolve(canvas.toDataURL("image/png"));
            };
            srcImg.onerror = function () { reject(new Error("Failed to load source image")); };
            srcImg.src = SB.resolveImageUrl(imgUrl);
        });

        statusEl.textContent = "Queuing outpaint...";

        var body = {
            composited_image: compositedDataUrl,
            edit_instruction: instruction,
            original_width: srcImg.naturalWidth,
            original_height: srcImg.naturalHeight,
            seed: parseInt(panel.querySelector("#editSeedVal").value, 10) || SB._randomSeed(),
        };

        var headers = SB.comfyHeaders();

        var res = await fetch(apiBase + "/api/edit/outpaint", {
            method: "POST", headers: headers, body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Outpaint queue failed");

        statusEl.textContent = "Generating...";

        // Show the composited image directly on the main shot image
        var _opMainImg = overlay.querySelector("#shotMainImage");
        if (_opMainImg) _opMainImg.src = compositedDataUrl;

        var opPromptId = data.prompt_id;
        var _opPrevOvl = overlay.querySelector("#shotPreviewOverlay");
        var _opPrevImg = overlay.querySelector("#shotPreviewImg");
        var _opPrevLbl = overlay.querySelector("#shotPreviewLabel");

        if (_opPrevOvl) _opPrevOvl.style.display = "";
        if (_opPrevImg) _opPrevImg.src = compositedDataUrl;
        if (_opPrevLbl) _opPrevLbl.textContent = "Outpaint input — waiting for preview…";

        SB._startGenTracking("Outpaint", { source: "shot", shotIdx: shotIdx });
        await new Promise(function (resolve) {
            SB.jobs.start({
                type: "edit_outpaint", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: opPromptId,
                meta: { editPrompt: instruction, shotId: shot && shot.id },
                onProgress: function (job, info) {
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Step " + info.step + "/" + info.totalSteps; } catch (e) {}
                    try {
                        if (_opPrevOvl && _opPrevOvl.isConnected) _opPrevOvl.style.display = "";
                        if (_opPrevLbl && _opPrevLbl.isConnected) _opPrevLbl.textContent = "Outpainting — step " + info.step + "/" + info.totalSteps;
                    } catch (e) {}
                    try {
                        SB._updateMiniPreviewProgress(info.percent || 0, "Outpaint — " + (info.percent != null ? info.percent + "%" : "step " + info.step + "/" + info.totalSteps));
                        if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    try {
                        if (_opPrevOvl && _opPrevOvl.isConnected) _opPrevOvl.style.display = "";
                        if (_opPrevImg && _opPrevImg.isConnected) _opPrevImg.src = pvData.url;
                    } catch (e) {}
                    try {
                        if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                        SB._updateMiniPreviewImage(pvData.url);
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (_opPrevOvl && _opPrevOvl.isConnected) _opPrevOvl.style.display = "none"; } catch (e) {}
                    var editUrl = result.editUrl;
                    if (editUrl && overlay && overlay.isConnected) {
                        SB._showEditResult(panel, editUrl, SB._effShotIdx(shot, shotIdx), overlay, "outpaint", instruction, { inputImageUrl: compositedDataUrl, inputLabel: "Outpaint Input" });
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Done!";
                    } else if (editUrl) {
                        // Overlay disconnected — auto-save so the result isn't lost
                        SB._autoSaveEditResult(editUrl, SB._effShotIdx(shot, shotIdx), "outpaint", instruction);
                    }
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error"; } catch (e) {}
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
            });
        });
    } catch (err) {
        console.error("Outpaint edit error:", err);
        statusEl.textContent = "Error: " + err.message;
        runBtn.disabled = false;
    }
};

// ---- Run SAM segmentation ----

SB._runSamSegment = async function (shotIdx, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._currentStepImage(shot)) return;

    var panel = overlay.querySelector("#shotEditPanel");
    var statusEl = panel.querySelector("#editStatus");
    var runBtn = panel.querySelector("#editRunSam");
    runBtn.disabled = true;
    statusEl.textContent = "Queuing segmentation...";

    // Get the current source image
    var imgUrl = SB._currentStepImage(shot);

    var headers = SB.comfyHeaders();

    try {
        var res = await fetch(apiBase + "/api/sam/segment", {
            method: "POST", headers: headers,
            body: JSON.stringify({ image_url: imgUrl }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "SAM segment queue failed");

        statusEl.textContent = "Segmenting...";

        var samPromptId = data.prompt_id;
        var _samPrevOvl = overlay.querySelector("#shotPreviewOverlay");
        var _samPrevImg = overlay.querySelector("#shotPreviewImg");
        var _samPrevLbl = overlay.querySelector("#shotPreviewLabel");
        SB._startGenTracking("SAM segment", { source: "shot", shotIdx: shotIdx });
        await new Promise(function (resolve) {
            SB.jobs.start({
                type: "sam_segment", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: samPromptId,
                meta: { shotId: shot && shot.id },
                onProgress: function (job, info) {
                    if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    SB._updateMiniPreviewProgress(info.percent || 0);
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Step " + info.step + "/" + info.totalSteps; } catch (e) {}
                    try {
                        if (_samPrevOvl && _samPrevOvl.isConnected) _samPrevOvl.style.display = "";
                        if (_samPrevLbl && _samPrevLbl.isConnected) _samPrevLbl.textContent = "Segmenting — step " + info.step + "/" + info.totalSteps;
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                    SB._updateMiniPreviewImage(pvData.url);
                    try {
                        if (_samPrevOvl && _samPrevOvl.isConnected) _samPrevOvl.style.display = "";
                        if (_samPrevImg && _samPrevImg.isConnected) _samPrevImg.src = pvData.url;
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (_samPrevOvl && _samPrevOvl.isConnected) _samPrevOvl.style.display = "none"; } catch (e) {}
                    var segUrl = result.editUrl;
                    if (segUrl && overlay && overlay.isConnected) {
                        // Show the segmentation map result and enable SAM tools
                        var resultEl = panel.querySelector("#editResult");
                        if (resultEl) {
                            resultEl.innerHTML =
                                '<div class="edit-result-preview">' +
                                    '<img src="' + SB.escapeHtml(SB.resolveImageUrl(segUrl)) + '" alt="Segmentation map" />' +
                                '</div>';
                        }
                        // Show the SAM tools and actions
                        var samTools = panel.querySelector("#samTools");
                        var samActions = panel.querySelector("#samActions");
                        if (samTools) samTools.style.display = "";
                        if (samActions) samActions.style.display = "";
                        // Store segment map URL for downstream tasks
                        panel._segmentMapUrl = segUrl;
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Segmentation complete!";
                    } else if (statusEl && statusEl.isConnected) {
                        statusEl.textContent = segUrl ? "Done (view closed)" : "No output found";
                    }
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error — is sam_segment.json configured?"; } catch (e) {}
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
            });
        });
    } catch (err) {
        console.error("SAM segment error:", err);
        statusEl.textContent = "Error: " + err.message;
        runBtn.disabled = false;
    }
};

// ---- Run background removal ----

SB._runRemoveBg = async function (shotIdx, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._currentStepImage(shot)) return;

    var panel = overlay.querySelector("#shotEditPanel");
    var statusEl = panel.querySelector("#editStatus");
    var runBtn = panel.querySelector("#editRunRmbg");
    runBtn.disabled = true;
    statusEl.textContent = "Queuing background removal...";

    // Get the current source image
    var imgUrl = SB._currentStepImage(shot);

    var headers = SB.comfyHeaders();

    try {
        var res = await fetch(apiBase + "/api/edit/remove-bg", {
            method: "POST", headers: headers,
            body: JSON.stringify({ image_url: imgUrl }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Background removal queue failed");

        statusEl.textContent = "Removing background...";

        var bgPromptId = data.prompt_id;
        var _bgPrevOvl = overlay.querySelector("#shotPreviewOverlay");
        var _bgPrevImg = overlay.querySelector("#shotPreviewImg");
        var _bgPrevLbl = overlay.querySelector("#shotPreviewLabel");
        SB._startGenTracking("BG remove", { source: "shot", shotIdx: shotIdx });
        await new Promise(function (resolve) {
            SB.jobs.start({
                type: "bg_remove", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: bgPromptId,
                meta: { shotId: shot && shot.id },
                onProgress: function (job, info) {
                    if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    SB._updateMiniPreviewProgress(info.percent || 0);
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Step " + info.step + "/" + info.totalSteps; } catch (e) {}
                    try {
                        if (_bgPrevOvl && _bgPrevOvl.isConnected) _bgPrevOvl.style.display = "";
                        if (_bgPrevLbl && _bgPrevLbl.isConnected) _bgPrevLbl.textContent = "Removing BG — step " + info.step + "/" + info.totalSteps;
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                    SB._updateMiniPreviewImage(pvData.url);
                    try {
                        if (_bgPrevOvl && _bgPrevOvl.isConnected) _bgPrevOvl.style.display = "";
                        if (_bgPrevImg && _bgPrevImg.isConnected) _bgPrevImg.src = pvData.url;
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (_bgPrevOvl && _bgPrevOvl.isConnected) _bgPrevOvl.style.display = "none"; } catch (e) {}
                    var editUrl = result.editUrl;
                    if (editUrl && overlay && overlay.isConnected) {
                        SB._showEditResult(panel, editUrl, SB._effShotIdx(shot, shotIdx), overlay, "rmbg", "background removal");
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Done!";
                    } else if (editUrl) {
                        SB._autoSaveEditResult(editUrl, SB._effShotIdx(shot, shotIdx), "rmbg", "background removal");
                    }
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error — is bg_remove.json configured?"; } catch (e) {}
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
            });
        });
    } catch (err) {
        console.error("Remove BG error:", err);
        statusEl.textContent = "Error: " + err.message;
        runBtn.disabled = false;
    }
};

// ---- Extract edited image URL from history ----

SB._extractEditUrl = function (histData, stage) {
    var s = SB.loadSettings();
    var nodeId = stage === "edit_inpaint" ? s.nodeEditInpaintOutput
        : stage === "edit_camera" ? (s.nodeEditCameraOutput || s.nodeEditInstructOutput)
        : s.nodeEditInstructOutput;

    // Try by_node steps format
    var stepsData = histData.steps || {};
    for (var key in stepsData) {
        var urls = stepsData[key];
        if (Array.isArray(urls) && urls.length) return urls[0];
    }

    // Try raw outputs by node
    var raw = histData.raw || {};
    for (var promptId in raw) {
        var entry = raw[promptId] || {};
        var outputs = entry.outputs || {};
        var node = outputs[nodeId] || {};
        var images = node.images || [];
        if (images.length) {
            var img = images[0];
            return "/view?filename=" + encodeURIComponent(img.filename || "") +
                "&subfolder=" + encodeURIComponent(img.subfolder || "") +
                "&type=" + (img.type || "output");
        }
    }

    // Fallback: generic outputs
    var outs = histData.outputs || [];
    if (outs.length) return outs[0];
    return null;
};

// ---- Show edit result with option to apply ----

SB._showEditResult = function (panel, editUrl, shotIdx, overlay, editType, editPrompt, opts) {
    opts = opts || {};
    var fullUrl = SB.resolveImageUrl(editUrl);
    var esc = SB.escapeHtml;

    // Use provided input image (e.g. outpaint composited canvas) or fall back to shot image
    var shot = SB.state.storyboardShots[shotIdx];
    var originalUrl = opts.inputImageUrl || (shot ? SB.resolveImageUrl(SB._currentStepImage(shot) || '') : '');
    var originalLabel = opts.inputLabel || "Original";

    // Everything goes in the image area
    var imageArea = overlay.querySelector("#shotImageArea");
    if (!imageArea) return;

    // Hide mask canvas and tools
    var maskCanvas = imageArea.querySelector("#shotMaskCanvas");
    var maskTools = imageArea.querySelector("#shotMaskTools");
    if (maskCanvas) maskCanvas.style.display = "none";
    if (maskTools) maskTools.style.display = "none";
    imageArea.classList.remove("mask-active");

    // Hide single image + preview overlay
    var mainImg = imageArea.querySelector("#shotMainImage");
    var previewOvl = imageArea.querySelector("#shotPreviewOverlay");
    if (mainImg) mainImg.style.display = "none";
    if (previewOvl) previewOvl.style.display = "none";

    // Remove any previous compare
    var oldCompare = imageArea.querySelector(".edit-compare-wrap");
    if (oldCompare) oldCompare.remove();

    // Build compare + action buttons all in the image area
    var compareEl = document.createElement("div");
    compareEl.className = "edit-compare-wrap";
    compareEl.innerHTML =
        '<div class="edit-result-img"><span class="edit-result-tag">' + esc(originalLabel) + '</span><img src="' + esc(originalUrl) + '" alt="' + esc(originalLabel) + '" /></div>' +
        '<div class="edit-result-img"><span class="edit-result-tag">Edited</span><img src="' + esc(fullUrl) + '" alt="Edited" /></div>' +
        '<div class="edit-result-actions" style="margin-top:0.5rem;justify-content:center;">' +
            '<button class="btn btn-primary btn-small btn-icon" id="editApplyResult" title="Replace shot image">' + SB.icon("check", 14) + '</button>' +
            '<button class="btn btn-ghost btn-small btn-icon" id="editAddNewShot" title="Add as new shot">' + SB.icon("copy", 14) + '</button>' +
            '<button class="btn btn-ghost btn-small btn-icon" id="editSaveGalleryOnly" title="Save to gallery">' + SB.icon("bookmark", 14) + '</button>' +
            '<button class="btn btn-ghost btn-small btn-icon" id="editDiscardResult" title="Discard">' + SB.icon("x", 14) + '</button>' +
        '</div>';
    imageArea.appendChild(compareEl);

    function saveEditToAssets() {
        var shot = SB.state.storyboardShots[shotIdx];
        if (!shot) return;
        var step = shot._viewStep || 1;
        var stepEntry = SB._mediaStep(shot, step);
        var baseUrl = stepEntry.imageUrl;
        if (!baseUrl) return;

        SB.assets.addEdit(baseUrl, editUrl, editType || "instruct", editPrompt || "");
    }

    compareEl.querySelector("#editApplyResult").addEventListener("click", function () {
        var shot = SB.state.storyboardShots[shotIdx];
        if (shot) {
            var step = shot._viewStep || 1;
            var stepEntry = SB._mediaStep(shot, step);

            // Save old imageUrl to edits history, then replace
            stepEntry.edits.push({
                url: stepEntry.imageUrl,
                type: editType || "instruct",
                prompt: editPrompt || "",
                ts: Date.now(),
            });
            stepEntry.imageUrl = editUrl;

            // Keep other steps intact — don't wipe them
            saveEditToAssets();
            SB.saveStoryboardShots(SB.state.storyboardShots);
            overlay.remove();
            SB.renderStoryboardPreview();
            SB._showShotDetail(shotIdx);
        }
    });

    compareEl.querySelector("#editAddNewShot").addEventListener("click", function () {
        var shot = SB.state.storyboardShots[shotIdx];
        if (shot) {
            saveEditToAssets();
            var newShot = JSON.parse(JSON.stringify(shot));
            // New shot starts with only the edited image at step 1
            newShot.media = {
                "1": { imageUrl: editUrl, videoUrl: null, edits: [] },
            };
            newShot._viewStep = 1;
            newShot.transitionVideoUrl = null;
            SB.state.storyboardShots.splice(shotIdx + 1, 0, newShot);
            SB.saveStoryboardShots(SB.state.storyboardShots);
            overlay.remove();
            SB.renderStoryboardPreview();
            SB._showShotDetail(shotIdx + 1);
        }
    });

    compareEl.querySelector("#editSaveGalleryOnly").addEventListener("click", function () {
        saveEditToAssets();
        var actionsDiv = compareEl.querySelector(".edit-result-actions");
        if (actionsDiv) actionsDiv.innerHTML = '<div style="padding:0.5rem;color:#4ade80;">Saved to gallery!</div>';
        setTimeout(function () { if (actionsDiv && actionsDiv.isConnected) actionsDiv.innerHTML = ""; }, 1500);
    });

    compareEl.querySelector("#editDiscardResult").addEventListener("click", function () {
        compareEl.remove();
        if (mainImg) mainImg.style.display = "";
        var mc = imageArea.querySelector("#shotMaskCanvas");
        if (mc) { mc.style.display = ""; mc.style.pointerEvents = "none"; }
    });
};

// ---- Run 3D camera angle edit ----

SB._runCameraAngle = async function (shotIdx, cameraPrompt, loraStrength, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._currentStepImage(shot)) return;

    var statusEl = overlay.querySelector("#cameraStatus");
    var runBtn = overlay.querySelector('[data-action="run-camera"]');
    if (runBtn) runBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Queuing...";

    var imgUrl = SB._currentStepImage(shot);

    // Camera workflow uses Qwen-Edit lightning (4 steps, cfg 1, denoise 1)
    var body = {
        image_url: imgUrl,
        camera_prompt: cameraPrompt,
        lora_strength: loraStrength,
        seed: SB._randomSeed(),
    };

    var headers = SB.comfyHeaders();

    try {
        var res = await fetch(apiBase + "/api/edit/camera", {
            method: "POST", headers: headers, body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Camera angle edit queue failed");

        if (statusEl) statusEl.textContent = "Generating...";

        var camPromptId = data.prompt_id;
        var _camPreviewOvl = overlay.querySelector("#shotPreviewOverlay");
        var _camPreviewImg = overlay.querySelector("#shotPreviewImg");
        var _camPreviewLbl = overlay.querySelector("#shotPreviewLabel");
        SB._startGenTracking("Camera edit", { source: "shot", shotIdx: shotIdx });
        await new Promise(function (resolve, reject) {
            SB.jobs.start({
                type: "edit_camera", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: camPromptId,
                meta: { cameraPrompt: cameraPrompt, loraStrength: loraStrength, shotId: shot && shot.id },
                onProgress: function (job, info) {
                    if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    SB._updateMiniPreviewProgress(info.percent || 0);
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Step " + info.step + "/" + info.totalSteps; } catch (e) {}
                    try {
                        if (_camPreviewOvl && _camPreviewOvl.isConnected) _camPreviewOvl.style.display = "";
                        if (_camPreviewLbl && _camPreviewLbl.isConnected) _camPreviewLbl.textContent = "Camera edit \u2014 step " + info.step + "/" + info.totalSteps;
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                    SB._updateMiniPreviewImage(pvData.url);
                    try {
                        if (_camPreviewOvl && _camPreviewOvl.isConnected) _camPreviewOvl.style.display = "";
                        if (_camPreviewImg && _camPreviewImg.isConnected) _camPreviewImg.src = pvData.url;
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (_camPreviewOvl && _camPreviewOvl.isConnected) _camPreviewOvl.style.display = "none"; } catch (e) {}
                    var editUrl = result.editUrl;
                    if (editUrl && overlay && overlay.isConnected) {
                        var camTab = overlay.querySelector("#shotTabCamera");
                        var resultDiv = document.createElement("div");
                        resultDiv.id = "cameraResult";
                        resultDiv.innerHTML =
                            '<div class="edit-result-preview"><img src="' + SB.escapeHtml(SB.resolveImageUrl(editUrl)) + '" alt="Camera angle result" /></div>' +
                            '<div class="edit-result-actions">' +
                                '<button class="btn btn-primary btn-small btn-icon" id="cameraApplyResult" title="Replace shot">' + SB.icon("check", 14) + '</button>' +
                                '<button class="btn btn-ghost btn-small btn-icon" id="cameraAddNewShot" title="Add as new shot">' + SB.icon("copy", 14) + '</button>' +
                                '<button class="btn btn-ghost btn-small btn-icon" id="cameraSaveGallery" title="Save to gallery">' + SB.icon("bookmark", 14) + '</button>' +
                                '<button class="btn btn-ghost btn-small btn-icon" id="cameraDiscardResult" title="Discard">' + SB.icon("x", 14) + '</button>' +
                            '</div>';
                        var old = camTab.querySelector("#cameraResult");
                        if (old) old.remove();
                        camTab.appendChild(resultDiv);

                        function saveCamEditToAssets() {
                            var s = SB.shotById(shot && shot.id, shotIdx);
                            if (!s) return;
                            var stepImg = SB._currentStepImage(s);
                            if (stepImg) {
                                SB.assets.addEdit(stepImg, editUrl, "camera", cameraPrompt);
                            }
                        }

                        resultDiv.querySelector("#cameraApplyResult").addEventListener("click", function () {
                            var currentShot = SB.shotById(shot && shot.id, shotIdx);
                            if (currentShot) {
                                var step = currentShot._viewStep || 1;
                                var stepEntry = SB._mediaStep(currentShot, step);
                                stepEntry.edits.push({ url: stepEntry.imageUrl, type: "camera", prompt: cameraPrompt, ts: Date.now() });
                                stepEntry.imageUrl = editUrl;
                                SB.saveStoryboardShots(SB.state.storyboardShots);
                                saveCamEditToAssets();
                                var mainImg = overlay.querySelector("#shotMainImage");
                                if (mainImg) mainImg.src = SB.resolveImageUrl(editUrl);
                                resultDiv.remove();
                                SB.renderStoryboardPreview();
                            }
                        });
                        resultDiv.querySelector("#cameraAddNewShot").addEventListener("click", function () {
                            var currentShot = SB.shotById(shot && shot.id, shotIdx);
                            if (currentShot) {
                                var newShot = JSON.parse(JSON.stringify(currentShot));
                                newShot.media = { "1": { imageUrl: editUrl, videoUrl: null, edits: [] } };
                                newShot._viewStep = 1;
                                SB.state.storyboardShots.splice(SB._effShotIdx(currentShot, shotIdx) + 1, 0, newShot);
                                SB.saveStoryboardShots(SB.state.storyboardShots);
                                saveCamEditToAssets();
                                resultDiv.remove();
                                SB.renderStoryboardPreview();
                            }
                        });
                        resultDiv.querySelector("#cameraSaveGallery").addEventListener("click", function () {
                            saveCamEditToAssets();
                            if (statusEl) statusEl.textContent = "Saved to gallery!";
                        });
                        resultDiv.querySelector("#cameraDiscardResult").addEventListener("click", function () {
                            resultDiv.remove();
                        });

                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Done!";
                    } else {
                        if (editUrl) SB._autoSaveEditResult(editUrl, SB._effShotIdx(shot, shotIdx), "camera", cameraPrompt);
                        if (statusEl && statusEl.isConnected) statusEl.textContent = editUrl ? "Done (view closed)" : "No output found";
                    }
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error"; } catch (e) {}
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
            });
        });
    } catch (err) {
        console.error("Camera angle edit error:", err);
        if (statusEl) statusEl.textContent = "Error: " + err.message;
        if (runBtn) runBtn.disabled = false;
    }
};

// A-Pose Reference Generator (characters only)
// ===========================================================================

// A-Pose Reference Generator (characters only)
// ===========================================================================

