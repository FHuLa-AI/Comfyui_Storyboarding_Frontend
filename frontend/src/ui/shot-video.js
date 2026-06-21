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

// opts (all optional) lets the WAN engine reuse this same Ollama flow while
// targeting its own DOM elements / storage keys. Defaults map to the LTX path.
SB._generateVideoPrompt = async function (shotIdx, overlay, opts) {
    opts = opts || {};
    var keywordsSel  = opts.keywordsSel  || "#shotVideoKeywords";
    var statusSel    = opts.statusSel    || "#shotVideoStatus";
    var btnSel       = opts.btnSel       || '[data-action="generate-prompt"]';
    var promptSel    = opts.promptSel    || "#shotVideoPromptText";
    var generatedSel = ("generatedSel" in opts) ? opts.generatedSel : "#shotVideoGenerated";
    var storePromptKey = opts.storePromptKey || "_generatedVideoPrompt";
    var btnLabel = opts.btnLabel || "Generate Prompt";

    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    var shotBaseImg = SB._currentStepImage(shot);
    if (!shot || !shotBaseImg) { alert("Shot has no image."); return; }

    var bestImg = SB._bestImage(shot);

    var keywordsTA = overlay.querySelector(keywordsSel);
    var keywords = (opts.keywords != null) ? opts.keywords : (keywordsTA ? keywordsTA.value.trim() : "");
    if (!keywords) { alert("Enter keywords for the video prompt."); return; }

    var statusEl = opts.statusEl || overlay.querySelector(statusSel);
    var genPromptBtn = opts.btnEl || overlay.querySelector(btnSel);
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
                        currentShot[storePromptKey] = generatedText;
                        SB.saveStoryboardShots(SB.state.storyboardShots);
                    }
                    if (opts.onResult) { try { opts.onResult(generatedText); } catch (e) {} }
                    try {
                        var genDiv = generatedSel ? overlay.querySelector(generatedSel) : null;
                        var promptTA = opts.promptEl || overlay.querySelector(promptSel);
                        if (promptTA && overlay.isConnected) {
                            promptTA.value = generatedText;
                            if (genDiv) genDiv.style.display = "block";
                        }
                        if (statusEl && statusEl.isConnected) statusEl.textContent = "Prompt ready!";
                    } catch (e) {}
                } else {
                    try { if (statusEl && statusEl.isConnected) statusEl.textContent = "No prompt text returned."; } catch (e) {}
                }
                try { if (genPromptBtn && genPromptBtn.isConnected) { genPromptBtn.disabled = false; genPromptBtn.textContent = btnLabel; } } catch (e) {}
            },
            onError: function () {
                SB._endGenTracking();
                try { if (statusEl && statusEl.isConnected) statusEl.textContent = "Error generating prompt."; } catch (e) {}
                try { if (genPromptBtn && genPromptBtn.isConnected) { genPromptBtn.disabled = false; genPromptBtn.textContent = btnLabel; } } catch (e) {}
            },
        });

    } catch (err) {
        console.error("Prompt generation error:", err);
        if (statusEl) statusEl.textContent = "Error: " + err.message;
        if (genPromptBtn) { genPromptBtn.disabled = false; genPromptBtn.textContent = btnLabel; }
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

// ---- WAN single-shot video (wan_svi_segment workflow) ----

// Snap a frame count to the nearest valid 4n+1 value (WAN VAE stride 4),
// keeping it within sane bounds. Falls back to 81 for empty/invalid input.
SB._snapWanFrames = function (frames) {
    var f = parseInt(frames, 10);
    if (!f || f < 5) return 81;
    var n = Math.round((f - 1) / 4);
    if (n < 1) n = 1;
    return n * 4 + 1;
};

// Resolve a shot's entities into the BranchingWildcardNode inputs: a tag path,
// the combined mapping tree, and the high/low WAN lora mappings. Mirrors the
// path image generation builds (Styles/<style>/<comp>/<angle>/<chains>) so the
// wildcard tree-walk resolves correctly. Returns null fields when empty.
// opts (optional) lets a caller override the ACTION (pose) entity without
// mutating the shot — used by the SVI extend chain so each appended segment
// resolves its own pose LoRA. opts.actionId/opts.actionAncestors replace the
// shot's action; a null/absent opts.actionId falls back to the shot's pose.
SB._resolveShotWildcard = function (shot, opts) {
    opts = opts || {};
    var libs = {
        styles: SB.loadEntities("styles"),
        characters: SB.loadEntities("characters"),
        locations: SB.loadEntities("locations"),
        actions: SB.loadEntities("actions"),
    };
    function byId(list, id) { return id ? (list.find(function (e) { return e.id === id; }) || null) : null; }

    var usingActionOverride = (opts.actionId !== undefined && opts.actionId !== null);
    var actionId        = usingActionOverride ? opts.actionId : shot.actionId;
    var actionAncestors = usingActionOverride ? (opts.actionAncestors || undefined) : shot.actionAncestors;

    var style = byId(libs.styles, shot.styleId);
    var charE = byId(libs.characters, shot.characterId);
    var actE  = byId(libs.actions, actionId);
    var locE  = byId(libs.locations, shot.locationId);

    var resolvedChar = charE ? SB._resolveEntityPath("characters", charE, shot.characterAncestors || undefined) : null;
    var resolvedAct  = actE  ? SB._resolveEntityPath("actions",    actE,  actionAncestors || undefined) : null;
    var resolvedLoc  = locE  ? SB._resolveEntityPath("locations",  locE,  shot.locationAncestors  || undefined) : null;

    var s = SB.loadSettings();
    function listFrom(str, fallback) {
        return (str || fallback).split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    }
    var COMPOSITIONS = listFrom(s.compositions, "Full,portrait,negative,iso,diorama");
    var ANGLES       = listFrom(s.angles, "side,high,dutch,below,pov");
    function pick(arr) { return arr.length ? arr[Math.floor(Math.random() * arr.length)] : ""; }

    var pathParts = ["Styles", style ? (style.tag || "").trim() : "nostyle", pick(COMPOSITIONS), pick(ANGLES)];
    function pushTags(r) { if (r) r.tags.forEach(function (t) { if (t) pathParts.push(t); }); }
    pushTags(resolvedChar);
    pushTags(resolvedAct);
    pushTags(resolvedLoc);

    return {
        path: pathParts.filter(Boolean).join("/"),
        mapping: SB.buildCombinedMapping(libs),
        loraHigh: SB.buildWanLoraMapping(libs, "high"),
        loraLow: SB.buildWanLoraMapping(libs, "low"),
    };
};

// Build the POST body for /api/video/wan-svi-chain in SINGLE-shot mode.
// dims = { width, height } already capped/aspect-matched to the 1280x720 box.
// Pure function (no DOM / network) so it is unit-testable. Steps / CFG / models
// fall back to the workflow's authored defaults on the backend.
SB._buildWanSingleBody = function (imgUrl, prompt, frames, dims, vs, wildcard) {
    vs = vs || {};
    dims = dims || {};
    wildcard = wildcard || {};
    var body = {
        shot_image_urls: [imgUrl],
        segment_prompts: [prompt],
        single_shot_mode: "first_frame",
        segment_index: 0,
        seed: (vs.wanSeed != null ? vs.wanSeed : -1),
        length: SB._snapWanFrames(frames),
        width: dims.width,
        height: dims.height,
        frame_rate: vs.wanFrameRate,
        crf: vs.wanCrf,
        // BranchingWildcardNode inputs (per-tag high/low WAN LoRA resolution)
        wildcard_path: wildcard.path || "",
        wildcard_mapping: wildcard.mapping || "",
        lora_mapping_high: wildcard.loraHigh || "",
        lora_mapping_low: wildcard.loraLow || "",
    };
    if (vs.wanHighNoiseUnet) body.high_noise_unet = vs.wanHighNoiseUnet;
    if (vs.wanLowNoiseUnet) body.low_noise_unet = vs.wanLowNoiseUnet;
    return body;
};

// ---- WAN SVI extend: per-segment model (parentId tree) + body builder ----
//
// shot._sviSegments is a flat list of nodes forming a TREE via parentId. The
// base (root, parentId null) is the shot's first SVI clip; each append is a
// child. "Redo" forks a sibling, so a node can have several children (takes) —
// the ACTIVE chain is the root→leaf path ending at shot._sviActiveLeafId.

SB._sviUid = function () { return "sg_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6); };

SB._poseDesc2 = function (actions, actionId) {
    if (!actionId) return "";
    var a = (actions || []).find(function (e) { return e.id === actionId; });
    return a ? (a.desc2 || a.desc1 || a.name || "") : "";
};

SB._sviById = function (segs, id) {
    for (var i = 0; i < (segs || []).length; i++) if (segs[i].id === id) return segs[i];
    return null;
};
SB._sviChildren = function (segs, parentId) {
    return (segs || []).filter(function (s) { return s.parentId === parentId; });
};
SB._sviSiblings = function (segs, id) {
    var n = SB._sviById(segs, id);
    return n ? (segs || []).filter(function (s) { return s.parentId === n.parentId; }) : [];
};
SB._sviRoot = function (segs) {
    for (var i = 0; i < (segs || []).length; i++) if (segs[i].parentId == null) return segs[i];
    return (segs && segs[0]) || null;
};
// Root→leaf path ending at leafId (array of nodes, root first).
SB._sviActivePath = function (segs, leafId) {
    var path = [], node = SB._sviById(segs, leafId), guard = 0;
    while (node && guard++ < 1000) { path.unshift(node); node = node.parentId ? SB._sviById(segs, node.parentId) : null; }
    return path;
};
// Walk down (last child each step) from id to a node with no children.
SB._sviLeafOf = function (segs, id) {
    var node = SB._sviById(segs, id), guard = 0;
    while (node && guard++ < 1000) { var ch = SB._sviChildren(segs, node.id); if (!ch.length) break; node = ch[ch.length - 1]; }
    return node ? node.id : id;
};

function _sviNode(props) {
    return Object.assign({
        id: SB._sviUid(), parentId: null, base: false,
        poseActionId: null, poseAncestors: null, prompt: "", promptAuto: true,
        frames: 33, status: "pending", clipUrl: null, combinedUrl: null, latentUrl: null,
    }, props || {});
}

// Ensure shot._sviSegments is a parentId tree with a base root + active leaf.
// Seeds a root from the shot, and migrates a legacy flat array (no ids) into a
// linear chain. Idempotent — returns the segments array.
SB._ensureSviSegments = function (shot) {
    var segs = shot._sviSegments;
    if (!Array.isArray(segs) || !segs.length) {
        var root = _sviNode({
            parentId: null, base: true,
            poseActionId: shot.actionId || null, poseAncestors: shot.actionAncestors || null,
            prompt: shot._wanSviPrompt || SB._buildVideoPrompt(shot), promptAuto: false,
            frames: shot._wanSingleFrames || 81,
        });
        shot._sviSegments = [root];
        shot._sviActiveLeafId = root.id;
        return shot._sviSegments;
    }
    // Migrate a legacy flat array (nodes without id/parentId) into a linear chain.
    if (!segs[0].id) {
        var prevId = null;
        segs.forEach(function (s, i) {
            s.id = SB._sviUid();
            s.parentId = prevId;
            if (s.base === undefined) s.base = (i === 0);
            if (s.promptAuto === undefined) s.promptAuto = false;
            prevId = s.id;
        });
        shot._sviActiveLeafId = segs[segs.length - 1].id;
    }
    // Repair a missing/dangling active leaf.
    if (!shot._sviActiveLeafId || !SB._sviById(segs, shot._sviActiveLeafId)) {
        var root2 = SB._sviRoot(segs);
        shot._sviActiveLeafId = root2 ? SB._sviLeafOf(segs, root2.id) : null;
    }
    return segs;
};

// Append a new pose-swappable segment as a child of the active leaf, and make it
// the new active leaf. poseActionId/poseAncestors pick the pose; null inherits.
SB._addSviSegment = function (shot, poseActionId, poseAncestors) {
    var segs = SB._ensureSviSegments(shot);
    var parentId = shot._sviActiveLeafId || (SB._sviRoot(segs) || {}).id || null;
    var node = _sviNode({ parentId: parentId, base: false, poseActionId: poseActionId || null, poseAncestors: poseAncestors || null });
    segs.push(node);
    shot._sviActiveLeafId = node.id;
    return node;
};

// Redo/branch: fork a sibling of segId (same parent) seeded from its pose/prompt/
// frames, leaving the original (and its descendants) intact, and make the new
// take the active leaf. The base/root cannot be branched. Returns the new node.
SB._branchSviSegment = function (shot, segId) {
    var segs = SB._ensureSviSegments(shot);
    var orig = SB._sviById(segs, segId);
    if (!orig || orig.base || orig.parentId == null) return null;
    var node = _sviNode({
        parentId: orig.parentId, base: false,
        poseActionId: orig.poseActionId, poseAncestors: orig.poseAncestors,
        prompt: orig.prompt, promptAuto: orig.promptAuto, frames: orig.frames,
    });
    segs.push(node);
    shot._sviActiveLeafId = node.id;
    return node;
};

// Switch the active chain to run through nodeId (down to its deepest leaf).
SB._setActiveSviBranch = function (shot, nodeId) {
    var segs = SB._ensureSviSegments(shot);
    if (SB._sviById(segs, nodeId)) shot._sviActiveLeafId = SB._sviLeafOf(segs, nodeId);
    return shot._sviActiveLeafId;
};

// Pure builder for the /api/video/wan-svi-chain body for ONE extend segment.
// params: { imgUrl, prompt, frames, segmentIndex, dims, vs, wildcard, prev }
//   wildcard: { path, mapping, loraHigh, loraLow } — already resolved per segment
//   prev:     { latentUrl, videoUrl } — required when segmentIndex >= 1
// Mirrors _buildWanSingleBody, adding segment_index + prev_latent/prev_video.
SB._buildSviSegmentBody = function (params) {
    params = params || {};
    var dims = params.dims || {};
    var vs = params.vs || {};
    var wc = params.wildcard || {};
    var prev = params.prev || {};
    var segIdx = params.segmentIndex || 0;
    var body = {
        shot_image_urls: [params.imgUrl],
        segment_prompts: [params.prompt || ""],
        single_shot_mode: "first_frame",
        segment_index: segIdx,
        seed: (params.seed != null ? params.seed : (vs.wanSeed != null ? vs.wanSeed : -1)),
        length: SB._snapWanFrames(params.frames),
        width: dims.width,
        height: dims.height,
        frame_rate: vs.wanFrameRate,
        crf: vs.wanCrf,
        // Per-segment BranchingWildcardNode inputs (the swapped pose LoRA).
        wildcard_path: wc.path || "",
        wildcard_mapping: wc.mapping || "",
        lora_mapping_high: wc.loraHigh || "",
        lora_mapping_low: wc.loraLow || "",
    };
    if (segIdx >= 1) {
        // Continuity from the previous segment (re-uploaded to input/ by backend).
        body.prev_latent = prev.latentUrl || "";
        body.prev_video = prev.videoUrl || "";
    }
    if (vs.wanHighNoiseUnet) body.high_noise_unet = vs.wanHighNoiseUnet;
    if (vs.wanLowNoiseUnet) body.low_noise_unet = vs.wanLowNoiseUnet;
    return body;
};

// Generate a WAN single-shot video for the shot's current step image.
// Mirrors _generateShotVideo's preview/progress plumbing but posts to the
// wan-svi-chain endpoint (single segment) and tracks a "wan_svi" job.
SB._generateShotWanVideo = async function (shotIdx, overlay, promptText, frames) {
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    var currentStepImg = SB._currentStepImage(shot);
    if (!shot || !currentStepImg) { alert("Shot has no image."); return; }
    if (!promptText) { alert("Enter a video prompt."); return; }

    var vs = SB.loadSettings();
    var snapped = SB._snapWanFrames(frames);

    // Resolve the shot's entities into the wildcard inputs. An empty mapping
    // means there are no entities to resolve and the BranchingWildcardNode would
    // hard-error, so block before queuing.
    var wildcard = SB._resolveShotWildcard(shot);
    if (!wildcard.mapping || !wildcard.mapping.trim()) {
        alert("This shot has no style/character entities, so WAN LoRA resolution can't run. Add at least one entity first.");
        return;
    }

    // Persist the prompt + frame choice on the shot
    shot._wanSviPrompt = promptText;
    shot._wanSingleFrames = snapped;
    SB.saveStoryboardShots(SB.state.storyboardShots);

    overlay.querySelectorAll(".shot-video-wan button").forEach(function (b) { b.disabled = true; });
    var statusEl = overlay.querySelector("#shotWanStatus");
    if (statusEl) statusEl.textContent = "Queuing WAN video...";

    try {
        // Cap output to the 1280x720 box, matching the source aspect ratio
        // (above this the WAN graph OOMs on typical hardware).
        var dims = await SB._videoDimsFromImage(currentStepImg, 1280, 720);
        if (statusEl) statusEl.textContent = "Queuing WAN video... " + dims.width + "×" + dims.height;
        var body = SB._buildWanSingleBody(currentStepImg, promptText, snapped, dims, vs, wildcard);

        var res = await fetch(apiBase + "/api/video/wan-svi-chain", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);

        var promptId = data.prompt_id;
        var clientId = data.client_id;
        if (statusEl) statusEl.textContent = "Queued";

        var _previewAnimator = null;
        function $live(sel) { return document.querySelector(sel); }

        function _getAnimator() {
            if (_previewAnimator && _previewAnimator._img && _previewAnimator._img.isConnected) {
                return _previewAnimator;
            }
            if (_previewAnimator) {
                var oldFrames = _previewAnimator._frames.slice();
                _previewAnimator.stop();
                _previewAnimator = null;
                var pc0 = $live("#shotVideoPreview");
                if (!pc0) return null;
                pc0.style.display = "";
                var pv0 = pc0.querySelector("#shotVideoPreviewImg");
                if (!pv0 || pv0.tagName !== "IMG") {
                    pc0.innerHTML = '<img id="shotVideoPreviewImg" alt="Preview" style="width:100%;height:100%;object-fit:contain;" />';
                    pv0 = pc0.querySelector("#shotVideoPreviewImg");
                }
                _previewAnimator = new SB.PreviewAnimator(pv0, { fps: 12 });
                _previewAnimator._frames = oldFrames;
                if (oldFrames.length >= 1) pv0.src = oldFrames[oldFrames.length - 1];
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

        SB._startGenTracking("WAN Video", { source: "shot", shotIdx: shotIdx });
        SB.jobs.start({
            type: "wan_svi", shotIdx: shotIdx, comfyUrl: comfy,
            clientId: clientId, promptId: promptId,
            meta: { videoPrompt: promptText, singleShot: true },
            onProgress: function (job, info) {
                if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                SB._updateMiniPreviewProgress(info.percent || 0);
                var pct = info.totalSteps > 0 ? Math.round((info.step / info.totalSteps) * 100) : (info.percent || 0);
                job.percent = pct;
                try {
                    var bar = $live("#shotVideoProgress"); if (bar) bar.style.display = "";
                    var fill = $live("#shotVideoProgressFill"); if (fill) fill.style.width = pct + "%";
                    var pe = $live("#shotVideoProgressPct"); if (pe) pe.textContent = pct + "%";
                    var lbl = $live("#shotVideoProgressLabel");
                    if (lbl) lbl.textContent = "WAN — step " + info.step + "/" + info.totalSteps;
                    var st = $live("#shotWanStatus"); if (st) st.textContent = pct + "%";
                } catch (e) {}
            },
            onPreview: function (job, pvData) {
                if (!pvData || !pvData.url) return;
                job.previewUrl = pvData.url;
                if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                SB._updateMiniPreviewImage(pvData.url, true);
                var d = pvData;
                if (d.fromNode) {
                    try {
                        var pc = $live("#shotVideoPreview");
                        if (!pc) return;
                        pc.style.display = "";
                        if (_previewAnimator) { _previewAnimator.stop(); }
                        var pvEl = pc.querySelector("#shotVideoPreviewImg");
                        if (!pvEl || pvEl.tagName !== "IMG") {
                            pc.innerHTML = '<img id="shotVideoPreviewImg" alt="Preview" style="width:100%;height:100%;object-fit:contain;" />';
                            pvEl = pc.querySelector("#shotVideoPreviewImg");
                        }
                        pvEl.src = d.url;
                    } catch (e) {}
                    return;
                }
                var anim = _getAnimator();
                if (anim) anim.addFrame(d.url);
            },
            onComplete: function (job, result) {
                SB._endGenTracking();
                if (_previewAnimator) { _previewAnimator.destroy(); _previewAnimator = null; }
                var videoUrl = result.videoUrl;
                if (videoUrl) {
                    var currentShot = SB.state.storyboardShots[shotIdx];
                    if (currentShot) {
                        var step = currentShot._viewStep || 1;
                        var stepEntry = SB._mediaStep(currentShot, step);
                        stepEntry.videoUrl = videoUrl;
                        SB.saveStoryboardShots(SB.state.storyboardShots);
                        var stepImg = stepEntry.imageUrl || SB._currentStepImage(currentShot);
                        SB.assets.addVideo(stepImg, videoUrl, promptText);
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
                try {
                    if (statusEl && statusEl.isConnected) statusEl.textContent = "Error";
                    overlay.querySelectorAll(".shot-video-wan button").forEach(function (b) { b.disabled = false; });
                } catch (e) {}
            },
        });
    } catch (err) {
        console.error("WAN video error:", err);
        alert("WAN video error: " + err.message);
        overlay.querySelectorAll(".shot-video-wan button").forEach(function (b) { b.disabled = false; });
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


// ---- Chain-segment output extraction (WAN SVI extend) ----
// The extend chain needs to read TWO specific outputs per segment to feed the
// next one: the grown combined clip (VHS_VideoCombine node 2326, or node 30 on
// segment 0) and the saved latent (SaveLatent node 2319). _extractVideoUrl
// scans for "any" video and can't tell the own-clip (30) from the combined
// clip (2326) when both are present, so these target a node explicitly.

// Build a ComfyUI /view URL from a history file entry {filename, subfolder?, type?}.
SB._viewUrlForFile = function (f) {
    if (!f || !f.filename) return null;
    return "/view?filename=" + encodeURIComponent(f.filename) +
           "&subfolder=" + encodeURIComponent(f.subfolder || "") +
           "&type=" + (f.type || "output");
};

// Extract a video /view URL from ONE specific history node (e.g. "2326" for the
// grown combined clip, "30" for a segment's own clip). Returns null if the node
// produced no video.
SB._extractVideoUrlFromNode = function (histData, promptId, nodeId) {
    var raw = (histData && histData.raw) || {};
    var entry = raw[promptId] || {};
    var outputs = entry.outputs || {};
    var nodeOut = outputs[String(nodeId)];
    if (!nodeOut || typeof nodeOut !== "object") return null;

    // VHS_VideoCombine reports under "gifs"; also accept "videos"/"video".
    var keys = ["videos", "gifs", "video"];
    for (var k = 0; k < keys.length; k++) {
        var arr = nodeOut[keys[k]];
        if (!arr) continue;
        if (!Array.isArray(arr)) arr = [arr];
        for (var i = 0; i < arr.length; i++) {
            var u = SB._viewUrlForFile(arr[i]);
            if (u) return u;
        }
    }
    // Fallback: any array entry whose filename has a video extension.
    for (var key in nodeOut) {
        var a = nodeOut[key];
        if (!Array.isArray(a)) continue;
        for (var j = 0; j < a.length; j++) {
            if (a[j] && a[j].filename && /\.(mp4|webm|avi|mov|mkv)$/i.test(a[j].filename)) {
                return SB._viewUrlForFile(a[j]);
            }
        }
    }
    return null;
};

// Extract a /view URL for the SaveLatent output (node 2319, key "latents") so it
// can be fed back as prev_latent for the next chain segment — the backend
// downloads it from /view and re-uploads it to input/ for LoadLatent.
SB._extractLatentUrl = function (histData, promptId, latentNode) {
    latentNode = latentNode || "2319";
    var raw = (histData && histData.raw) || {};
    var entry = raw[promptId] || {};
    var outputs = entry.outputs || {};
    var nodeOut = outputs[String(latentNode)];
    if (!nodeOut || typeof nodeOut !== "object") return null;

    var lats = nodeOut.latents || nodeOut.latent || [];
    if (!Array.isArray(lats)) lats = [lats];
    for (var i = 0; i < lats.length; i++) {
        var u = SB._viewUrlForFile(lats[i]);
        if (u) return u;
    }
    // Fallback: any array entry whose filename ends in .latent.
    for (var key in nodeOut) {
        var a = nodeOut[key];
        if (!Array.isArray(a)) continue;
        for (var j = 0; j < a.length; j++) {
            if (a[j] && a[j].filename && /\.latent$/i.test(a[j].filename)) {
                return SB._viewUrlForFile(a[j]);
            }
        }
    }
    return null;
};

// Pull the three outputs a finished extend segment feeds forward: its own clip
// (node 30), the grown combined clip (node 2326; for segment 0 the own clip IS
// the combined), and the saved latent (node 2319).
SB._extractSviSegmentOutputs = function (histData, promptId, segmentIndex) {
    var ownClip = SB._extractVideoUrlFromNode(histData, promptId, "30");
    var combined = (segmentIndex >= 1)
        ? SB._extractVideoUrlFromNode(histData, promptId, "2326")
        : ownClip;
    var latent = SB._extractLatentUrl(histData, promptId, "2319");
    return { clipUrl: ownClip, combinedUrl: combined, latentUrl: latent };
};

// ---- WAN SVI extend chain driver ----
// Walk the ACTIVE root→leaf path of shot._sviSegments. Position 0 is the base
// (shot pose); position N swaps the pose via its own wildcard and continues from
// position N-1's latent + combined video. Already-rendered nodes (a shared
// prefix, or a branch's reused ancestors) are skipped, so a redo renders only
// the new take. DOM-agnostic — the UI supplies callbacks (all optional):
//   onSegmentStart(pos, node), onProgress(pos, pct, step, total), onPreview(pos, url),
//   onSegmentComplete(pos, node, outputs), onAllComplete(path), onError(pos, err).
SB._runSviExtendChain = function (shotIdx, opts) {
    opts = opts || {};
    function cb(name) { return typeof opts[name] === "function" ? opts[name] : function () {}; }

    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) { cb("onError")(-1, new Error("Shot not found.")); return; }

    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { cb("onError")(-1, new Error("Configure backend API and ComfyUI URL first.")); return; }

    var imgUrl = SB._currentStepImage(shot);
    if (!imgUrl) { cb("onError")(-1, new Error("Shot has no image.")); return; }

    var segs = SB._ensureSviSegments(shot);
    var path = SB._sviActivePath(segs, shot._sviActiveLeafId);
    var vs = SB.loadSettings();
    var uploadedFilenames = null;  // reuse the anchor upload across segments

    function queueAt(pos) {
        if (pos >= path.length) { cb("onAllComplete")(path); return; }
        var node = path[pos];

        // Reuse an already-rendered node (shared prefix / branch ancestors).
        if (node.status === "done" && node.combinedUrl && node.latentUrl) {
            cb("onSegmentComplete")(pos, node, { clipUrl: node.clipUrl, combinedUrl: node.combinedUrl, latentUrl: node.latentUrl });
            queueAt(pos + 1);
            return;
        }

        // Base uses the shot's pose; an append swaps in its chosen pose entity.
        var wcOpts = node.base ? undefined : { actionId: node.poseActionId, actionAncestors: node.poseAncestors };
        var wildcard = SB._resolveShotWildcard(shot, wcOpts);

        var prev = (pos >= 1) ? { latentUrl: path[pos - 1].latentUrl, videoUrl: path[pos - 1].combinedUrl } : {};
        if (pos >= 1 && (!prev.latentUrl || !prev.videoUrl)) {
            node.status = "error";
            cb("onError")(pos, new Error("Segment " + pos + " produced no latent/video to continue from (extraction returned empty)."));
            return;
        }

        SB._videoDimsFromImage(imgUrl, 1280, 720).then(function (dims) {
            var body = SB._buildSviSegmentBody({
                imgUrl: imgUrl, prompt: node.prompt, frames: node.frames,
                segmentIndex: pos, dims: dims, vs: vs, wildcard: wildcard, prev: prev,
                seed: node.seed,
            });
            if (uploadedFilenames) body.uploaded_filenames = uploadedFilenames;

            node.status = "queuing";
            cb("onSegmentStart")(pos, node);

            fetch(apiBase + "/api/video/wan-svi-chain", {
                method: "POST", headers: SB.comfyHeaders(), body: JSON.stringify(body),
            })
            .then(function (res) { return res.json().then(function (d) { return { ok: res.ok, data: d }; }); })
            .then(function (r) {
                if (!r.ok) throw new Error(r.data.error || "HTTP error");
                var data = r.data;
                if (!uploadedFilenames && data.uploaded_filenames) uploadedFilenames = data.uploaded_filenames;
                node.status = "running";
                node.promptId = data.prompt_id;

                SB.jobs.start({
                    type: "wan_svi", shotIdx: shotIdx, comfyUrl: comfy,
                    clientId: data.client_id, promptId: data.prompt_id,
                    meta: { sviExtend: true, segmentIndex: pos, segId: node.id },
                    onProgress: function (job, info) {
                        var pct = info.totalSteps > 0 ? Math.round((info.step / info.totalSteps) * 100) : (info.percent || 0);
                        job.percent = pct;
                        cb("onProgress")(pos, pct, info.step, info.totalSteps);
                    },
                    onPreview: function (job, pv) {
                        if (pv && pv.url) { job.previewUrl = pv.url; cb("onPreview")(pos, pv.url, pv); }
                    },
                    onComplete: function (job, result) {
                        var outputs = SB._extractSviSegmentOutputs(result.histData || {}, data.prompt_id, pos);
                        node.clipUrl = outputs.clipUrl;
                        node.combinedUrl = outputs.combinedUrl;
                        node.latentUrl = outputs.latentUrl;
                        node.status = "done";
                        try { SB.saveStoryboardShots(SB.state.storyboardShots); } catch (e) {}
                        cb("onSegmentComplete")(pos, node, outputs);
                        queueAt(pos + 1);
                    },
                    onError: function () {
                        node.status = "error";
                        cb("onError")(pos, new Error("Generation failed for segment " + pos));
                    },
                });
            })
            .catch(function (err) { node.status = "error"; cb("onError")(pos, err); });
        });
    }

    queueAt(0);
};

// ---- WAN SVI extend: UI (Increment 4c-1, inside the Video-tab WAN pane) ----

// Pure: build <option> list for a per-segment pose picker. selectedId === null/""
// selects "(inherit shot pose)". Exposed for unit testing.
SB._buildPoseSelectOptions = function (actions, selectedId) {
    var esc = SB.escapeHtml;
    var opts = '<option value=""' + (!selectedId ? ' selected' : '') + '>(inherit shot pose)</option>';
    (actions || []).forEach(function (a) {
        var sel = (a.id === selectedId) ? ' selected' : '';
        opts += '<option value="' + esc(a.id) + '"' + sel + '>' + esc(a.name) + ' (' + esc(a.tag) + ')</option>';
    });
    return opts;
};

// Status -> tile glyph.
SB._sviStatusGlyph = function (status) {
    return status === "done" ? "✓"
         : (status === "running" || status === "queuing") ? "◷"
         : status === "error" ? "!" : "•";
};

// Remove a segment and its whole subtree; repair the active leaf. Root is kept.
SB._removeSviSegment = function (shot, id) {
    var segs = SB._ensureSviSegments(shot);
    var node = SB._sviById(segs, id);
    if (!node || node.base || node.parentId == null) return;
    var toRemove = {}, stack = [id];
    while (stack.length) {
        var cur = stack.pop(); toRemove[cur] = true;
        SB._sviChildren(segs, cur).forEach(function (c) { stack.push(c.id); });
    }
    var parentId = node.parentId;
    shot._sviSegments = segs.filter(function (s) { return !toRemove[s.id]; });
    if (!SB._sviById(shot._sviSegments, shot._sviActiveLeafId)) {
        shot._sviActiveLeafId = SB._sviLeafOf(shot._sviSegments, parentId);
    }
};

// LLM-enhance one segment's prompt via the shared Ollama flow, targeting the
// segment editor's prompt textarea / status / button.
SB._enhanceSviSegmentPrompt = function (shotIdx, overlay, node) {
    var host = overlay.querySelector("#shotSviFilmstrip");
    var promptEl = host ? host.querySelector(".svi-seg-prompt") : null;
    var statusEl = host ? host.querySelector(".svi-seg-enh-status") : null;
    var btnEl = host ? host.querySelector(".svi-seg-enhance") : null;
    var actions = SB.loadEntities("actions");
    var kw = (promptEl && promptEl.value.trim()) || SB._poseDesc2(actions, node.poseActionId);
    if (!kw) { alert("Pick a pose or write a prompt to enhance."); return; }
    SB._generateVideoPrompt(shotIdx, overlay, {
        keywords: kw, statusEl: statusEl, btnEl: btnEl, promptEl: promptEl,
        generatedSel: null, btnLabel: "Enhance (LLM)",
        onResult: function (text) { node.prompt = text; node.promptAuto = false; SB.saveStoryboardShots(SB.state.storyboardShots); },
    });
};

// Render a launcher button into the WAN pane (#shotSviExtend) that opens the
// image-area filmstrip. Keeps the drawer minimal.
SB._renderSviExtendLauncher = function (shotIdx, overlay) {
    var host = overlay.querySelector("#shotSviExtend");
    if (!host) return;
    var shot = SB.state.storyboardShots[shotIdx];
    var segs = shot ? SB._ensureSviSegments(shot) : [];
    var appended = Math.max(0, segs.length - 1);
    host.innerHTML =
        '<button class="btn btn-primary btn-small svi-fs-launch" data-action="svi-open-filmstrip" style="margin-top:0.6rem;">' +
            '⛶ Extend (filmstrip)' + (appended ? ' · ' + appended + ' segment' + (appended > 1 ? 's' : '') : '') +
        '</button>';
    var btn = host.querySelector('[data-action="svi-open-filmstrip"]');
    if (btn) btn.addEventListener("click", function () { SB._openSviFilmstrip(shotIdx, overlay); });
};

// Open the image-area filmstrip takeover (covers the image; hides the drawer +
// step chrome so they don't sit on top of it).
SB._openSviFilmstrip = function (shotIdx, overlay) {
    var fs = overlay.querySelector("#shotSviFilmstrip");
    if (!fs) return;
    fs.style.display = "flex";
    var steps = overlay.querySelector(".shot-detail-steps"); if (steps) steps.style.display = "none";
    var mt = overlay.querySelector("#shotMediaToggle"); if (mt) mt.style.display = "none";
    var drawer = overlay.querySelector("#shotDrawer");
    if (drawer) { drawer.dataset.prevDisplay = drawer.style.display || ""; drawer.style.display = "none"; }
    SB._renderSviExtendEditor(shotIdx, overlay);
};

// Close the filmstrip takeover. restore!==false → bring back the drawer + step
// chrome (Back button); restore===false leaves them hidden (during generation,
// so the animated preview is unobstructed).
SB._closeSviFilmstrip = function (overlay, restore) {
    var fs = overlay.querySelector("#shotSviFilmstrip");
    if (fs) { fs.style.display = "none"; fs.innerHTML = ""; }
    if (restore !== false) {
        var steps = overlay.querySelector(".shot-detail-steps"); if (steps) steps.style.display = "";
        var mt = overlay.querySelector("#shotMediaToggle"); if (mt) mt.style.display = "";
        var drawer = overlay.querySelector("#shotDrawer"); if (drawer) drawer.style.display = drawer.dataset.prevDisplay || "";
    }
};

// Render the filmstrip extend editor into #shotSviFilmstrip (image-area takeover):
// a hero combined-clip preview + timeline, a tile strip of the active chain
// (base + appends + "+ Extend"), and an editor panel for the selected tile (take
// picker, pose picker w/ desc2 auto-fill, prompt, LLM enhance, frames, "+ New
// take", remove). Editing a rendered segment auto-forks a new take.
SB._renderSviExtendEditor = function (shotIdx, overlay) {
    var shot = SB.state.storyboardShots[shotIdx];
    var host = overlay.querySelector("#shotSviFilmstrip");
    if (!shot || !host) return;
    var esc = SB.escapeHtml;
    var actions = SB.loadEntities("actions");
    var segs = SB._ensureSviSegments(shot);
    var path = SB._sviActivePath(segs, shot._sviActiveLeafId);
    function actTag(id) { var a = actions.find(function (e) { return e.id === id; }); return a ? a.tag : null; }

    // Keep the base node's length in sync with the actual base clip — the WAN
    // frames field (or the generated single-shot length) — not the seeded default.
    (function () {
        var rootN = path[0];
        if (rootN && rootN.base) {
            var wf = overlay.querySelector("#shotWanFrames");
            var wfv = wf && parseInt(wf.value, 10);
            if (wfv) rootN.frames = wfv;
            else if (shot._wanSingleFrames) rootN.frames = shot._wanSingleFrames;
        }
    })();

    // Selected tile for the editor panel: keep within the active path; default
    // to the active leaf.
    var selId = shot._sviEditId;
    if (!selId || !path.some(function (n) { return n.id === selId; })) selId = path[path.length - 1].id;
    var sel = SB._sviById(segs, selId);
    var isLast = !!(sel && path.length && sel.id === path[path.length - 1].id);

    // ---- tile strip ----
    var tiles = path.map(function (node, pos) {
        var tag = node.base ? (actTag(shot.actionId) || "—")
                : (node.poseActionId ? (actTag(node.poseActionId) || "pose") : "inherit");
        var sibs = SB._sviSiblings(segs, node.id);
        var takeBadge = (!node.base && sibs.length > 1)
            ? '<span class="svi-tile-take">take ' + (sibs.indexOf(node) + 1) + '/' + sibs.length + '</span>' : '';
        return '<button class="svi-tile' + (node.id === selId ? ' svi-tile--sel' : '') +
                '" data-seg="' + esc(node.id) + '">' +
            '<span class="svi-tile-num">' + (node.base ? 'BASE' : 'SEG ' + (pos + 1)) + '</span>' +
            '<span class="svi-tile-status svi-tile-status--' + (node.status || 'pending') + '">' + SB._sviStatusGlyph(node.status) + '</span>' +
            '<span class="sb-chip sb-chip--action svi-tile-pose">' + esc(tag) + '</span>' +
            '<span class="svi-tile-frames">' + (node.frames || '') + 'f</span>' + takeBadge +
        '</button>';
    }).join("");
    var extendTile = '<button class="svi-tile svi-tile--add" data-action="svi-add-segment">+ Extend</button>';

    // ---- editor panel for the selected node ----
    var panel = "";
    if (sel && sel.base) {
        panel = '<div class="svi-edit-panel">' +
            '<div class="svi-edit-title">Base segment (first clip)</div>' +
            '<div class="svi-edit-note">Pose <span class="sb-chip sb-chip--action">' +
                esc(actTag(shot.actionId) || '—') + '</span> from the shot; its prompt &amp; frames come from the Video → WAN tab (defaults to the shot’s video prompt).</div>' +
        '</div>';
    } else if (sel) {
        var sibs2 = SB._sviSiblings(segs, sel.id);
        var takePicker = '';
        if (sibs2.length > 1) {
            var topts = sibs2.map(function (s, k) {
                return '<option value="' + esc(s.id) + '"' + (s.id === sel.id ? ' selected' : '') + '>take ' + (k + 1) +
                    (s.poseActionId ? ' · ' + esc(actTag(s.poseActionId) || 'pose') : '') + '</option>';
            }).join("");
            takePicker = '<label class="shot-field-label">Take <small>(branch)</small></label>' +
                '<select class="svi-take-picker">' + topts + '</select>';
        }
        panel = '<div class="svi-edit-panel">' +
            '<div class="svi-edit-title">Editing Segment ' + (path.indexOf(sel) + 1) + '</div>' +
            takePicker +
            '<label class="shot-field-label">Pose <small>(swaps the WAN LoRA)</small></label>' +
            '<select class="svi-seg-pose">' + SB._buildPoseSelectOptions(actions, sel.poseActionId) + '</select>' +
            '<label class="shot-field-label">Prompt</label>' +
            '<textarea class="svi-seg-prompt" rows="2" placeholder="Prompt for this segment...">' + esc(sel.prompt || "") + '</textarea>' +
            '<div class="shot-field-row">' +
                '<button class="btn btn-ghost btn-xs svi-seg-enhance">✦ Enhance (LLM)</button>' +
                '<span class="shot-video-status svi-seg-enh-status"></span>' +
            '</div>' +
            '<div class="shot-field-row">' +
                '<label class="shot-field-label" style="margin:0 0.4rem 0 0;">Frames</label>' +
                '<input type="number" class="svi-seg-frames" min="5" step="4" value="' + (sel.frames || 33) + '" style="width:5rem;" />' +
                (isLast && sel.status === "done" ? '<button class="btn btn-ghost btn-xs svi-seg-reroll" title="Regenerate this (last) segment with a new seed — replaces it">↻ Redo</button>' : '') +
                (sel.status === "done" ? '<button class="btn btn-ghost btn-xs svi-seg-newtake" title="Re-roll as a new take with the same settings (keeps this one)">＋ New take</button>' : '') +
                '<button class="btn btn-ghost btn-xs svi-seg-remove" title="Remove this segment + its branches">✕</button>' +
            '</div>' +
            (sel.status === "done" ? '<div class="svi-edit-note" style="margin-top:0.35rem;">Editing this rendered segment makes a new take — the current one is kept (switch via Take).</div>' : '') +
        '</div>';
    }

    // ---- hero (combined clip) + growing timeline ----
    var heroUrl = null;
    for (var hp = path.length - 1; hp >= 0; hp--) { if (path[hp].combinedUrl) { heroUrl = path[hp].combinedUrl; break; } }
    var anchorImg = SB._currentStepImage(shot);
    // Cache-bust the src per active leaf so swapping takes reloads the video.
    var heroInner = heroUrl
        ? '<video src="' + esc(SB.resolveVideoUrl(heroUrl)) + '" autoplay loop muted controls></video>'
        : (anchorImg ? '<img src="' + esc(SB.resolveImageUrl(anchorImg)) + '" alt="anchor" />'
                     : '<div class="svi-fs-hero-empty">Generate the chain — the combined clip will play here.</div>');
    var fr = (SB.loadSettings().wanFrameRate) || 16;
    var totalFrames = path.reduce(function (a, n) { return a + (parseInt(n.frames, 10) || 33); }, 0);
    var dur = (totalFrames / fr).toFixed(1);
    var segColors = ['#7ef0b0', '#c9a0ff', '#ffb27a', '#9ad0ff', '#ff9a9a'];
    function nodePose(n) { return n.base ? (actTag(shot.actionId) || '') : (n.poseActionId ? (actTag(n.poseActionId) || '') : ''); }
    var tlSegs = path.map(function (n, i) { return '<div class="svi-tl-seg" style="flex:' + (parseInt(n.frames, 10) || 33) + ';background:' + segColors[i % segColors.length] + '"></div>'; }).join("");
    var tlLabs = path.map(function (n, i) { var pt = nodePose(n); return '<div class="svi-tl-lab" style="flex:' + (parseInt(n.frames, 10) || 33) + '">' + (n.base ? 'base' : 'seg ' + (i + 1)) + (pt ? ' · ' + esc(pt) : '') + '</div>'; }).join("");
    var heroHtml =
        '<div class="svi-fs-hero">' + heroInner +
            '<div class="svi-fs-hero-grad"></div>' +
            '<div class="svi-fs-pill">● WAN SVI · single-anchor extend</div>' +
            '<div class="svi-tl">' +
                '<div class="svi-tl-row"><span class="svi-tl-title">Combined clip</span><span class="svi-tl-dur">' + totalFrames + 'f · ~' + dur + 's @ ' + fr + 'fps</span></div>' +
                '<div class="svi-tl-bar">' + tlSegs + '</div>' +
                '<div class="svi-tl-labels">' + tlLabs + '</div>' +
            '</div>' +
        '</div>';

    host.innerHTML =
        heroHtml +
        '<div class="svi-fs-body">' +
            '<div class="svi-fs-head">' +
                '<button class="svi-fs-back" data-action="svi-close-filmstrip">← Image</button>' +
                '<span class="svi-fs-title">Extend · per-segment pose swap</span>' +
            '</div>' +
            '<div class="svi-strip">' + tiles + extendTile + '</div>' +
            panel +
            '<div class="shot-field-row" style="margin-top:0.5rem;">' +
                '<button class="btn btn-primary btn-small" data-action="svi-generate-chain">' + SB.icon("play", 14) + ' Generate chain</button>' +
                '<span class="shot-video-status" id="sviChainStatus"></span>' +
            '</div>' +
        '</div>';

    // ---- wiring ----
    function reRender() { SB._renderSviExtendEditor(shotIdx, overlay); }
    function save() { SB.saveStoryboardShots(SB.state.storyboardShots); }

    host.querySelectorAll(".svi-tile[data-seg]").forEach(function (t) {
        t.addEventListener("click", function () { shot._sviEditId = t.dataset.seg; reRender(); });
    });
    var addBtn = host.querySelector('[data-action="svi-add-segment"]');
    if (addBtn) addBtn.addEventListener("click", function () { var n = SB._addSviSegment(shot, null, null); shot._sviEditId = n.id; save(); reRender(); });
    var genBtn = host.querySelector('[data-action="svi-generate-chain"]');
    if (genBtn) genBtn.addEventListener("click", function () { SB._startSviExtendChain(shotIdx, overlay); });
    var backBtn = host.querySelector('[data-action="svi-close-filmstrip"]');
    if (backBtn) backBtn.addEventListener("click", function () { SB._closeSviFilmstrip(overlay); });

    if (sel && !sel.base) {
        // Editing a rendered (done) segment forks a new take so the existing
        // result is kept; further edits then modify that new (pending) take.
        var didFork = false;
        var forkIfDone = function () {
            if (sel && sel.status === "done") {
                var n = SB._branchSviSegment(shot, sel.id);
                if (n) { shot._sviEditId = n.id; sel = n; didFork = true; }
            }
            return sel;
        };
        var poseSel = host.querySelector(".svi-seg-pose");
        if (poseSel) poseSel.addEventListener("change", function () {
            forkIfDone();
            sel.poseActionId = poseSel.value || null;
            if (sel.promptAuto !== false) { sel.prompt = SB._poseDesc2(actions, sel.poseActionId); sel.promptAuto = true; }
            save(); reRender();
        });
        var promptTa = host.querySelector(".svi-seg-prompt");
        if (promptTa) {
            promptTa.addEventListener("input", function () { forkIfDone(); sel.prompt = promptTa.value; sel.promptAuto = false; });
            promptTa.addEventListener("change", function () { save(); if (didFork) reRender(); });
        }
        var framesInp = host.querySelector(".svi-seg-frames");
        if (framesInp) framesInp.addEventListener("change", function () { forkIfDone(); sel.frames = parseInt(framesInp.value, 10) || 33; save(); reRender(); });
        var enhBtn = host.querySelector(".svi-seg-enhance");
        if (enhBtn) enhBtn.addEventListener("click", function () { forkIfDone(); SB._enhanceSviSegmentPrompt(shotIdx, overlay, sel); });
        var newTakeBtn = host.querySelector(".svi-seg-newtake");
        if (newTakeBtn) newTakeBtn.addEventListener("click", function () { var n = SB._branchSviSegment(shot, sel.id); if (n) { shot._sviEditId = n.id; save(); reRender(); } });
        var rerollBtn = host.querySelector(".svi-seg-reroll");
        if (rerollBtn) rerollBtn.addEventListener("click", function () {
            // Re-roll the last segment in place with a fresh random seed (the
            // shared prefix is already rendered, so only this segment re-renders).
            sel.seed = -1;  // force backend seed randomization
            sel.status = "pending";
            sel.clipUrl = null; sel.combinedUrl = null; sel.latentUrl = null;
            save();
            SB._startSviExtendChain(shotIdx, overlay);
        });
        var rmBtn = host.querySelector(".svi-seg-remove");
        if (rmBtn) rmBtn.addEventListener("click", function () { SB._removeSviSegment(shot, sel.id); shot._sviEditId = null; save(); reRender(); });
        var takePick = host.querySelector(".svi-take-picker");
        if (takePick) takePick.addEventListener("change", function () { SB._setActiveSviBranch(shot, takePick.value); shot._sviEditId = takePick.value; save(); reRender(); });
    }
};

// Collect the base/root from the WAN fields, validate the active chain, and
// drive it — updating the shared preview/progress + per-segment status.
SB._startSviExtendChain = function (shotIdx, overlay) {
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) return;
    var segs = SB._ensureSviSegments(shot);
    var path = SB._sviActivePath(segs, shot._sviActiveLeafId);
    var root = path[0];

    // Base/root: pose from the shot; prompt + frames from the WAN fields.
    var basePromptEl = overlay.querySelector("#shotWanPromptText");
    var baseFramesEl = overlay.querySelector("#shotWanFrames");
    if (root) {
        root.poseActionId = shot.actionId || null;
        root.poseAncestors = shot.actionAncestors || null;
        // Only override the base node's seeded prompt/frames if the WAN fields
        // were actually filled (they're hidden while the filmstrip is open).
        if (basePromptEl && basePromptEl.value.trim()) root.prompt = basePromptEl.value.trim();
        if (baseFramesEl && parseInt(baseFramesEl.value, 10)) root.frames = parseInt(baseFramesEl.value, 10);
    }

    for (var i = 0; i < path.length; i++) {
        if (!path[i].prompt || !path[i].prompt.trim()) {
            alert("Segment " + (i + 1) + " needs a prompt.");
            return;
        }
    }
    // The BranchingWildcardNode hard-errors on an empty mapping, so block early.
    var wc0 = SB._resolveShotWildcard(shot);
    if (!wc0.mapping || !wc0.mapping.trim()) {
        alert("This shot has no style/character entities, so WAN LoRA resolution can't run. Add at least one entity first.");
        return;
    }
    SB.saveStoryboardShots(SB.state.storyboardShots);

    // Close the filmstrip takeover (and keep the chrome hidden) so the animated
    // in-progress preview — which sits in the image area, beneath the filmstrip —
    // is visible and unobstructed while rendering.
    if (SB._closeSviFilmstrip) SB._closeSviFilmstrip(overlay, false);

    var statusEl = overlay.querySelector("#sviChainStatus");
    var genBtn = overlay.querySelector('[data-action="svi-generate-chain"]');
    if (genBtn) genBtn.disabled = true;
    function setStatus(t) { if (statusEl && statusEl.isConnected) statusEl.textContent = t; }
    function $live(sel) { return document.querySelector(sel); }
    var total = path.length;

    // Loop the streamed sampler frames (animated preview) like the single-shot
    // WAN path, instead of just swapping the latest frame's src.
    var _previewAnimator = null;
    function _getSviAnim() {
        if (_previewAnimator && _previewAnimator._img && _previewAnimator._img.isConnected) return _previewAnimator;
        var pc = $live("#shotVideoPreview");
        if (!pc) return null;
        pc.style.display = "";
        var pvEl = pc.querySelector("#shotVideoPreviewImg");
        if (!pvEl || pvEl.tagName !== "IMG") {
            pc.innerHTML = '<img id="shotVideoPreviewImg" alt="Preview" style="width:100%;height:100%;object-fit:contain;" />';
            pvEl = pc.querySelector("#shotVideoPreviewImg");
        }
        var oldFrames = _previewAnimator ? _previewAnimator._frames.slice() : null;
        if (_previewAnimator) _previewAnimator.stop();
        _previewAnimator = new SB.PreviewAnimator(pvEl, { fps: 12 });
        if (oldFrames && oldFrames.length) {
            _previewAnimator._frames = oldFrames;
            if (oldFrames.length >= 2) _previewAnimator._startLoop();
        }
        return _previewAnimator;
    }

    SB._startGenTracking("WAN SVI Extend", { source: "shot", shotIdx: shotIdx });
    SB._runSviExtendChain(shotIdx, {
        onSegmentStart: function (pos) { setStatus("Segment " + (pos + 1) + "/" + total + "…"); },
        onProgress: function (pos, pct) {
            setStatus("Segment " + (pos + 1) + "/" + total + " — " + pct + "%");
            SB._updateMiniPreviewProgress(pct);
            try {
                var bar = $live("#shotVideoProgress"); if (bar) bar.style.display = "";
                var fill = $live("#shotVideoProgressFill"); if (fill) fill.style.width = pct + "%";
                var pe = $live("#shotVideoProgressPct"); if (pe) pe.textContent = pct + "%";
                var lbl = $live("#shotVideoProgressLabel"); if (lbl) lbl.textContent = "Segment " + (pos + 1) + "/" + total;
            } catch (e) {}
        },
        onPreview: function (pos, url, pv) {
            SB._updateMiniPreviewImage(url, true);
            // VHS executed preview (already-animated gif/webp) — show directly.
            if (pv && pv.fromNode) {
                try {
                    var pc = $live("#shotVideoPreview");
                    if (!pc) return;
                    pc.style.display = "";
                    if (_previewAnimator) _previewAnimator.stop();
                    var img = pc.querySelector("#shotVideoPreviewImg");
                    if (!img || img.tagName !== "IMG") {
                        pc.innerHTML = '<img id="shotVideoPreviewImg" alt="Preview" style="width:100%;height:100%;object-fit:contain;" />';
                        img = pc.querySelector("#shotVideoPreviewImg");
                    }
                    img.src = url;
                } catch (e) {}
                return;
            }
            // Binary sampler frames — collect + loop so the preview animates.
            var anim = _getSviAnim();
            if (anim) anim.addFrame(url);
        },
        onSegmentComplete: function (pos) {
            setStatus("Segment " + (pos + 1) + "/" + total + " done");
            // Reset the animator so the next segment's preview starts clean.
            if (_previewAnimator) { _previewAnimator.destroy(); _previewAnimator = null; }
        },
        onAllComplete: function (donePath) {
            SB._endGenTracking();
            if (_previewAnimator) { _previewAnimator.destroy(); _previewAnimator = null; }
            setStatus("Chain complete");
            // Attach the grown combined clip (deepest node with one) to the shot.
            try {
                var lastNode = null, p = donePath || [];
                for (var k = p.length - 1; k >= 0; k--) { if (p[k].combinedUrl) { lastNode = p[k]; break; } }
                if (lastNode && lastNode.combinedUrl) {
                    var step = shot._viewStep || 1;
                    var stepEntry = SB._mediaStep(shot, step);
                    stepEntry.videoUrl = lastNode.combinedUrl;
                    var stepImg = stepEntry.imageUrl || SB._currentStepImage(shot);
                    if (SB.assets && SB.assets.addVideo) SB.assets.addVideo(stepImg, lastNode.combinedUrl, (root && root.prompt) || "");
                    SB.saveStoryboardShots(SB.state.storyboardShots);
                }
            } catch (e) {}
            if (genBtn && genBtn.isConnected) genBtn.disabled = false;
            if (SB.state.activeFeature === "storyboard") {
                try { var ov = document.getElementById("shotDetailOverlay"); if (ov) ov.remove(); } catch (e) {}
                SB.renderStoryboardPreview();
                SB._showShotDetail(shotIdx);
            }
        },
        onError: function (pos, err) {
            SB._endGenTracking();
            if (_previewAnimator) { _previewAnimator.destroy(); _previewAnimator = null; }
            setStatus("Error (seg " + (pos + 1) + "): " + (err && err.message ? err.message : err));
            if (genBtn && genBtn.isConnected) genBtn.disabled = false;
        },
    });
};


