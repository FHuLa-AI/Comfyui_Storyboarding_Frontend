/**
 * shot-video.js — Video prompt generation, video generation, and transitions.
 */
window.SB = window.SB || {};

// ---- Preview Frame Animator ----
// Collects individual preview frames and loops through them client-side. There
// is no frame cap — the full streamed sequence is always previewable; memory is
// bounded by clearing each sampler step's burst before the next (see addFrame).
// Usage:
//   var anim = new SB.PreviewAnimator(imgElement, { fps: 12 });
//   // In onPreview:
//   anim.addFrame(blobUrl);
//   // On complete/error:
//   anim.destroy();

SB.PreviewAnimator = function (imgEl, opts) {
    opts = opts || {};
    this._img = imgEl;
    this._fps = opts.fps || 12;
    // There is no frame cap: the full streamed sequence is always previewable,
    // however long. Memory is bounded by per-burst clearing — each sampler step
    // re-streams the whole clip from frame 0 as a fast burst, and a gap larger
    // than _burstGapMs marks a new burst and clears the previous one (addFrame),
    // so the buffer only ever holds ~one clip's frames.
    this._burstGapMs = opts.burstGapMs || 250;
    this._frames = [];       // array of blob URLs
    this._frameIdx = 0;
    this._lastFrameAt = null;
    this._timer = null;
    this._running = false;
};

// Drop the buffered frames (between bursts) WITHOUT revoking their blob URLs.
// Preview frames are shared by multiple views (the inline panel + the floating
// mini-preview) and revoking a URL one view still shows would blank/break it.
// They're tiny and released on page reload, so we intentionally leak them.
SB.PreviewAnimator.prototype._clearFrames = function () {
    this._frames = [];
    this._frameIdx = 0;
};

SB.PreviewAnimator.prototype.addFrame = function (url) {
    if (!url) return;
    var now = (typeof performance !== "undefined" ? performance.now() : Date.now());
    // New burst = new sampler step re-rendering the clip from frame 0. Drop the
    // previous step's frames so we animate one complete sequence, not a sliding tail.
    if (this._lastFrameAt != null && (now - this._lastFrameAt) > this._burstGapMs) {
        this._clearFrames();
    }
    this._lastFrameAt = now;
    this._frames.push(url);
    // No frame cap: the per-step burst clear above already bounds the buffer to
    // one clip, so we always keep the full streamed sequence (whatever its
    // length) instead of truncating the very clip being previewed.
    // Show immediately if this is the first frame of a (re)started sequence
    if (this._frames.length === 1 && this._img) {
        this._img.src = url;
        this._frameIdx = 0;
    }
    // Start looping once we have ≥2 frames
    if (this._frames.length >= 2 && !this._running) {
        this._startLoop();
    }
};

SB.PreviewAnimator.prototype._startLoop = function () {
    if (this._running) return;
    this._running = true;
    var self = this;
    var interval = Math.round(1000 / this._fps);
    this._timer = setInterval(function () {
        if (!self._frames.length || !self._img) return;
        self._frameIdx = (self._frameIdx + 1) % self._frames.length;
        self._img.src = self._frames[self._frameIdx];
    }, interval);
};

SB.PreviewAnimator.prototype.stop = function () {
    this._running = false;
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
};

SB.PreviewAnimator.prototype.destroy = function () {
    this.stop();
    // Don't revoke — frames may still be referenced by another view (mini-preview
    // / inline panel sharing the same blob URLs). They leak until page reload.
    this._frames = [];
    this._frameIdx = 0;
    this._img = null;
};

SB.PreviewAnimator.prototype.frameCount = function () {
    return this._frames.length;
};

// ---- Video URL helper ----

SB.resolveVideoUrl = function (url) {
    if (!url) return "";
    if (url.startsWith("/view")) {
        // Proxy through backend to avoid CORS issues with ComfyUI
        var api = (SB.getApiBaseUrl() || "http://127.0.0.1:9000").replace(/\/+$/, "");
        return api + "/api/comfyui" + url;
    }
    return url;
};

// ---- Build video keywords from shot entities (input to Ollama) ----

