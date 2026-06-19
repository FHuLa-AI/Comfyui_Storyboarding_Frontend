/**
 * training-tools.js – Training data generation, style transfer, translation.
 */
window.SB = window.SB || {};


// ---- LoRA Training Data batch generation ----

SB._showTrainingDataPanel = function (type, entity) {
    // Show a modal overlay for configuring training data generation
    var esc = SB.escapeHtml;
    var existing = document.getElementById("trainingDataModal");
    if (existing) existing.remove();

    var s = SB.loadSettings();
    var modal = document.createElement("div");
    modal.id = "trainingDataModal";
    modal.className = "training-modal-overlay";
    modal.innerHTML =
        '<div class="training-modal">' +
            '<div class="training-modal-header">' +
                '<h3>Generate Training Data: ' + esc(entity.name) + '</h3>' +
                '<button class="btn btn-ghost btn-small training-close-btn" id="trainingClose">&times;</button>' +
            '</div>' +
            '<div class="training-modal-body">' +
                '<div class="training-field">' +
                    '<label>Number of images</label>' +
                    '<input type="number" id="trainingCount" value="20" min="1" max="200" class="training-input" />' +
                '</div>' +
                '<div class="training-field">' +
                    '<label>Trigger word <span class="edit-hint">(prepended to all captions)</span></label>' +
                    '<input type="text" id="trainingTrigger" value="' + esc(entity.tag || entity.name) + '" placeholder="e.g. sks_character" class="training-input" />' +
                '</div>' +
                '<div class="training-field">' +
                    '<label>Variation axes</label>' +
                    '<div class="training-axes">' +
                        '<label><input type="checkbox" class="training-axis" data-axis="compositions" checked /> Compositions</label>' +
                        '<label><input type="checkbox" class="training-axis" data-axis="angles" checked /> Camera Angles</label>' +
                        '<label><input type="checkbox" class="training-axis" data-axis="styles" checked /> Styles</label>' +
                        '<label><input type="checkbox" class="training-axis" data-axis="actions" /> Actions</label>' +
                        '<label><input type="checkbox" class="training-axis" data-axis="locations" /> Locations</label>' +
                    '</div>' +
                '</div>' +
                '<div class="training-field">' +
                    '<label>Fixed seed <span class="edit-hint">(leave -1 for random per image)</span></label>' +
                    '<input type="number" id="trainingSeed" value="-1" class="training-input" />' +
                '</div>' +
                '<div class="training-field">' +
                    '<label>Caption template <span class="edit-hint">(use {style}, {comp}, {angle}, {action}, {location})</span></label>' +
                    '<input type="text" id="trainingCaption" value="{style}, {comp} composition, {angle} angle" class="training-input" placeholder="caption template" />' +
                '</div>' +
            '</div>' +
            '<div class="training-modal-footer">' +
                '<div class="training-progress" id="trainingProgress" style="display:none;">' +
                    '<div class="shot-video-progress-track"><div class="shot-video-progress-fill" id="trainingFill"></div></div>' +
                    '<span id="trainingPct">0 / 0</span>' +
                '</div>' +
                '<div class="training-results" id="trainingResults" style="display:none;">' +
                    '<div class="training-results-grid" id="trainingGrid"></div>' +
                '</div>' +
                '<div class="training-actions">' +
                    '<button class="btn btn-primary" id="trainingGenerate">' + SB.icon("play", 14) + ' Generate Batch</button>' +
                    '<button class="btn btn-ghost" id="trainingExport" disabled>' + SB.icon("download", 14) + ' Export ZIP</button>' +
                    '<button class="btn btn-ghost" id="trainingCancel">Cancel</button>' +
                '</div>' +
            '</div>' +
        '</div>';

    document.body.appendChild(modal);

    // Close handlers
    modal.querySelector("#trainingClose").addEventListener("click", function () { modal.remove(); });
    modal.querySelector("#trainingCancel").addEventListener("click", function () { modal.remove(); });
    modal.addEventListener("click", function (e) { if (e.target === modal) modal.remove(); });

    // Generate handler
    modal.querySelector("#trainingGenerate").addEventListener("click", function () {
        SB._runTrainingBatch(type, entity, modal);
    });

    // Export handler
    modal.querySelector("#trainingExport").addEventListener("click", function () {
        SB._exportTrainingData(entity, modal);
    });
};

