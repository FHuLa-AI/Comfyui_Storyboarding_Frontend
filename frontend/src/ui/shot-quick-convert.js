/**
 * shot-quick-convert.js – Floating quick-convert outpaint UI on shot detail image.
 *
 * Adds a small expand button directly on the shot image. Clicking it reveals
 * aspect-ratio presets. Choosing one opens a canvas-based drag interface where
 * the user positions the original image within a red extended canvas, then
 * triggers outpaint in one click.
 */
window.SB = window.SB || {};

/**
 * Inject the quick-convert button into the shot detail image area.
 * Called from shot-detail.js after the overlay is built.
 */
SB._initQuickConvert = function (shotIdx, overlay) {
    var imageArea = overlay.querySelector("#shotImageArea");
    if (!imageArea) return;

    // Don't double-init
    if (imageArea.querySelector(".qc-trigger")) return;

    var btn = document.createElement("button");
    btn.className = "qc-trigger";
    btn.title = "Quick convert aspect ratio";
    btn.innerHTML = SB.icon("layout", 15);
    imageArea.appendChild(btn);

    btn.addEventListener("click", function (e) {
        e.stopPropagation();
        SB._showQuickConvertPicker(shotIdx, overlay);
    });
};

/**
 * Show the floating preset picker (16:9 / 9:16 / 1:1).
 */
SB._showQuickConvertPicker = function (shotIdx, overlay) {
    var imageArea = overlay.querySelector("#shotImageArea");
    if (!imageArea) return;

    // Remove existing picker/canvas if any
    SB._closeQuickConvert(overlay);

    var mainImg = overlay.querySelector("#shotMainImage");
    var natW = (mainImg && mainImg.naturalWidth) || 768;
    var natH = (mainImg && mainImg.naturalHeight) || 1360;
    var ratio = natW / natH;

    var picker = document.createElement("div");
    picker.className = "qc-picker";

    // Build presets based on current aspect ratio
    var MAX_W = 1920, MAX_H = 1080;
    function _presetDims(r) {
        var w, h;
        if (r >= 1) { w = MAX_W; h = Math.round(MAX_W / r); if (h > MAX_H) { h = MAX_H; w = Math.round(MAX_H * r); } }
        else { h = MAX_H; w = Math.round(MAX_H * r); if (w > MAX_W) { w = MAX_W; h = Math.round(MAX_W / r); } }
        return w + "×" + h;
    }
    var presets = [];
    if (ratio < 0.8) {
        presets.push({ label: "16:9", desc: _presetDims(16/9) });
        presets.push({ label: "1:1",  desc: _presetDims(1) });
    } else if (ratio > 1.2) {
        presets.push({ label: "9:16", desc: _presetDims(9/16) });
        presets.push({ label: "1:1",  desc: _presetDims(1) });
    } else {
        presets.push({ label: "16:9", desc: _presetDims(16/9) });
        presets.push({ label: "9:16", desc: _presetDims(9/16) });
    }

    picker.innerHTML = '<div class="qc-picker-title">Convert ' + natW + '×' + natH + '</div>' +
        presets.map(function (p) {
            return '<button class="qc-preset-btn" data-preset="' + p.label + '">' +
                '<span class="qc-preset-ratio">' + p.label + '</span>' +
                '<span class="qc-preset-desc">' + p.desc + '</span>' +
            '</button>';
        }).join("") +
        '<button class="qc-close-btn">&times;</button>';

    imageArea.appendChild(picker);

    // Wire preset clicks
    picker.querySelectorAll(".qc-preset-btn").forEach(function (pbtn) {
        pbtn.addEventListener("click", function (e) {
            e.stopPropagation();
            var preset = pbtn.dataset.preset;
            picker.remove();
            SB._openQuickConvertCanvas(shotIdx, overlay, preset);
        });
    });

    picker.querySelector(".qc-close-btn").addEventListener("click", function (e) {
        e.stopPropagation();
        picker.remove();
    });
};

/**
 * Open the draggable canvas UI for positioning the image.
 */