SB._buildVideoKeywords = function (shot) {
    var parts = [];
    var libs = {
        styles: SB.loadEntities("styles"),
        characters: SB.loadEntities("characters"),
        locations: SB.loadEntities("locations"),
        actions: SB.loadEntities("actions"),
    };
    function find(list, id) { return list.find(function (e) { return e.id === id; }) || null; }

    var style     = find(libs.styles, shot.styleId);
    var character = find(libs.characters, shot.characterId);
    var location  = find(libs.locations, shot.locationId);
    var action    = find(libs.actions, shot.actionId);

    // Build keyword lines — desc2 for video/motion direction, desc1 as fallback
    if (style)     parts.push("Style: " + (style.desc2 || style.desc1 || style.name));
    if (character) parts.push("Character: " + (character.desc2 || character.desc1 || character.name));
    if (action)    parts.push("Action: " + (action.desc2 || action.desc1 || action.name));
    if (location)  parts.push("Location: " + (location.desc2 || location.desc1 || location.name));
    if (shot.notes) parts.push(shot.notes);

    return parts.filter(function (p) { return p.trim(); }).join("\n");
};

// ---- Also keep a flat version for transition video (direct prompt, no Ollama) ----

SB._buildVideoPrompt = function (shot) {
    var parts = [];
    var libs = {
        styles: SB.loadEntities("styles"),
        characters: SB.loadEntities("characters"),
        locations: SB.loadEntities("locations"),
        actions: SB.loadEntities("actions"),
    };
    function find(list, id) { return list.find(function (e) { return e.id === id; }) || null; }

    var style     = find(libs.styles, shot.styleId);
    var character = find(libs.characters, shot.characterId);
    var location  = find(libs.locations, shot.locationId);
    var action    = find(libs.actions, shot.actionId);

    if (style)     parts.push(style.desc2 || style.desc1 || "");
    if (character) parts.push(character.desc2 || character.desc1 || "");
    if (action)    parts.push(action.desc2 || action.desc1 || "");
    if (location)  parts.push(location.desc2 || location.desc1 || "");
    if (shot.notes) parts.push(shot.notes);

    return parts.filter(function (p) { return p.trim(); }).join(", ");
};

// ---- Step 1: Generate LTX prompt via Ollama ----

SB._generateVideoPrompt = async function (shotIdx, overlay) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    var shotBaseImg = SB._currentStepImage(shot);
    if (!shot || !shotBaseImg) { alert("Shot has no image."); return; }

    var bestImg = SB._bestImage(shot);

    var keywordsTA = overlay.querySelector("#shotVideoKeywords");
    var keywords = keywordsTA ? keywordsTA.value.trim() : "";
    if (!keywords) { alert("Enter keywords for the video prompt."); return; }

    var statusEl = overlay.querySelector("#shotVideoStatus");
    var genPromptBtn = overlay.querySelector('[data-action="generate-prompt"]');
    if (genPromptBtn) { genPromptBtn.disabled = true; genPromptBtn.textContent = "Queuing..."; }
    if (statusEl) statusEl.textContent = "";

    var vs = SB.loadSettings();

    try {
        var res = await fetch(apiBase + "/api/video/prompt", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({
                image_url: bestImg,
                keywords: keywords,
                ollama_url: vs.ollamaUrl || undefined,
                ollama_model: vs.ollamaModel || undefined,
                ollama_seed: vs.ollamaSeed || 0,
                ollama_temperature: vs.ollamaTemperature !== undefined ? vs.ollamaTemperature : 0.8,
                resize_width: vs.vidWidth || 1080,
                resize_height: vs.vidHeight || 1920,
            }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);

        var promptId = data.prompt_id;
        var clientId = data.client_id;
        var outputNode = data.output_node || "9";

        if (genPromptBtn) genPromptBtn.textContent = "Generating prompt...";
        if (statusEl) statusEl.textContent = "Ollama is thinking...";

        SB._startGenTracking("Video Prompt", { source: "shot", shotIdx: shotIdx });
        SB.jobs.start({
            type: "video_prompt", shotIdx: shotIdx, comfyUrl: comfy,
            clientId: clientId, promptId: promptId,
            meta: { outputNode: outputNode },
            onComplete: function (job, result) {
                SB._endGenTracking();
                var generatedText = result.text || null;
                // Fallback: try extracting from histData directly
                if (!generatedText && result.histData) {
                    generatedText = SB._extractPromptText(result.histData, promptId, outputNode);
                }

                if (generatedText) {
                    var currentShot = SB.state.storyboardShots[shotIdx];
                    if (currentShot) {
                        currentShot._videoKeywords = keywords;
                        currentShot._generatedVideoPrompt = generatedText;
                        SB.saveStoryboardShots(SB.state.storyboardShots);
                    }
                    try {
                        var genDiv = overlay.querySelector("#shotVideoGenerated");
                        var promptTA = overlay.querySelector("#shotVideoPromptText");
                        if (genDiv && promptTA && overlay.isConnected) {
                            promptTA.value = generatedText;
                            genDiv.style.display = "block";
                        }
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Prompt ready!";
                    } catch (e) {}
                } else {
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "No prompt text returned."; } catch (e) {}
                }
                try { if (genPromptBtn && genPromptBtn.isConnected) { genPromptBtn.disabled = false; genPromptBtn.textContent = "Generate Prompt"; } } catch (e) {}
            },
            onError: function () {
                SB._endGenTracking();
                try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error generating prompt."; } catch (e) {}
                try { if (genPromptBtn && genPromptBtn.isConnected) { genPromptBtn.disabled = false; genPromptBtn.textContent = "Generate Prompt"; } } catch (e) {}
            },
        });

    } catch (err) {
        console.error("Prompt generation error:", err);
        if (statusEl) statusEl.textContent = "Error: " + err.message;
        if (genPromptBtn) { genPromptBtn.disabled = false; genPromptBtn.textContent = "Generate Prompt"; }
    }
};