/**
 * Render the training-data UI INLINE into a container (the char-ref Training
 * tab) instead of a modal. Reuses _runTrainingBatch / _exportTrainingData,
 * which query their controls within the passed root element.
 */
SB._renderTrainingInline = function (container, type, entity) {
    if (!container || !entity) return;
    var esc = SB.escapeHtml;
    container.innerHTML =
        '<div style="display:flex;flex-direction:column;height:100%;min-height:0;">' +
            '<div style="display:flex;align-items:center;gap:0.5rem;padding:0.5rem 0.6rem;">' +
                '<span style="font-weight:600;">Training Data — ' + esc(entity.name) + '</span>' +
            '</div>' +
            '<div class="training-modal-body" style="flex:1;min-height:0;overflow-y:auto;padding:0 0.6rem;">' +
                '<div class="training-field">' +
                    '<label>Number of images</label>' +
                    '<input type="number" id="trainingCount" value="20" min="1" max="200" class="training-input" />' +
                '</div>' +
                '<div class="training-field">' +
                    '<label>Trigger word <span class="edit-hint">(prepended to all captions)</span></label>' +
                    '<input type="text" id="trainingTrigger" value="' + esc(entity.tag || entity.name) + '" placeholder="e.g. sks_character" class="training-input" />' +
                '</div>' +
                '<div class="training-field">' +
                    '<label>Variation axes</label>' +
                    '<div class="training-axes">' +
                        '<label><input type="checkbox" class="training-axis" data-axis="compositions" checked /> Compositions</label>' +
                        '<label><input type="checkbox" class="training-axis" data-axis="angles" checked /> Camera Angles</label>' +
                        '<label><input type="checkbox" class="training-axis" data-axis="styles" checked /> Styles</label>' +
                        '<label><input type="checkbox" class="training-axis" data-axis="actions" /> Actions</label>' +
                        '<label><input type="checkbox" class="training-axis" data-axis="locations" /> Locations</label>' +
                    '</div>' +
                '</div>' +
                '<div class="training-field">' +
                    '<label>Fixed seed <span class="edit-hint">(leave -1 for random per image)</span></label>' +
                    '<input type="number" id="trainingSeed" value="-1" class="training-input" />' +
                '</div>' +
                '<div class="training-field">' +
                    '<label>Caption template <span class="edit-hint">(use {style}, {comp}, {angle}, {action}, {location})</span></label>' +
                    '<input type="text" id="trainingCaption" value="{style}, {comp} composition, {angle} angle" class="training-input" placeholder="caption template" />' +
                '</div>' +
                '<div class="training-progress" id="trainingProgress" style="display:none;">' +
                    '<div class="shot-video-progress-track"><div class="shot-video-progress-fill" id="trainingFill"></div></div>' +
                    '<span id="trainingPct">0 / 0</span>' +
                '</div>' +
                '<div class="training-results" id="trainingResults" style="display:none;">' +
                    '<div class="training-results-grid" id="trainingGrid"></div>' +
                '</div>' +
            '</div>' +
            '<div class="training-actions" style="padding:0.5rem 0.6rem;display:flex;gap:0.4rem;flex-wrap:wrap;">' +
                '<button class="btn btn-primary btn-small" id="trainingGenerate">' + SB.icon("play", 14) + ' Generate Batch</button>' +
                '<button class="btn btn-ghost btn-small" id="trainingExport" disabled>' + SB.icon("download", 14) + ' Export ZIP</button>' +
            '</div>' +
        '</div>';

    container.querySelector("#trainingGenerate").addEventListener("click", function () {
        SB._runTrainingBatch(type, entity, container);
    });
    container.querySelector("#trainingExport").addEventListener("click", function () {
        SB._exportTrainingData(entity, container);
    });
};