SB._openQuickConvertCanvas = function (shotIdx, overlay, preset) {
    var imageArea = overlay.querySelector("#shotImageArea");
    var mainImg = overlay.querySelector("#shotMainImage");
    if (!imageArea || !mainImg) return;

    var natW = mainImg.naturalWidth || 768;
    var natH = mainImg.naturalHeight || 1360;

    // Maximum output canvas
    var MAX_W = 1920, MAX_H = 1080;

    // Determine target aspect ratio from preset
    var targetRatio;
    if (preset === "16:9") targetRatio = 16 / 9;
    else if (preset === "9:16") targetRatio = 9 / 16;
    else targetRatio = 1;

    // Compute target dimensions fitting within MAX_W × MAX_H
    var targetW, targetH;
    if (targetRatio >= 1) {
        // Landscape or square: width-limited
        targetW = MAX_W;
        targetH = Math.round(MAX_W / targetRatio);
        if (targetH > MAX_H) { targetH = MAX_H; targetW = Math.round(MAX_H * targetRatio); }
    } else {
        // Portrait: height-limited
        targetH = MAX_H;
        targetW = Math.round(MAX_H * targetRatio);
        if (targetW > MAX_W) { targetW = MAX_W; targetH = Math.round(MAX_W / targetRatio); }
    }

    // Scale source image to fit within the target (maintaining its own aspect ratio)
    var srcRatio = natW / natH;
    var scaledW, scaledH;
    if (srcRatio > targetRatio) {
        // Source is wider than target → fit by width
        scaledW = targetW;
        scaledH = Math.round(targetW / srcRatio);
    } else {
        // Source is taller than target → fit by height
        scaledH = targetH;
        scaledW = Math.round(targetH * srcRatio);
    }

    // Extension amounts
    var extW = targetW - scaledW;
    var extH = targetH - scaledH;

    // Store scaled source dims for outpaint submission
    var _scaledSrcW = scaledW;
    var _scaledSrcH = scaledH;

    // Create the canvas overlay
    var wrap = document.createElement("div");
    wrap.className = "qc-canvas-wrap";

    // The canvas shows the target aspect ratio with the image draggable inside
    var canvasEl = document.createElement("canvas");
    canvasEl.className = "qc-canvas";
    wrap.appendChild(canvasEl);

    // Label
    var label = document.createElement("div");
    label.className = "qc-canvas-label";
    label.textContent = natW + "×" + natH + " → " + targetW + "×" + targetH;
    wrap.appendChild(label);

    // Controls bar
    var controls = document.createElement("div");
    controls.className = "qc-controls";
    controls.innerHTML =
        '<span class="qc-dims">' + targetW + '×' + targetH + '</span>' +
        '<button class="btn btn-primary btn-small qc-go-btn">' + SB.icon("play", 13) + ' Outpaint</button>' +
        '<button class="btn btn-ghost btn-small qc-cancel-btn">Cancel</button>';
    wrap.appendChild(controls);

    imageArea.appendChild(wrap);

    // Hide the real image while canvas is active
    mainImg.style.opacity = "0";

    // ── Canvas rendering state ──
    var ctx = canvasEl.getContext("2d");

    // Image position within the target canvas (in target-pixel coords)
    // Start centered
    var imgX = Math.floor(extW / 2);
    var imgY = Math.floor(extH / 2);

    // Load a copy of the source image for drawing
    var srcImg = new Image();
    srcImg.crossOrigin = "anonymous";
    srcImg.src = mainImg.src;

    function _sizeCanvas() {
        // Fit the canvas into the imageArea while maintaining target aspect ratio
        // Reserve 80px for label + controls below
        var areaRect = imageArea.getBoundingClientRect();
        var areaW = areaRect.width - 20;
        var areaH = areaRect.height - 80;
        var scale = Math.min(areaW / targetW, areaH / targetH, 1);
        canvasEl.style.width = Math.floor(targetW * scale) + "px";
        canvasEl.style.height = Math.floor(targetH * scale) + "px";
        // Set canvas resolution
        var dpr = window.devicePixelRatio || 1;
        canvasEl.width = Math.floor(targetW * scale * dpr);
        canvasEl.height = Math.floor(targetH * scale * dpr);
        ctx.scale(scale * dpr, scale * dpr);
    }

    function _draw() {
        _sizeCanvas();
        // Red fill for entire target
        ctx.fillStyle = "rgba(180, 30, 30, 0.85)";
        ctx.fillRect(0, 0, targetW, targetH);

        // Draw the source image at current position (scaled to fit)
        if (srcImg.complete && srcImg.naturalWidth) {
            ctx.drawImage(srcImg, imgX, imgY, _scaledSrcW, _scaledSrcH);
        }

        // Dashed border around the image position
        ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(imgX, imgY, _scaledSrcW, _scaledSrcH);
        ctx.setLineDash([]);

        // Dim arrows showing drag direction
        _drawDragHints(ctx);
    }

    function _drawDragHints(ctx) {
        ctx.save();
        ctx.fillStyle = "rgba(255,255,255,0.25)";
        ctx.font = "bold 28px system-ui";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        var cx = targetW / 2;
        var cy = targetH / 2;
        if (extW > 0) {
            // Horizontal arrows
            ctx.fillText("◂", 20, cy);
            ctx.fillText("▸", targetW - 20, cy);
        }
        if (extH > 0) {
            // Vertical arrows
            ctx.fillText("▴", cx, 20);
            ctx.fillText("▾", cx, targetH - 20);
        }
        ctx.restore();
    }

    srcImg.onload = _draw;
    if (srcImg.complete) _draw();

    // ── Drag handling ──
    var dragging = false;
    var dragStartX = 0, dragStartY = 0;
    var dragImgStartX = 0, dragImgStartY = 0;

    function _canvasToTarget(e) {
        var rect = canvasEl.getBoundingClientRect();
        var scaleX = targetW / rect.width;
        var scaleY = targetH / rect.height;
        return {
            x: (e.clientX - rect.left) * scaleX,
            y: (e.clientY - rect.top) * scaleY,
        };
    }

    canvasEl.addEventListener("mousedown", function (e) {
        e.preventDefault();
        var pt = _canvasToTarget(e);
        dragging = true;
        dragStartX = pt.x;
        dragStartY = pt.y;
        dragImgStartX = imgX;
        dragImgStartY = imgY;
        canvasEl.style.cursor = "grabbing";
    });

    canvasEl.addEventListener("mousemove", function (e) {
        if (!dragging) {
            canvasEl.style.cursor = "grab";
            return;
        }
        var pt = _canvasToTarget(e);
        var dx = pt.x - dragStartX;
        var dy = pt.y - dragStartY;

        // Clamp so image stays within the target canvas
        imgX = Math.max(0, Math.min(extW, dragImgStartX + dx));
        imgY = Math.max(0, Math.min(extH, dragImgStartY + dy));

        _draw();
    });

    function _endDrag() {
        dragging = false;
        canvasEl.style.cursor = "grab";
    }
    canvasEl.addEventListener("mouseup", _endDrag);
    canvasEl.addEventListener("mouseleave", _endDrag);

    // Touch support
    canvasEl.addEventListener("touchstart", function (e) {
        if (e.touches.length !== 1) return;
        e.preventDefault();
        var touch = e.touches[0];
        var pt = _canvasToTarget(touch);
        dragging = true;
        dragStartX = pt.x;
        dragStartY = pt.y;
        dragImgStartX = imgX;
        dragImgStartY = imgY;
    }, { passive: false });

    canvasEl.addEventListener("touchmove", function (e) {
        if (!dragging || e.touches.length !== 1) return;
        e.preventDefault();
        var touch = e.touches[0];
        var pt = _canvasToTarget(touch);
        var dx = pt.x - dragStartX;
        var dy = pt.y - dragStartY;
        imgX = Math.max(0, Math.min(extW, dragImgStartX + dx));
        imgY = Math.max(0, Math.min(extH, dragImgStartY + dy));
        _draw();
    }, { passive: false });

    canvasEl.addEventListener("touchend", _endDrag);

    // ── Buttons ──
    controls.querySelector(".qc-cancel-btn").addEventListener("click", function () {
        SB._closeQuickConvert(overlay);
    });

    controls.querySelector(".qc-go-btn").addEventListener("click", function () {
        var extLeft = imgX;
        var extTop = imgY;
        var extRight = extW - imgX;
        var extBottom = extH - imgY;
        SB._runQuickConvertOutpaint(shotIdx, overlay, {
            extTop: extTop, extBottom: extBottom,
            extLeft: extLeft, extRight: extRight,
            scaledW: _scaledSrcW, scaledH: _scaledSrcH,
            targetW: targetW, targetH: targetH,
            fillColor: "#ff0000",
            instruction: "extend the scene naturally into the red",
        });
    });
};