// ---- Extract generated text from ShowText|pysssss node output ----

SB._extractPromptText = function (histData, promptId, outputNode) {
    var raw = histData.raw || {};
    var entry = raw[promptId] || {};
    var outputs = entry.outputs || {};

    // ShowText|pysssss stores output under "text" key (array of strings)
    var nodeOut = outputs[outputNode] || {};
    var textArr = nodeOut.text || [];
    if (textArr.length) {
        return textArr.join("\n").trim();
    }

    // Fallback: check all nodes for any text output
    for (var nid in outputs) {
        var nout = outputs[nid];
        if (nout.text && nout.text.length) {
            return nout.text.join("\n").trim();
        }
    }

    return null;
};

// ---- Derive video output dimensions from a source image's aspect ratio ----
// Loads the image to read its natural size, then produces width/height that
// match its aspect ratio while fitting inside the configured target as a
// bounding box: the long/short output edges never exceed the configured
// long/short edges, so the user's hardware-based resolution cap is respected
// regardless of source orientation. Dimensions are snapped to a multiple of 32
// (video VAE requirement). Falls back to the configured dims if the image
// can't be measured.
SB._videoDimsFromImage = function (imgUrl, targetW, targetH) {
    targetW = targetW || 1080;
    targetH = targetH || 1920;
    return new Promise(function (resolve) {
        var fallback = { width: targetW, height: targetH };
        if (!imgUrl) { resolve(fallback); return; }
        var img = new Image();
        img.onload = function () {
            var nw = img.naturalWidth, nh = img.naturalHeight;
            if (!nw || !nh) { resolve(fallback); return; }
            var ar = nw / nh;
            // Treat the configured dims as a max long-edge / short-edge box,
            // independent of the config's own orientation.
            var maxLong = Math.max(targetW, targetH);
            var maxShort = Math.min(targetW, targetH);
            var w, h;
            if (ar >= 1) {
                // Landscape or square: width is the long edge
                w = maxLong; h = w / ar;
                if (h > maxShort) { h = maxShort; w = h * ar; }
            } else {
                // Portrait: height is the long edge
                h = maxLong; w = h * ar;
                if (w > maxShort) { w = maxShort; h = w / ar; }
            }
            function snap32(v) { return Math.max(32, Math.round(v / 32) * 32); }
            resolve({ width: snap32(w), height: snap32(h) });
        };
        img.onerror = function () { resolve(fallback); };
        try { img.src = SB.resolveImageUrl(imgUrl); }
        catch (e) { img.src = imgUrl; }
    });
};

// ---- Step 2: Generate video with the accepted prompt ----