SB._runTrainingBatch = async function (type, entity, modal) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var count = parseInt(modal.querySelector("#trainingCount").value, 10) || 20;
    var fixedSeed = parseInt(modal.querySelector("#trainingSeed").value, 10);
    var captionTemplate = modal.querySelector("#trainingCaption").value || "{style}";

    // Get enabled variation axes
    var axes = {};
    modal.querySelectorAll(".training-axis").forEach(function (cb) {
        axes[cb.dataset.axis] = cb.checked;
    });

    var genBtn = modal.querySelector("#trainingGenerate");
    var exportBtn = modal.querySelector("#trainingExport");
    var progressEl = modal.querySelector("#trainingProgress");
    var pctEl = modal.querySelector("#trainingPct");
    var fillEl = modal.querySelector("#trainingFill");
    var resultsEl = modal.querySelector("#trainingResults");
    var gridEl = modal.querySelector("#trainingGrid");

    genBtn.disabled = true;
    genBtn.textContent = "Generating...";
    progressEl.style.display = "";
    resultsEl.style.display = "";
    gridEl.innerHTML = "";

    // Load entity libraries for path building
    var libs = {
        styles: SB.loadEntities("styles"),
        characters: SB.loadEntities("characters"),
        locations: SB.loadEntities("locations"),
        actions: SB.loadEntities("actions"),
    };

    var s = SB.loadSettings();
    var compStr = s.compositions || "Full,portrait,negative,iso,diorama";
    var angStr = s.angles || "side,high,dutch,below,pov";
    var COMPOSITIONS = compStr.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    var ANGLES = angStr.split(",").map(function (s) { return s.trim(); }).filter(Boolean);

    function randPick(arr) { return arr.length ? arr[Math.floor(Math.random() * arr.length)] : null; }

    // Store results for export
    modal._trainingResults = [];
    var completed = 0;

    for (var i = 0; i < count; i++) {
        // Build variation for this image
        var selected = {};
        ["styles", "characters", "actions", "locations"].forEach(function (t) {
            var list = libs[t] || [];
            if (!list.length) { selected[t] = null; return; }
            if (t === type) { selected[t] = entity; return; }
            if (!axes[t]) { selected[t] = randPick(list); return; }
            selected[t] = randPick(list);
        });

        var selComp = axes.compositions ? randPick(COMPOSITIONS) : (COMPOSITIONS[0] || "Full");
        var selAngle = axes.angles ? randPick(ANGLES) : (ANGLES[0] || "side");

        // Resolve complete entity paths by random-walking childTags to leaves
        // Use nav path hints to avoid shared-child ambiguity
        function _navHint(t) {
            var np = (SB._entityNavPath && SB._entityNavPath[t]) || [];
            return np.length ? np.join(",") : undefined;
        }
        var resolvedChar = selected.characters ? SB._resolveEntityPath("characters", selected.characters, _navHint("characters")) : null;
        var resolvedAct  = selected.actions    ? SB._resolveEntityPath("actions", selected.actions, _navHint("actions")) : null;
        var resolvedLoc  = selected.locations  ? SB._resolveEntityPath("locations", selected.locations, _navHint("locations")) : null;

        // Build fully explicit path
        var pathParts = ["Styles"];
        var selStyle = selected.styles;
        pathParts.push(selStyle ? (selStyle.tag || "").trim() : "nostyle");
        pathParts.push(selComp);
        pathParts.push(selAngle);
        if (resolvedChar) resolvedChar.tags.forEach(function (t) { pathParts.push(t); });
        if (resolvedAct)  resolvedAct.tags.forEach(function (t) { pathParts.push(t); });
        if (resolvedLoc)  resolvedLoc.tags.forEach(function (t) { pathParts.push(t); });

        var combinedMapping = SB.buildCombinedMapping(libs);
        var checkpoint = (selStyle && selStyle.checkpoint || "").trim() || s.imgCheckpoint || null;

        var seed = (fixedSeed >= 0) ? fixedSeed : Math.floor(Math.random() * 2147483647);

        var params = {
            seed: seed,
            width: parseInt(s.imgWidth) || 768,
            height: parseInt(s.imgHeight) || 1360,
            mapping_styles: combinedMapping,
            image_lora_mapping: SB.buildImageLoraMapping(libs),
            lora_mapping: SB.buildWanLoraMapping(libs),
            path: pathParts.join("/"),
            positive_prompt: "",
            negative_prompt: "",
            checkpoint: checkpoint,
        };

        // Build caption from template
        var caption = captionTemplate
            .replace("{style}", selStyle ? selStyle.name : "")
            .replace("{comp}", selComp)
            .replace("{angle}", selAngle)
            .replace("{action}", selected.actions ? selected.actions.name : "")
            .replace("{location}", selected.locations ? selected.locations.name : "")
            .replace("{character}", selected.characters ? selected.characters.name : "")
            .trim();

        // Queue the generation
        try {
            var res = await fetch(apiBase + "/api/queue", {
                method: "POST",
                headers: SB.comfyHeaders(),
                body: JSON.stringify({ stage: "image_first", params: params }),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || "Queue failed");

            // Wait for completion
            SB._startGenTracking("Training " + (completed + 1) + "/" + count, { source: "entity" });
            var imgUrl = await new Promise(function (resolve, reject) {
                SB.jobs.start({
                    type: "training_" + i, comfyUrl: comfy,
                    clientId: data.client_id, promptId: data.prompt_id,
                    onProgress: function (job, info) {
                        if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                        SB._updateMiniPreviewProgress(info.percent || 0);
                        try {
                            pctEl.textContent = (completed) + " / " + count + " (" + info.percent + "%)";
                        } catch (e) {}
                    },
                    onComplete: function (job, result) {
                        SB._endGenTracking();
                        var outs = result.outputs || [];
                        resolve(outs.length ? outs[0] : null);
                    },
                    onError: function () { SB._endGenTracking(); resolve(null); },
                });
            });

            completed++;
            fillEl.style.width = Math.round((completed / count) * 100) + "%";
            pctEl.textContent = completed + " / " + count;

            if (imgUrl) {
                modal._trainingResults.push({
                    url: imgUrl,
                    caption: caption,
                    seed: seed,
                    path: pathParts.join("/"),
                });
                // Add thumbnail to grid
                var thumb = document.createElement("img");
                thumb.src = SB.resolveImageUrl(imgUrl);
                thumb.className = "training-thumb";
                thumb.title = caption;
                gridEl.appendChild(thumb);
            }
        } catch (e) {
            completed++;
            fillEl.style.width = Math.round((completed / count) * 100) + "%";
            pctEl.textContent = completed + " / " + count + " (error)";
            console.error("Training batch error:", e);
        }
    }

    genBtn.disabled = false;
    genBtn.textContent = SB.icon("play", 14) + " Generate More";
    if (modal._trainingResults.length) {
        exportBtn.disabled = false;
    }
    pctEl.textContent = "Done! " + modal._trainingResults.length + " / " + count + " images generated";
};