/**
 * Close and clean up the quick-convert canvas.
 */
SB._closeQuickConvert = function (overlay) {
    var imageArea = overlay.querySelector("#shotImageArea");
    if (!imageArea) return;

    var picker = imageArea.querySelector(".qc-picker");
    if (picker) picker.remove();

    var wrap = imageArea.querySelector(".qc-canvas-wrap");
    if (wrap) wrap.remove();

    // Also remove old outpaint preview overlay from previous implementation
    var oldOverlay = imageArea.querySelector(".outpaint-preview-overlay");
    if (oldOverlay) oldOverlay.remove();

    var mainImg = overlay.querySelector("#shotMainImage");
    if (mainImg) mainImg.style.opacity = "";
};

/**
 * Run the outpaint directly from quick-convert state (no edit panel needed).
 */
SB._runQuickConvertOutpaint = async function (shotIdx, overlay, opts) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB._bestImage(shot)) return;

    var imageArea = overlay.querySelector("#shotImageArea");
    var goBtn = imageArea ? imageArea.querySelector(".qc-go-btn") : null;
    var label = imageArea ? imageArea.querySelector(".qc-canvas-label") : null;

    if (goBtn) { goBtn.disabled = true; goBtn.textContent = "Queuing…"; }

    // Track active generation for mini-preview overlay
    var shotLabel = (shot.name || shot.caption || "Shot " + (shotIdx + 1));
    SB._activeEntityGen = { type: "shot", entityId: "shot_" + shotIdx, shotIdx: shotIdx, jobId: null, percent: 0, previewUrl: null, label: shotLabel };

    // Get the current source image
    var imgUrl = SB._currentStepImage(shot);

    try {
        // Build expanded canvas
        var srcImg = new Image();
        srcImg.crossOrigin = "anonymous";
        var compositedDataUrl = await new Promise(function (resolve, reject) {
            srcImg.onload = function () {
                // Use scaled dimensions (fit to 1920x1080 target) instead of native
                var drawW = opts.scaledW || srcImg.naturalWidth;
                var drawH = opts.scaledH || srcImg.naturalHeight;
                var newW = opts.targetW || (drawW + opts.extLeft + opts.extRight);
                var newH = opts.targetH || (drawH + opts.extTop + opts.extBottom);

                var canvas = document.createElement("canvas");
                canvas.width = newW;
                canvas.height = newH;
                var ctx = canvas.getContext("2d");

                ctx.fillStyle = opts.fillColor;
                ctx.fillRect(0, 0, newW, newH);
                ctx.drawImage(srcImg, opts.extLeft, opts.extTop, drawW, drawH);

                resolve(canvas.toDataURL("image/png"));
            };
            srcImg.onerror = function () { reject(new Error("Failed to load source image")); };
            srcImg.src = SB.resolveImageUrl(imgUrl);
        });

        if (label) label.textContent = "Generating…";
        if (goBtn) goBtn.textContent = "Generating…";

        var body = {
            composited_image: compositedDataUrl,
            edit_instruction: opts.instruction,
            original_width: opts.scaledW || srcImg.naturalWidth,
            original_height: opts.scaledH || srcImg.naturalHeight,
            seed: SB._randomSeed(),
        };

        var headers = SB.comfyHeaders();

        var res = await fetch(apiBase + "/api/edit/outpaint", {
            method: "POST", headers: headers, body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Outpaint queue failed");

        // Close the canvas UI and restore image
        SB._closeQuickConvert(overlay);

        // Show the composited image directly on the main shot image
        var mainImg = overlay.querySelector("#shotMainImage");
        if (mainImg) mainImg.src = compositedDataUrl;

        // Show progress on the image preview overlay
        var prevOvl = overlay.querySelector("#shotPreviewOverlay");
        var prevImg = overlay.querySelector("#shotPreviewImg");
        var prevLbl = overlay.querySelector("#shotPreviewLabel");
        if (prevOvl) prevOvl.style.display = "";
        if (prevImg) prevImg.src = compositedDataUrl;
        if (prevLbl) prevLbl.textContent = "Outpaint input — waiting for preview…";

        SB._startGenTracking("Outpaint", { source: "shot", shotIdx: shotIdx });

        await new Promise(function (resolve) {
            SB.jobs.start({
                type: "edit_outpaint", shotIdx: shotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: data.prompt_id,
                meta: { editPrompt: opts.instruction },
                onProgress: function (job, info) {
                    try {
                        var pctText = info.percent != null ? (info.percent + "%") : ("step " + info.step + "/" + info.totalSteps);
                        if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                        if (prevLbl && prevLbl.isConnected) prevLbl.textContent = "Outpainting — " + pctText;
                        SB._updateMiniPreviewProgress(info.percent || 0, "Outpaint — " + pctText);
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    try {
                        if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                        if (prevOvl && prevOvl.isConnected) prevOvl.style.display = "";
                        if (prevImg && prevImg.isConnected) prevImg.src = pvData.url;
                        SB._updateMiniPreviewImage(pvData.url, true);
                    } catch (e) {}
                },
                onComplete: function (job, result) {
                    SB._endGenTracking();
                    try { if (prevOvl && prevOvl.isConnected) prevOvl.style.display = "none"; } catch (e) {}
                    var editUrl = result.editUrl;
                    if (editUrl && overlay && overlay.isConnected) {
                        SB._showEditResult(null, editUrl, shotIdx, overlay, "outpaint", opts.instruction, { inputImageUrl: compositedDataUrl, inputLabel: "Outpaint Input" });
                    } else if (editUrl) {
                        SB._autoSaveEditResult(editUrl, shotIdx, "outpaint", opts.instruction || "");
                    }
                    resolve();
                },
                onError: function () {
                    SB._endGenTracking();
                    try { if (prevOvl && prevOvl.isConnected) prevOvl.style.display = "none"; } catch (e) {}
                    alert("Outpaint failed. Check console.");
                    resolve();
                },
            });
        });

    } catch (err) {
        SB._endGenTracking();
        console.error("Quick-convert outpaint error:", err);
        alert("Error: " + err.message);
        SB._closeQuickConvert(overlay);
    }
};