SB._generateShotVideo = async function (shotIdx, overlay, promptText) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    var currentStepImg = SB._currentStepImage(shot);
    if (!shot || !currentStepImg) { alert("Shot has no image."); return; }

    // Use the current step's image for video generation (not _bestImage)
    var imgForVideo = currentStepImg;
    var vs = SB.loadSettings();

    // Disable video action buttons
    overlay.querySelectorAll(".shot-video-prompt-actions button, .shot-video-generated button").forEach(function (b) { b.disabled = true; });
    var statusEl = overlay.querySelector("#shotVideoStatus");
    if (statusEl) statusEl.textContent = "Queuing video...";

    try {
        console.log("[panels/video] Starting video generation for shot", shotIdx);
        console.log("[panels/video] POST /api/video/single", { image: imgForVideo, prompt: promptText.substring(0, 80) });

        // Match the video's aspect ratio to the source image
        var dims = await SB._videoDimsFromImage(imgForVideo, vs.vidWidth, vs.vidHeight);
        if (statusEl) statusEl.textContent = "Queuing video... " + dims.width + "×" + dims.height;

        var res = await fetch(apiBase + "/api/video/single", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({
                image_url: imgForVideo,
                positive_prompt: promptText,
                seed: (vs.vidSeed && vs.vidSeed > 0) ? vs.vidSeed : SB._randomSeed(),
                width: dims.width,
                height: dims.height,
                length: vs.vidLength,
                cfg: vs.vidCfg,
                frame_rate: vs.vidFrameRate,
                ltx_model: vs.vidLtxModel || undefined,
            }),
        });
        var data = await res.json();
        console.log("[panels/video] Response:", res.status, data);
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);

        var promptId = data.prompt_id;
        var clientId = data.client_id;

        if (statusEl) statusEl.textContent = "Queued";

        var _currentPass = "";
        var _totalProgress = 0;
        var _previewAnimator = null;

        // Live DOM query helper — always finds current elements even after re-render
        function $live(sel) { return document.querySelector(sel); }

        // Ensure preview <img> exists and return animator.
        // Detects stale (detached) elements after overlay re-renders and reconnects.
        function _getAnimator() {
            if (_previewAnimator) {
                // Check if the animator's target element is still in the live DOM
                if (_previewAnimator._img && _previewAnimator._img.isConnected) {
                    return _previewAnimator;
                }
                // Element was detached (overlay re-rendered) — keep frames, retarget
                var oldFrames = _previewAnimator._frames.slice();
                var wasRunning = _previewAnimator._running;
                _previewAnimator.stop();  // stop but don't destroy (preserve blob URLs)
                _previewAnimator = null;
                // Fall through to create new animator, then restore frames
                var pc = $live("#shotVideoPreview");
                if (!pc) return null;
                pc.style.display = "";
                var pvEl = pc.querySelector("#shotVideoPreviewImg");
                if (!pvEl || pvEl.tagName !== "IMG") {
                    pc.innerHTML = '<img id="shotVideoPreviewImg" alt="Preview" style="width:100%;height:100%;object-fit:contain;" />';
                    pvEl = pc.querySelector("#shotVideoPreviewImg");
                }
                _previewAnimator = new SB.PreviewAnimator(pvEl, { fps: 12 });
                // Restore collected frames
                _previewAnimator._frames = oldFrames;
                if (oldFrames.length >= 1) pvEl.src = oldFrames[oldFrames.length - 1];
                if (oldFrames.length >= 2) _previewAnimator._startLoop();
                return _previewAnimator;
            }
            var pc = $live("#shotVideoPreview");
            if (!pc) return null;
            pc.style.display = "";
            var pvEl = pc.querySelector("#shotVideoPreviewImg");
            if (!pvEl || pvEl.tagName !== "IMG") {
                pc.innerHTML = '<img id="shotVideoPreviewImg" alt="Preview" style="width:100%;height:100%;object-fit:contain;" />';
                pvEl = pc.querySelector("#shotVideoPreviewImg");
            }
            _previewAnimator = new SB.PreviewAnimator(pvEl, { fps: 12 });
            return _previewAnimator;
        }

        SB._startGenTracking("Video", { source: "shot", shotIdx: shotIdx });
        SB.jobs.start({
            type: "video", shotIdx: shotIdx, comfyUrl: comfy,
            clientId: clientId, promptId: promptId,
            meta: { videoPrompt: promptText },
            onNode: function (job, info) {
                var node = String(info.node);
                console.log("[panels/video] onNode:", node);
                if (node === "172") _currentPass = "Sampling";
                else if (node === "126") { _currentPass = "Decoding video"; _totalProgress = 90; }
                else if (node === "127") _currentPass = "Decoding audio";
                else if (node === "209") { _currentPass = "RTX upscaling"; _totalProgress = 95; }
                else if (node === "122" || node === "75") { _currentPass = "Saving video"; _totalProgress = 98; }
                try { var el = $live("#shotVideoProgressLabel"); if (el) el.textContent = _currentPass; } catch (e) {}
            },
            onProgress: function (job, info) {
                if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                SB._updateMiniPreviewProgress(info.percent || 0);
                var stepPct = info.totalSteps > 0 ? (info.step / info.totalSteps) * 100 : info.percent || 0;
                var combinedPct = Math.round((stepPct / 100) * 90);
                if (_totalProgress > combinedPct) combinedPct = _totalProgress;
                job.percent = combinedPct;
                job.status = _currentPass + " " + combinedPct + "%";
                try {
                    var bar = $live("#shotVideoProgress"); if (bar) bar.style.display = "";
                    var fill = $live("#shotVideoProgressFill"); if (fill) fill.style.width = combinedPct + "%";
                    var pct = $live("#shotVideoProgressPct"); if (pct) pct.textContent = combinedPct + "%";
                    var lbl = $live("#shotVideoProgressLabel"); if (lbl) lbl.textContent = _currentPass + " — step " + info.step + "/" + info.totalSteps;
                    var st = $live("#shotVideoStatus"); if (st) st.textContent = combinedPct + "%";
                } catch (e) {}
            },
            onPreview: function (job, pvData) {
                if (!pvData || !pvData.url) return;
                job.previewUrl = pvData.url;
                if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                SB._updateMiniPreviewImage(pvData.url, true);
                var data = pvData;
                // Animated GIF/WebP from VHS executed events — show directly (already loops)
                if (data.fromNode) {
                    try {
                        var pc = $live("#shotVideoPreview");
                        if (!pc) return;
                        pc.style.display = "";
                        // Stop frame animator if running — VHS preview replaces it
                        if (_previewAnimator) { _previewAnimator.stop(); }
                        var pvEl = pc.querySelector("#shotVideoPreviewImg");
                        if (!pvEl || pvEl.tagName !== "IMG") {
                            pc.innerHTML = '<img id="shotVideoPreviewImg" alt="Preview" style="width:100%;height:100%;object-fit:contain;" />';
                            pvEl = pc.querySelector("#shotVideoPreviewImg");
                        }
                        pvEl.src = data.url;
                    } catch (e) {}
                    return;
                }
                // Binary sampler frames — collect and loop
                var anim = _getAnimator();
                if (anim) anim.addFrame(data.url);
            },
            onComplete: function (job, result) {
                SB._endGenTracking();
                console.log("[panels/video] onComplete, result:", result);
                if (_previewAnimator) { _previewAnimator.destroy(); _previewAnimator = null; }
                var videoUrl = result.videoUrl;
                if (videoUrl) {
                    var currentShot = SB.state.storyboardShots[shotIdx];
                    if (currentShot) {
                        // Save video to the current step's media entry
                        var step = currentShot._viewStep || 1;
                        var stepEntry = SB._mediaStep(currentShot, step);
                        stepEntry.videoUrl = videoUrl;
                        SB.saveStoryboardShots(SB.state.storyboardShots);

                        // Save to unified asset registry
                        var stepImg = stepEntry.imageUrl || SB._currentStepImage(currentShot);
                        SB.assets.addVideo(stepImg, videoUrl, currentShot._generatedVideoPrompt || "");
                    }
                }
                if (SB.state.activeFeature === "storyboard") {
                    try { var oldOvl = document.getElementById("shotDetailOverlay"); if (oldOvl) oldOvl.remove(); } catch (e) {}
                    SB.renderStoryboardPreview();
                    SB._showShotDetail(shotIdx);
                }
            },
            onError: function () {
                SB._endGenTracking();
                if (_previewAnimator) { _previewAnimator.destroy(); _previewAnimator = null; }
            },
        });

    } catch (err) {
        console.error("Video generation error:", err);
        alert("Video generation error: " + err.message);
        overlay.querySelectorAll(".shot-video-prompt-actions button, .shot-video-generated button").forEach(function (b) { b.disabled = false; });
        if (statusEl) statusEl.textContent = "Error: " + err.message;
    }
};