SB._exportTrainingData = async function (entity, modal) {
    var apiBase = SB.getApiBaseUrl();
    var comfy = SB.getComfyUrl();
    if (!apiBase) { alert("Configure backend API URL."); return; }

    var results = modal._trainingResults || [];
    if (!results.length) { alert("No images to export."); return; }

    var trigger = (modal.querySelector("#trainingTrigger").value || "").trim();

    var exportBtn = modal.querySelector("#trainingExport");
    exportBtn.disabled = true;
    exportBtn.textContent = "Exporting...";

    var images = results.map(function (r, i) {
        return {
            url: r.url,
            caption: r.caption,
            filename: entity.name.replace(/[^a-zA-Z0-9_-]/g, "_") + "_" + String(i + 1).padStart(4, "0"),
        };
    });

    try {
        var res = await fetch(apiBase + "/api/export/training-data", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({
                entity_name: entity.name,
                images: images,
                trigger_word: trigger,
            }),
        });

        if (!res.ok) {
            var errData = await res.json();
            throw new Error(errData.error || "Export failed");
        }

        // Download the ZIP
        var blob = await res.blob();
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = entity.name.replace(/[^a-zA-Z0-9_-]/g, "_") + "_training.zip";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        exportBtn.textContent = SB.icon("download", 14) + " Exported!";
        setTimeout(function () {
            exportBtn.disabled = false;
            exportBtn.textContent = SB.icon("download", 14) + " Export ZIP";
        }, 2000);
    } catch (e) {
        alert("Export error: " + e.message);
        exportBtn.disabled = false;
        exportBtn.textContent = SB.icon("download", 14) + " Export ZIP";
    }
};

// ---- Chinese prompt translation helper ----