// ---- Show inline transition detail panel (prompt editor + generation) ----

SB._showTransitionDetail = function (fromIdx, toIdx) {
    var existing = document.getElementById("transitionDetailPanel");
    if (existing) {
        // If same transition clicked again, just close it
        if (existing.dataset.fromIdx === String(fromIdx) && existing.dataset.toIdx === String(toIdx)) {
            existing.remove();
            return;
        }
        existing.remove();
    }

    var esc = SB.escapeHtml;
    var shotA = SB.state.storyboardShots[fromIdx];
    var shotB = SB.state.storyboardShots[toIdx];
    if (!shotA || !shotB) return;

    // Build default transition prompt from both shots
    var promptA = SB._buildVideoPrompt(shotA);
    var promptB = SB._buildVideoPrompt(shotB);
    var defaultPrompt = promptA + ", transitioning to, " + promptB;

    var transitionVideo = shotA.transitionVideoUrl;
    var vs = SB.loadSettings();

    var panel = document.createElement("div");
    panel.id = "transitionDetailPanel";
    panel.className = "transition-detail-panel";
    panel.dataset.fromIdx = fromIdx;
    panel.dataset.toIdx = toIdx;

    panel.innerHTML =
        '<div class="transition-detail-card">' +
            '<button class="transition-detail-close">&times;</button>' +
            '<div class="transition-detail-header">Transition: Shot ' + (fromIdx + 1) + ' → Shot ' + (toIdx + 1) + '</div>' +
            /* Thumbnails */
            '<div class="transition-detail-thumbs">' +
                '<div class="transition-thumb-wrap">' +
                    '<div class="transition-thumb-label">Shot ' + (fromIdx + 1) + '</div>' +
                    '<img src="' + esc(SB.resolveImageUrl(SB._bestImage(shotA))) + '" alt="Shot A" class="transition-thumb" />' +
                '</div>' +
                '<div class="transition-thumb-arrow">→</div>' +
                '<div class="transition-thumb-wrap">' +
                    '<div class="transition-thumb-label">Shot ' + (toIdx + 1) + '</div>' +
                    '<img src="' + esc(SB.resolveImageUrl(SB._bestImage(shotB))) + '" alt="Shot B" class="transition-thumb" />' +
                '</div>' +
            '</div>' +
            /* Existing video player if already generated */
            (transitionVideo
                ? '<div class="transition-video-player"><video src="' + esc(SB.resolveVideoUrl(transitionVideo)) + '" controls loop autoplay muted></video></div>'
                : '') +
            /* Video preview area (while generating) */
            '<div class="transition-gen-preview" id="transPreviewArea" style="display:none;">' +
                '<img id="transPreviewImg" alt="Preview" />' +
                '<div class="transition-gen-progress" id="transProgressWrap" style="display:none;">' +
                    '<div class="shot-video-progress-track"><div class="shot-video-progress-fill" id="transProgressFill"></div></div>' +
                    '<span id="transProgressPct"></span>' +
                '</div>' +
            '</div>' +
            /* Prompt editor */
            '<label class="shot-field-label">Transition Prompt</label>' +
            '<textarea id="transPromptText" rows="4" placeholder="Describe the transition from shot A to shot B...">' + esc(shotA._transitionPrompt || defaultPrompt) + '</textarea>' +
            '<div class="transition-actions">' +
                '<button class="btn btn-ghost btn-small" id="transResetPrompt">Reset Prompt</button>' +
                '<button class="btn btn-primary btn-small" id="transGenerate">' + (transitionVideo ? 'Regenerate Video' : 'Generate Video') + '</button>' +
                '<span class="shot-video-status" id="transStatus"></span>' +
            '</div>' +
        '</div>';

    var genPanel = SB.$("#generationPanel");
    genPanel.appendChild(panel);
    panel.scrollIntoView({ behavior: "smooth", block: "start" });

    // Close button
    panel.querySelector(".transition-detail-close").addEventListener("click", function () { panel.remove(); });

    // Reset prompt button
    panel.querySelector("#transResetPrompt").addEventListener("click", function () {
        panel.querySelector("#transPromptText").value = defaultPrompt;
    });

    // Generate button
    panel.querySelector("#transGenerate").addEventListener("click", function () {
        var prompt = panel.querySelector("#transPromptText").value.trim();
        if (!prompt) { alert("Please enter a transition prompt."); return; }
        shotA._transitionPrompt = prompt;
        SB.saveStoryboardShots(SB.state.storyboardShots);
        SB._generateTransitionVideo(fromIdx, toIdx, panel);
    });
};

// ---- Generate transition video between two shots (from arrow button) ----

// panel = the transitionDetailPanel element (passed from _showTransitionDetail)
SB._generateTransitionVideo = async function (fromIdx, toIdx, panel) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Please configure backend API and ComfyUI URL first."); return; }

    var shotA = SB.state.storyboardShots[fromIdx];
    var shotB = SB.state.storyboardShots[toIdx];
    if (!shotA || !shotB) return;
    if (!shotA.imageUrl || !shotB.imageUrl) {
        alert("Both shots need generated images before creating a transition video.");
        return;
    }

    var transitionPrompt = (panel && panel.querySelector && panel.querySelector("#transPromptText"))
        ? panel.querySelector("#transPromptText").value.trim()
        : (SB._buildVideoPrompt(shotA) + ", transitioning to, " + SB._buildVideoPrompt(shotB));

    var vs = SB.loadSettings();

    // Disable generate button, show status in panel
    var genBtn = panel && panel.querySelector ? panel.querySelector("#transGenerate") : null;
    var statusEl = panel && panel.querySelector ? panel.querySelector("#transStatus") : null;
    var previewArea = panel && panel.querySelector ? panel.querySelector("#transPreviewArea") : null;
    var previewImg = panel && panel.querySelector ? panel.querySelector("#transPreviewImg") : null;
    var progressFill = panel && panel.querySelector ? panel.querySelector("#transProgressFill") : null;
    var progressPct = panel && panel.querySelector ? panel.querySelector("#transProgressPct") : null;
    var progressWrap = panel && panel.querySelector ? panel.querySelector("#transProgressWrap") : null;
    if (genBtn) { genBtn.disabled = true; genBtn.textContent = "Queuing..."; }
    if (statusEl) statusEl.textContent = "";

    try {
        console.log("[panels/transition] Starting transition video", fromIdx, "→", toIdx);
        // Match the video's aspect ratio to the start image
        var dims = await SB._videoDimsFromImage(SB._bestImage(shotA), vs.vidWidth, vs.vidHeight);
        if (statusEl) statusEl.textContent = "Queuing " + dims.width + "×" + dims.height + "...";
        var res = await fetch(apiBase + "/api/video/transition", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({
                start_image_url: SB._bestImage(shotA),
                end_image_url: SB._bestImage(shotB),
                positive_prompt: transitionPrompt,
                seed: (vs.vidSeed && vs.vidSeed > 0) ? vs.vidSeed : SB._randomSeed(),
                width: dims.width,
                height: dims.height,
                length: vs.vidLength,
                steps: vs.vidSteps,
                cfg: vs.vidCfg,
                frame_rate: vs.vidFrameRate,
            }),
        });
        var data = await res.json();
        console.log("[panels/transition] Response:", res.status, data);
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);

        var promptId = data.prompt_id;
        var clientId = data.client_id;
        if (genBtn) genBtn.textContent = "Generating...";

        var _transAnimator = null;

        // Ensure transition preview <img> and return animator
        function _getTransAnimator() {
            if (_transAnimator) return _transAnimator;
            if (!previewArea || !previewArea.isConnected) return null;
            previewArea.style.display = "";
            if (!previewImg || !previewImg.isConnected || previewImg.tagName !== "IMG") return null;
            _transAnimator = new SB.PreviewAnimator(previewImg, { fps: 12 });
            return _transAnimator;
        }

        SB._startGenTracking("Transition", { source: "shot", shotIdx: fromIdx });
        SB.jobs.start({
            type: "transition", shotIdx: fromIdx, comfyUrl: comfy,
            clientId: clientId, promptId: promptId,
            meta: { toIdx: toIdx, transitionPrompt: transitionPrompt },
            onProgress: function (job, info) {
                if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                SB._updateMiniPreviewProgress(info.percent || 0);
                try {
                    if (progressWrap && progressWrap.isConnected) progressWrap.style.display = "";
                    if (progressFill && progressFill.isConnected) progressFill.style.width = info.percent + "%";
                    if (progressPct && progressPct.isConnected) progressPct.textContent = info.percent + "%";
                    if (genBtn && genBtn.isConnected) genBtn.textContent = info.percent + "%";
                } catch (e) {}
            },
            onPreview: function (job, pvData) {
                if (!pvData || !pvData.url) return;
                job.previewUrl = pvData.url;
                if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                SB._updateMiniPreviewImage(pvData.url, true);
                var d = pvData;
                // Animated GIF/WebP from VHS — show directly
                if (d.fromNode) {
                    try {
                        if (previewArea && previewArea.isConnected) previewArea.style.display = "";
                        if (_transAnimator) { _transAnimator.stop(); }
                        if (previewImg && previewImg.isConnected) previewImg.src = d.url;
                    } catch (e) {}
                    return;
                }
                // Binary sampler frames — collect and loop
                var anim = _getTransAnimator();
                if (anim) anim.addFrame(d.url);
            },
            onComplete: function (job, result) {
                SB._endGenTracking();
                console.log("[panels/transition] onComplete:", result);
                if (_transAnimator) { _transAnimator.destroy(); _transAnimator = null; }
                var videoUrl = result.videoUrl;
                if (videoUrl) {
                    var currentShotA = SB.state.storyboardShots[fromIdx];
                    if (currentShotA) {
                        currentShotA.transitionVideoUrl = videoUrl;
                        SB.saveStoryboardShots(SB.state.storyboardShots);
                    }
                    if (panel && panel.isConnected) {
                        var existingPlayer = panel.querySelector(".transition-video-player");
                        if (existingPlayer) existingPlayer.remove();
                        var playerDiv = document.createElement("div");
                        playerDiv.className = "transition-video-player";
                        playerDiv.innerHTML = '<video src="' + SB.escapeHtml(SB.resolveVideoUrl(videoUrl)) + '" controls loop autoplay muted></video>';
                        var textArea = panel.querySelector("label.shot-field-label");
                        if (textArea) panel.querySelector(".transition-detail-card").insertBefore(playerDiv, textArea);
                        if (previewArea) previewArea.style.display = "none";
                        if (progressWrap) progressWrap.style.display = "none";
                    }
                }
                if (genBtn && genBtn.isConnected) { genBtn.disabled = false; genBtn.textContent = "Regenerate Video"; }
                if (statusEl && statusEl.isConnected) statusEl.textContent = videoUrl ? "Done!" : "No output found";
                SB.renderStoryboardPreview();
            },
            onError: function () {
                SB._endGenTracking();
                if (_transAnimator) { _transAnimator.destroy(); _transAnimator = null; }
                if (genBtn && genBtn.isConnected) { genBtn.disabled = false; genBtn.textContent = "Regenerate Video"; }
                if (statusEl && statusEl.isConnected) statusEl.textContent = "Error";
            },
        });

    } catch (err) {
        console.error("Transition video error:", err);
        if (statusEl && statusEl.isConnected) statusEl.textContent = "Error: " + err.message;
        else alert("Transition video error: " + err.message);
        if (genBtn && genBtn.isConnected) { genBtn.disabled = false; genBtn.textContent = "Regenerate Video"; }
    }
};