SB._translateEditPrompt = async function (textarea, button) {
    var text = textarea.value.trim();
    if (!text) { alert("Enter an instruction first."); return; }

    var apiBase = SB.getApiBaseUrl();
    if (!apiBase) { alert("Configure backend API URL first."); return; }

    var origText = button.textContent;
    button.disabled = true;
    button.textContent = "Translating...";

    var s = SB.loadSettings();
    try {
        var res = await fetch(apiBase + "/api/edit/translate-zh", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                text: text,
                ollama_url: s.ollamaUrl || "http://127.0.0.1:11434",
                ollama_model: s.ollamaModel || "huihui_ai/qwen3-vl-abliterated:8b",
            }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Translation failed");
        textarea.value = data.translated;
        textarea.dataset.originalEn = text;
        button.textContent = "🇬🇧 → EN";
        button.title = "Switch back to English original";
        button._isZh = true;
        button.onclick = function () {
            if (button._isZh && textarea.dataset.originalEn) {
                textarea.value = textarea.dataset.originalEn;
                button.textContent = origText;
                button.title = "Translate to Chinese for better Qwen results";
                button._isZh = false;
            } else {
                SB._translateEditPrompt(textarea, button);
            }
        };
    } catch (e) {
        alert("Translation error: " + e.message);
        button.textContent = origText;
    }
    button.disabled = false;
};

// ---- Style Transfer execution ----

SB._runStyleTransfer = async function (shotIdx, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._bestImage(shot)) return;

    var panel = overlay.querySelector("#shotEditPanel");
    var instruction = (panel.querySelector("#editStyleInstruction").value || "").trim();
    if (!instruction) instruction = "Apply the artistic style from the reference image to this scene, preserving the original composition and subjects";

    // Get selected style reference
    var styleRadio = panel.querySelector('.edit-style-radio:checked');
    if (!styleRadio) { alert("Select a style reference image."); return; }
    var styleRefUrl = styleRadio.dataset.refUrl;

    var statusEl = panel.querySelector("#editStatus");
    var runBtn = panel.querySelector("#editRunStyle");
    runBtn.disabled = true;
    statusEl.textContent = "Queuing...";

    var imgUrl = SB._currentStepImage(shot);

    var body = {
        image_url: imgUrl,
        edit_instruction: instruction,
        reference_images: [styleRefUrl],
        seed: parseInt(panel.querySelector("#editSeedVal").value, 10) || SB._randomSeed(),
    };

    var headers = SB.comfyHeaders();

    try {
        var res = await fetch(apiBase + "/api/edit/instruct", {
            method: "POST", headers: headers, body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Style transfer queue failed");

        statusEl.textContent = "Transferring style...";

        var stylePromptId = data.prompt_id;
        var _stPreviewOvl = overlay.querySelector("#shotPreviewOverlay");
        var _stPreviewImg = overlay.querySelector("#shotPreviewImg");
        var _stPreviewLbl = overlay.querySelector("#shotPreviewLabel");
        SB._startGenTracking("Style transfer", { source: "entity" });
        await new Promise(function (resolve, reject) {
            SB.jobs.start({
                type: "edit_instruct", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: stylePromptId,
                meta: { editPrompt: "Style: " + instruction },
                onProgress: function (job, info) {
                    if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    SB._updateMiniPreviewProgress(info.percent || 0);
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Step " + info.step + "/" + info.totalSteps; } catch (e) {}
                    try {
                        if (_stPreviewOvl && _stPreviewOvl.isConnected) _stPreviewOvl.style.display = "";
                        if (_stPreviewLbl && _stPreviewLbl.isConnected) _stPreviewLbl.textContent = "Style transfer — step " + info.step + "/" + info.totalSteps;
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                    SB._updateMiniPreviewImage(pvData.url);
                    try {
                        if (_stPreviewOvl && _stPreviewOvl.isConnected) _stPreviewOvl.style.display = "";
                        if (_stPreviewImg && _stPreviewImg.isConnected) _stPreviewImg.src = pvData.url;
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (_stPreviewOvl && _stPreviewOvl.isConnected) _stPreviewOvl.style.display = "none"; } catch (e) {}
                    var editUrl = result.editUrl;
                    if (editUrl && overlay && overlay.isConnected) {
                        SB._showEditResult(panel, editUrl, shotIdx, overlay, "instruct", "Style: " + instruction);
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Done!";
                    } else if (statusEl && statusEl.isConnected) {
                        statusEl.textContent = editUrl ? "Done (view closed)" : "No output found";
                    }
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error!"; } catch (e) {}
                    try { if (runBtn && runBtn.isConnected) runBtn.disabled = false; } catch (e) {}
                    reject(new Error("Style transfer failed"));
                },
            });
        });
    } catch (e) {
        if (statusEl && statusEl.isConnected) statusEl.textContent = "Error: " + e.message;
        if (runBtn && runBtn.isConnected) runBtn.disabled = false;
    }
};