// ---- Extract video URL from ComfyUI history (VHS_VideoCombine outputs) ----

SB._extractVideoUrl = function (histData, promptId) {
    var raw = histData.raw || {};
    var entry = raw[promptId] || {};
    var outputs = entry.outputs || {};

    console.log("[_extractVideoUrl] promptId:", promptId, "output node IDs:", Object.keys(outputs));

    // Helper: build /view URL from a file entry {filename, subfolder?, type?}
    function _viewUrl(f) {
        if (!f || !f.filename) return null;
        return "/view?filename=" + encodeURIComponent(f.filename) +
               "&subfolder=" + encodeURIComponent(f.subfolder || "") +
               "&type=" + (f.type || "output");
    }

    // Helper: extract first video URL from a node's output object
    // Checks all known key patterns: videos, gifs, video, images (with video ext),
    // and any array-valued key containing objects with a .filename that looks like video
    function _extractFromNode(nodeOut, nodeId) {
        if (!nodeOut || typeof nodeOut !== "object") return null;

        // Standard keys: videos, gifs (VHS_VideoCombine uses gifs)
        var vids = nodeOut.videos || nodeOut.gifs || nodeOut.video || [];
        if (!Array.isArray(vids)) vids = [vids];
        for (var vi = 0; vi < vids.length; vi++) {
            var url = _viewUrl(vids[vi]);
            if (url) { console.log("[_extractVideoUrl] Found video in node", nodeId, "key videos/gifs/video"); return url; }
        }

        // images key with video file extensions
        var imgs = nodeOut.images || [];
        if (!Array.isArray(imgs)) imgs = [imgs];
        for (var ii = 0; ii < imgs.length; ii++) {
            if (imgs[ii].filename && imgs[ii].filename.match(/\.(mp4|webm|avi|mov|mkv)$/i)) {
                console.log("[_extractVideoUrl] Found video in node", nodeId, "key images");
                return _viewUrl(imgs[ii]);
            }
        }

        // Scan all keys for any array containing {filename} entries with video extensions
        for (var key in nodeOut) {
            if (key === "videos" || key === "gifs" || key === "video" || key === "images") continue;
            var arr = nodeOut[key];
            if (!Array.isArray(arr)) continue;
            for (var ai = 0; ai < arr.length; ai++) {
                if (arr[ai] && arr[ai].filename && arr[ai].filename.match(/\.(mp4|webm|avi|mov|mkv)$/i)) {
                    console.log("[_extractVideoUrl] Found video in node", nodeId, "key", key);
                    return _viewUrl(arr[ai]);
                }
            }
        }

        return null;
    }

    // 1. Check known video output nodes first
    var videoNodes = ["75", "10", "video_output", "1387"];
    for (var i = 0; i < videoNodes.length; i++) {
        var nodeOut = outputs[videoNodes[i]];
        if (nodeOut) {
            console.log("[_extractVideoUrl] Node", videoNodes[i], "keys:", Object.keys(nodeOut));
            var found = _extractFromNode(nodeOut, videoNodes[i]);
            if (found) return found;
        }
    }

    // 2. Fallback: scan ALL nodes for any video output
    for (var nid in outputs) {
        var found2 = _extractFromNode(outputs[nid], nid);
        if (found2) return found2;
    }

    // 3. Last resort: generic outputs array from history route
    var outs = histData.outputs || [];
    if (outs.length) {
        // Check if any are video URLs
        for (var oi = 0; oi < outs.length; oi++) {
            if (typeof outs[oi] === "string" && outs[oi].match(/\.(mp4|webm|avi|mov|mkv)/i)) {
                console.log("[_extractVideoUrl] Found video in histData.outputs[" + oi + "]");
                return outs[oi];
            }
        }
    }

    console.warn("[_extractVideoUrl] No video found. Full outputs:", JSON.stringify(outputs).substring(0, 2000));
    return null;
};


