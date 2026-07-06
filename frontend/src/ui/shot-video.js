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
    var chars     = SB.shotCharacterIds(shot).map(function (id) {
        return find(libs.characters, id);
    }).filter(Boolean);
    var location  = find(libs.locations, shot.locationId);
    var action    = find(libs.actions, shot.actionId);

    // Build keyword lines — desc2 for video/motion direction, desc1 as fallback
    if (style)     parts.push("Style: " + (style.desc2 || style.desc1 || style.name));
    chars.forEach(function (character) {
        parts.push("Character: " + (character.desc2 || character.desc1 || character.name));
    });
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
    var chars     = SB.shotCharacterIds(shot).map(function (id) {
        return find(libs.characters, id);
    }).filter(Boolean);
    var location  = find(libs.locations, shot.locationId);
    var action    = find(libs.actions, shot.actionId);

    if (style)     parts.push(style.desc2 || style.desc1 || "");
    chars.forEach(function (character) {
        parts.push(character.desc2 || character.desc1 || "");
    });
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
    // null/false => don't persist that field to the shot. Per-segment Enhance opts
    // out of BOTH so a segment's keywords/prompt don't overwrite the shot-level
    // video keywords / generated prompt (the segment result rides node.prompt via
    // onResult instead). Defaults preserve the LTX/WAN-tab behaviour.
    var storePromptKey = ("storePromptKey" in opts) ? opts.storePromptKey : "_generatedVideoPrompt";
    var keywordsStoreKey = ("keywordsStoreKey" in opts) ? opts.keywordsStoreKey : "_videoKeywords";
    var btnLabel = opts.btnLabel || "Generate Prompt";

    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();
    if (!apiBase || !comfy) { alert("Configure backend API and ComfyUI URL first."); return; }

    var shot = SB.state.storyboardShots[shotIdx];
    var shotBaseImg = SB._currentStepImage(shot);
    if (!shot || !shotBaseImg) { alert("Shot has no image."); return; }

    // Vision reference for the prompt LLM: opts.imageUrl (e.g. the previous
    // segment's extracted last frame) overrides the shot's own image.
    var bestImg = (opts.imageUrl != null && opts.imageUrl !== "") ? opts.imageUrl : SB._bestImage(shot);

    var keywordsTA = overlay.querySelector(keywordsSel);
    var keywords = (opts.keywords != null) ? opts.keywords : (keywordsTA ? keywordsTA.value.trim() : "");
    if (!keywords) { alert("Enter keywords for the video prompt."); return; }

    var statusEl = opts.statusEl || overlay.querySelector(statusSel);
    var genPromptBtn = opts.btnEl || overlay.querySelector(btnSel);
    if (genPromptBtn) { genPromptBtn.disabled = true; genPromptBtn.textContent = "Queuing..."; }
    if (statusEl) statusEl.textContent = "";

    var vs = SB.loadSettings();
    // System prompt: an explicit opts.systemPrompt (e.g. the WAN beats prompt) wins;
    // otherwise default to the LTX engine prompt (blank = the workflow's built-in).
    var sysPrompt = (opts.systemPrompt != null) ? opts.systemPrompt : SB._systemPromptForEngine("ltx", vs);

    try {
        var res = await fetch(apiBase + "/api/video/prompt", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({
                image_url: bestImg,
                keywords: keywords,
                system_prompt: sysPrompt || undefined,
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
            meta: { outputNode: outputNode, shotId: shot && shot.id },
            onComplete: function (job, result) {
                SB._endGenTracking();
                var generatedText = result.text || null;
                // Fallback: try extracting from histData directly
                if (!generatedText && result.histData) {
                    generatedText = SB._extractPromptText(result.histData, promptId, outputNode);
                }

                if (generatedText) {
                    var currentShot = SB.shotById(job.meta && job.meta.shotId, shotIdx);
                    if (currentShot) {
                        if (keywordsStoreKey) currentShot[keywordsStoreKey] = keywords;
                        if (storePromptKey) currentShot[storePromptKey] = generatedText;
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
            meta: { videoPrompt: promptText, shotId: shot && shot.id },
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
                    var currentShot = SB.shotById(job.meta && job.meta.shotId, shotIdx);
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
    var charEs = SB.shotCharacterIds(shot).map(function (id) {
        return byId(libs.characters, id);
    }).filter(Boolean);
    var actE  = byId(libs.actions, actionId);
    var locE  = byId(libs.locations, shot.locationId);

    // Ancestor hint applies to the primary character; extras resolve plainly.
    var resolvedChars = charEs.map(function (c, i) {
        return SB._resolveEntityPath("characters", c,
            i === 0 ? (shot.characterAncestors || undefined) : undefined);
    }).filter(Boolean);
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
    resolvedChars.forEach(pushTags);
    pushTags(resolvedAct);
    pushTags(resolvedLoc);

    return {
        path: pathParts.filter(Boolean).join("/"),
        mapping: SB.buildCombinedMapping(libs),
        loraHigh: SB.buildWanLoraMapping(libs, "high"),
        loraLow: SB.buildWanLoraMapping(libs, "low"),
    };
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

// ---- Per-segment anchor + LLM-reference resolution (end-frame feature) ----
// The SVI anchor (node 2315) is the identity/context reference for a segment. By
// default it stays the shot's own image (no behaviour change); the user can point
// a segment at a previous segment's extracted last frame via node.anchorSource (a
// segId), or "initial" for the shot image. The LLM enhance reference (Phase B)
// ALWAYS uses the PREVIOUS segment's last frame (independent of the anchor choice)
// so the prompt model sees where the clip left off.

// SVI anchor image for a node: base or "initial" -> the shot image; a segId whose
// endFrameUrl exists -> that still; otherwise fall back to the shot image.
SB._sviResolveAnchorImg = function (shot, segs, node) {
    var shotImg = SB._currentStepImage(shot);
    if (!node || node.base) return shotImg;
    var src = node.anchorSource || "initial";
    if (src && src !== "initial") {
        var a = SB._sviById(segs, src);
        if (a && a.endFrameUrl) return a.endFrameUrl;
    }
    return shotImg;
};

// LLM enhance reference for a node: ALWAYS the previous (parent) segment's last
// frame, independent of the SVI anchor selection — so the generated beats continue
// from where the last clip ended and the prompting stays consistent no matter which
// image is chosen as the anchor. base / parent-not-yet-rendered -> the shot image.
SB._sviResolveLlmRef = function (shot, segs, node) {
    var shotImg = SB._currentStepImage(shot);
    if (!node || node.base) return shotImg;
    var p = node.parentId ? SB._sviById(segs, node.parentId) : null;
    if (p && p.endFrameUrl) return p.endFrameUrl;
    return shotImg;
};

// Pure: candidate anchor frames for the per-segment picker. Always offers the
// "initial" shot frame, then each PRECEDING node in the active path that has a
// rendered end frame (only those can show a thumbnail). Returns
// [{ value, label, imgUrl }] — value is "initial" or a segId. `path` is the active
// root->leaf array, `node` the one being edited, `shotImg` the shot's own image.
// Exposed for testing.
SB._buildAnchorCandidates = function (path, node, shotImg) {
    var out = [{ value: "initial", label: "Initial", imgUrl: shotImg }];
    for (var i = 0; i < path.length; i++) {
        var n = path[i];
        if (n.id === node.id) break;   // only PRECEDING nodes can supply an end frame
        if (!n.endFrameUrl) continue;  // need a rendered frame to show a thumbnail
        out.push({ value: n.id, label: n.base ? "Base end" : "Seg " + (i + 1) + " end", imgUrl: n.endFrameUrl });
    }
    return out;
};

// ---- Per-engine LLM system prompts (settings) ----
// LTX keeps its built-in workflow prompt (blank setting = use node 6). WAN uses a
// beat-structured prompt tuned for the SVI sampler; the default lives here and is
// overridable via settings.wanSystemPrompt.
SB.WAN_SYSTEM_PROMPT_DEFAULT = "Respond with a prompt split into 4 separate beats ensuring temporal consistency over a 5 second time-period. Then finish with a general description of the camera work and description of the style and details for the entire video. Strictly adhere to the example structure. Ensure that all keywords are incorporated. DO NOT mention or describe skin as shiny or glossy. DO NOT mention this rule in the output.\nexample output:\nBeat 1 (0-1.25 seconds): action + optional camera movement\nBeat 2 (1.25-2.5 seconds): action + optional camera movement\nBeat 3 (2.5-3.75 seconds): action + optional camera movement\nBeat 4 (3.75-5 seconds): action + optional camera movement\nCamera work: [description]\nStyle and details: [description]";

// Resolve the LLM system prompt for an engine: "wan" -> setting or the WAN default;
// "ltx" -> setting or "" (blank = the workflow's built-in node-6 prompt). An empty
// string means "let the workflow default stand".
SB._systemPromptForEngine = function (engine, settings) {
    settings = settings || {};
    if (engine === "wan") return settings.wanSystemPrompt || SB.WAN_SYSTEM_PROMPT_DEFAULT;
    if (engine === "ltx") return settings.ltxSystemPrompt || "";
    return "";
};

function _sviNode(props) {
    return Object.assign({
        id: SB._sviUid(), parentId: null, base: false,
        poseActionId: null, poseAncestors: null, prompt: "", promptAuto: true,
        frames: 33, status: "pending", clipUrl: null, combinedUrl: null, latentUrl: null,
        endFrameUrl: null, anchorSource: "initial",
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

// Fork ANY node into a new TAKE — a sibling seeded from its pose/prompt/frames with
// a fresh seed (-1), leaving the original (and its descendants) intact, and made the
// active leaf. A normal segment forks a sibling under the same parent; the BASE
// forks a new parentId:null root take (the base is not special — it just has a null
// parent, so its "sibling" is another root). Returns the new node, or null if segId
// is unknown.
SB._branchSviSegment = function (shot, segId) {
    var segs = SB._ensureSviSegments(shot);
    var orig = SB._sviById(segs, segId);
    if (!orig) return null;
    var node = _sviNode({
        parentId: orig.parentId, base: orig.base,
        poseActionId: orig.poseActionId, poseAncestors: orig.poseAncestors,
        prompt: orig.prompt, promptAuto: orig.promptAuto, frames: orig.frames,
        seed: -1,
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
// Builds the per-segment body: shot image + prompt + dims + wildcard inputs, plus
// segment_index and (for segmentIndex >= 1) prev_latent/prev_video for continuity.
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
            meta: { toIdx: toIdx, transitionPrompt: transitionPrompt,
                    shotId: shotA && shotA.id },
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
                    var currentShotA = SB.shotById(job.meta && job.meta.shotId, fromIdx);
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

// Extract a SaveImage /view URL from ONE specific history node (the endframe
// SaveImage: node 2324 for segment 0, 2328 for chain segments). SaveImage reports
// its files under the "images" key. Returns null if the node produced no image.
SB._extractImageUrlFromNode = function (histData, promptId, nodeId) {
    var raw = (histData && histData.raw) || {};
    var entry = raw[promptId] || {};
    var outputs = entry.outputs || {};
    var nodeOut = outputs[String(nodeId)];
    if (!nodeOut || typeof nodeOut !== "object") return null;
    var imgs = nodeOut.images || nodeOut.image || [];
    if (!Array.isArray(imgs)) imgs = [imgs];
    for (var i = 0; i < imgs.length; i++) {
        var u = SB._viewUrlForFile(imgs[i]);
        if (u) return u;
    }
    // Fallback: any array entry whose filename looks like an image.
    for (var key in nodeOut) {
        var a = nodeOut[key];
        if (!Array.isArray(a)) continue;
        for (var j = 0; j < a.length; j++) {
            if (a[j] && a[j].filename && /\.(png|jpg|jpeg|webp)$/i.test(a[j].filename)) {
                return SB._viewUrlForFile(a[j]);
            }
        }
    }
    return null;
};

// Pull the outputs a finished extend segment feeds forward: its own clip
// (node 30), the grown combined clip (node 2326; for segment 0 the own clip IS
// the combined), the saved latent (node 2319), and the last-frame still
// (SaveImage node 2324 seg 0 / 2328 chain) used as the next anchor + LLM reference.
SB._extractSviSegmentOutputs = function (histData, promptId, segmentIndex) {
    var ownClip = SB._extractVideoUrlFromNode(histData, promptId, "30");
    var combined = (segmentIndex >= 1)
        ? SB._extractVideoUrlFromNode(histData, promptId, "2326")
        : ownClip;
    var latent = SB._extractLatentUrl(histData, promptId, "2319");
    var endFrame = SB._extractImageUrlFromNode(histData, promptId, segmentIndex >= 1 ? "2328" : "2324");
    return { clipUrl: ownClip, combinedUrl: combined, latentUrl: latent, endFrameUrl: endFrame };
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

        // Per-segment anchor (SVI reference): default is the shot image; a segment
        // may point at a previous segment's extracted last frame. Only the shot-image
        // anchor reuses the cached upload — a custom anchor must be uploaded fresh.
        var segImg = SB._sviResolveAnchorImg(shot, segs, node) || imgUrl;
        var isShotAnchor = (segImg === imgUrl);

        SB._videoDimsFromImage(segImg, 1280, 720).then(function (dims) {
            var body = SB._buildSviSegmentBody({
                imgUrl: segImg, prompt: node.prompt, frames: node.frames,
                segmentIndex: pos, dims: dims, vs: vs, wildcard: wildcard, prev: prev,
                seed: node.seed,
            });
            if (isShotAnchor && uploadedFilenames) body.uploaded_filenames = uploadedFilenames;

            node.status = "queuing";
            cb("onSegmentStart")(pos, node);

            fetch(apiBase + "/api/video/wan-svi-chain", {
                method: "POST", headers: SB.comfyHeaders(), body: JSON.stringify(body),
            })
            .then(function (res) { return res.json().then(function (d) { return { ok: res.ok, data: d }; }); })
            .then(function (r) {
                if (!r.ok) throw new Error(r.data.error || "HTTP error");
                var data = r.data;
                if (isShotAnchor && !uploadedFilenames && data.uploaded_filenames) uploadedFilenames = data.uploaded_filenames;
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
                        node.endFrameUrl = outputs.endFrameUrl || node.endFrameUrl || null;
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

// Pure: build the BASE (segment 0) editor panel HTML. Unlike the extend-segment
// panel the pose is read-only (it comes from the shot), and the prompt/frames
// bind to the base node (authoritative for the base clip). opts:
//   { poseTag, keywords, prompt, frames, done, isLast, takes }
//   takes: [{ id, label, selected }] — when >1, a base take-picker is shown.
// Mirrors _buildPoseSelectOptions in being DOM-free + unit-testable.
SB._buildBaseEditorPanel = function (opts) {
    opts = opts || {};
    var esc = SB.escapeHtml;
    var poseTag = opts.poseTag || "—";
    var prompt = opts.prompt || "";
    var keywords = opts.keywords || "";
    var frames = opts.frames || 81;
    var done = !!opts.done;       // node has been rendered → can fork a take
    var isLast = !!opts.isLast;   // base is the only/last node → in-place Redo is safe
    var takes = opts.takes || [];
    var takePicker = "";
    if (takes.length > 1) {
        var topts = takes.map(function (t) {
            return '<option value="' + esc(t.id) + '"' + (t.selected ? ' selected' : '') + '>' + esc(t.label) + '</option>';
        }).join("");
        takePicker = '<label class="shot-field-label">Take <small>(base)</small></label>' +
            '<select class="svi-base-take-picker">' + topts + '</select>';
    }
    return '<div class="svi-edit-panel">' +
        '<div class="svi-edit-title">Base segment (first clip)</div>' +
        '<div class="svi-edit-note">Pose <span class="sb-chip sb-chip--action">' + esc(poseTag) + '</span> from the shot.</div>' +
        takePicker +
        '<label class="shot-field-label">Keywords <small>(LLM input → prompt)</small></label>' +
        '<textarea class="svi-base-keywords" rows="2" placeholder="Duration, theme, style, speech direction...">' + esc(keywords) + '</textarea>' +
        '<div class="shot-field-row">' +
            '<button class="btn btn-ghost btn-xs svi-base-enhance">✦ Generate from keywords</button>' +
            '<span class="shot-video-status svi-base-enh-status"></span>' +
        '</div>' +
        '<label class="shot-field-label">Prompt <small>(generated — edit freely)</small></label>' +
        '<textarea class="svi-base-prompt" rows="3" placeholder="Prompt for the base clip...">' + esc(prompt) + '</textarea>' +
        '<div class="shot-field-row">' +
            '<label class="shot-field-label" style="margin:0 0.4rem 0 0;">Frames</label>' +
            '<input type="number" class="svi-base-frames" min="5" step="4" value="' + frames + '" style="width:5rem;" />' +
            (done ? '<button class="btn btn-ghost btn-xs svi-base-newtake" title="Fork a new base take (keeps the current one) — then Generate chain">＋ New take</button>' : '') +
            (done && isLast ? '<button class="btn btn-ghost btn-xs svi-base-reroll" title="Re-roll this base clip in place with a new seed">↻ Redo</button>' : '') +
        '</div>' +
        (done ? '<div class="svi-edit-note" style="margin-top:0.35rem;">Editing this rendered base makes a new take — the current one is kept (switch via Take).</div>' : '') +
    '</div>';
};

// Pure: the filmstrip header engine switch [LTX | WAN]. `active` is the current
// engine; the matching button gets --active. Selecting LTX leaves the WAN view.
SB._buildSviEngineSwitch = function (active) {
    function b(engine, label) {
        return '<button class="wan-engine-btn' + (active === engine ? ' wan-engine-btn--active' : '') +
            '" data-svi-engine="' + engine + '">' + label + '</button>';
    }
    return '<div class="wan-engine-toggle svi-fs-engine">' + b("ltx", "LTX") + b("wan", "WAN") + '</div>';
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

// Shared LLM prompt-enhance for a base OR segment editor panel: read the keyword
// source (a field value, or cfg.kw() fallback), run the shared Ollama flow via
// _generateVideoPrompt, and write the result onto the node. Uses SELECTORS (not
// captured elements) so the result still lands if the panel re-renders mid-job (e.g.
// the user edits frames while Ollama is thinking). cfg:
//   { prefix, kwSel, kw(), label, storePromptKey, keywordsStoreKey, alertMsg }
SB._enhanceSviPrompt = function (shotIdx, overlay, node, cfg) {
    var host = overlay.querySelector("#shotSviFilmstrip");
    var kwEl = host ? host.querySelector(cfg.kwSel) : null;
    var kw = (kwEl && kwEl.value.trim()) || cfg.kw();
    if (!kw) { alert(cfg.alertMsg); return; }
    SB._generateVideoPrompt(shotIdx, overlay, {
        keywords: kw,
        imageUrl: cfg.imageUrl,
        systemPrompt: cfg.systemPrompt,
        statusSel: "." + cfg.prefix + "-enh-status",
        btnSel: "." + cfg.prefix + "-enhance",
        promptSel: "." + cfg.prefix + "-prompt",
        generatedSel: null, btnLabel: cfg.label,
        keywordsStoreKey: cfg.keywordsStoreKey, storePromptKey: cfg.storePromptKey,
        onResult: function (text) { node.prompt = text; node.promptAuto = false; SB.saveStoryboardShots(SB.state.storyboardShots); },
    });
};

// Segment Enhance: seeds from the segment's own Prompt text (or its pose desc2); does
// NOT persist to shot-level fields (a segment's keywords/prompt are transient).
SB._enhanceSviSegmentPrompt = function (shotIdx, overlay, node) {
    var shot = SB.state.storyboardShots[shotIdx];
    var segs = SB._ensureSviSegments(shot);
    var refImg = SB._sviResolveLlmRef(shot, segs, node);
    SB._enhanceSviPrompt(shotIdx, overlay, node, {
        prefix: "svi-seg", kwSel: ".svi-seg-prompt",
        kw: function () { return SB._poseDesc2(SB.loadEntities("actions"), node.poseActionId); },
        label: "Enhance (LLM)", storePromptKey: null, keywordsStoreKey: null,
        imageUrl: refImg,
        systemPrompt: SB._systemPromptForEngine("wan", SB.loadSettings()),
        alertMsg: "Pick a pose or write a prompt to enhance.",
    });
};

// Base "Generate from keywords": seeds from the base Keywords field (or auto keywords),
// writing the result into the Prompt + persisting to shot._wanSviPrompt / _videoKeywords.
SB._enhanceSviBasePrompt = function (shotIdx, overlay, node) {
    var shot = SB.state.storyboardShots[shotIdx];
    SB._enhanceSviPrompt(shotIdx, overlay, node, {
        prefix: "svi-base", kwSel: ".svi-base-keywords",
        kw: function () { return SB._buildVideoKeywords(shot); },
        label: "✦ Generate from keywords", storePromptKey: "_wanSviPrompt", keywordsStoreKey: "_videoKeywords",
        systemPrompt: SB._systemPromptForEngine("wan", SB.loadSettings()),
        alertMsg: "Enter keywords to generate a prompt.",
    });
};

// Open the image-area filmstrip takeover (covers the image; hides the drawer +
// step chrome so they don't sit on top of it). Always resolves the LIVE overlay
// so a stale closure reference can't make the click a no-op.
SB._openSviFilmstrip = function (shotIdx, overlay) {
    overlay = document.getElementById("shotDetailOverlay") || overlay;
    var fs = overlay && overlay.querySelector("#shotSviFilmstrip");
    if (!fs) return;
    fs.style.display = "flex";
    var steps = overlay.querySelector(".shot-detail-steps"); if (steps) steps.style.display = "none";
    var mt = overlay.querySelector("#shotMediaToggle"); if (mt) mt.style.display = "none";
    var drawer = overlay.querySelector("#shotDrawer");
    if (drawer) { drawer.dataset.prevDisplay = drawer.style.display || ""; drawer.style.display = "none"; }
    // The gen preview/progress overlays sit ABOVE the filmstrip (z-index); always
    // hide them when (re)opening so a finished generation's preview can't stay
    // stuck on top of the editor.
    var gp = overlay.querySelector("#shotVideoPreview"); if (gp) gp.style.display = "none";
    var gpr = overlay.querySelector("#shotVideoProgress"); if (gpr) gpr.style.display = "none";
    SB._renderSviExtendEditor(shotIdx, overlay);
};

// Close the filmstrip takeover. restore!==false → bring back the drawer + step
// chrome (Back button); restore===false leaves them hidden (during generation,
// so the animated preview is unobstructed).
SB._closeSviFilmstrip = function (overlay, restore) {
    overlay = document.getElementById("shotDetailOverlay") || overlay;
    if (!overlay) return;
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
        // Base takes are the parentId:null roots (siblings of each other).
        var baseTakes = SB._sviSiblings(segs, sel.id);
        panel = SB._buildBaseEditorPanel({
            poseTag: actTag(shot.actionId) || '—',
            keywords: shot._videoKeywords || SB._buildVideoKeywords(shot),
            prompt: sel.prompt || "",
            frames: sel.frames || 81,
            done: sel.status === "done",
            isLast: isLast,
            takes: (baseTakes.length > 1) ? baseTakes.map(function (b, i) {
                return { id: b.id, label: "take " + (i + 1), selected: b.id === sel.id };
            }) : [],
        });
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
            '<label class="shot-field-label">Anchor <small>(SVI reference — click to select · ⛶ full size)</small></label>' +
            '<div class="svi-anchor-strip">' +
                SB._buildAnchorCandidates(path, sel, SB._currentStepImage(shot)).map(function (c) {
                    var on = (c.value === (sel.anchorSource || "initial"));
                    return '<div class="svi-anchor-thumb' + (on ? ' svi-anchor-thumb--sel' : '') + '" data-anchor="' + esc(c.value) + '" title="' + esc(c.label) + '">' +
                        '<img src="' + esc(SB.resolveImageUrl(c.imgUrl)) + '" alt="' + esc(c.label) + '" loading="lazy" />' +
                        '<span class="svi-anchor-lab">' + esc(c.label) + '</span>' +
                        '<button type="button" class="svi-anchor-zoom" data-anchor-zoom="' + esc(c.value) + '" title="View full size">⛶</button>' +
                    '</div>';
                }).join("") +
            '</div>' +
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
                SB._buildSviEngineSwitch("wan") +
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
    // Header engine switch: WAN = stay; LTX = leave the filmstrip and reveal the
    // LTX pane in the (restored) drawer, syncing the drawer's engine toggle.
    host.querySelectorAll('[data-svi-engine]').forEach(function (eb) {
        eb.addEventListener("click", function () {
            if (eb.dataset.sviEngine !== "ltx") return;  // already in the WAN view
            shot._videoEngine = "ltx";
            save();
            if (SB._closeSviFilmstrip) SB._closeSviFilmstrip(overlay, true);
            var ltxPane = overlay.querySelector("#shotVideoLtx");
            var wanPane = overlay.querySelector("#shotVideoWan");
            if (ltxPane) ltxPane.style.display = "";
            if (wanPane) wanPane.style.display = "none";
            overlay.querySelectorAll("[data-video-engine]").forEach(function (e) {
                e.classList.toggle("wan-engine-btn--active", e.dataset.videoEngine === "ltx");
            });
        });
    });

    // Shared edit-panel wiring — the base is NOT special. Editing a RENDERED (done)
    // node auto-forks a new take via _branchSviSegment (base → new root take,
    // segment → sibling), preserving the current one; further edits modify the new
    // pending take. cfg picks the selector prefix, the Enhance fn, the frames
    // default, the take-picker selector, and (base only) the legacy shot mirror
    // fields. Returns { fork } so each panel wires its extra fields through it.
    function wireSviPanel(cfg) {
        var didFork = false;
        var fork = function () {
            if (sel && sel.status === "done") {
                var n = SB._branchSviSegment(shot, sel.id);
                if (n) { shot._sviEditId = n.id; sel = n; didFork = true; }
            }
            return sel;
        };
        var promptEl = host.querySelector("." + cfg.prefix + "-prompt");
        if (promptEl) {
            promptEl.addEventListener("input", function () { fork(); sel.prompt = promptEl.value; sel.promptAuto = false; });
            promptEl.addEventListener("change", function () { if (cfg.mirrorPrompt) shot[cfg.mirrorPrompt] = promptEl.value; save(); if (didFork) reRender(); });
        }
        var framesEl = host.querySelector("." + cfg.prefix + "-frames");
        if (framesEl) framesEl.addEventListener("change", function () {
            fork();
            sel.frames = parseInt(framesEl.value, 10) || cfg.defaultFrames;
            if (cfg.mirrorFrames) shot[cfg.mirrorFrames] = sel.frames;
            save(); reRender();
        });
        var enhEl = host.querySelector("." + cfg.prefix + "-enhance");
        if (enhEl) enhEl.addEventListener("click", function () {
            // Re-render if editing a done node forked a take, so the new take shows in
            // the Take picker (like the other edits) — then enhance the re-rendered
            // panel so the "generating" state lands on it.
            fork();
            if (didFork) reRender();
            cfg.enhance(shotIdx, overlay, sel);
        });
        var takeEl = host.querySelector(cfg.takeSel);
        if (takeEl) takeEl.addEventListener("change", function () { SB._setActiveSviBranch(shot, takeEl.value); shot._sviEditId = takeEl.value; save(); reRender(); });
        // "＋ New take": fork a fresh take (no generate — the user runs Generate chain).
        var newTakeEl = host.querySelector("." + cfg.prefix + "-newtake");
        if (newTakeEl) newTakeEl.addEventListener("click", function () {
            var n = SB._branchSviSegment(shot, sel.id);
            if (n) { shot._sviEditId = n.id; save(); reRender(); }
        });
        // "↻ Redo": re-roll THIS node in place with a fresh seed, then generate. Only
        // shown when it's the last/only node, so nothing downstream is invalidated.
        var rerollEl = host.querySelector("." + cfg.prefix + "-reroll");
        if (rerollEl) rerollEl.addEventListener("click", function () {
            sel.seed = -1; sel.status = "pending";
            sel.clipUrl = null; sel.combinedUrl = null; sel.latentUrl = null;
            save();
            SB._startSviExtendChain(shotIdx, overlay);
        });
        return { fork: fork };
    }

    if (sel && sel.base) {
        // Base: shared prompt/frames/enhance/take/newtake/redo wiring (via wireSviPanel)
        // + mirror to the legacy shot seed fields (used when a fresh _sviSegments is
        // seeded). The base's only panel-specific field is Keywords.
        wireSviPanel({ prefix: "svi-base", enhance: SB._enhanceSviBasePrompt, defaultFrames: 81,
            mirrorPrompt: "_wanSviPrompt", mirrorFrames: "_wanSingleFrames", takeSel: ".svi-base-take-picker" });
        // Keywords are shot-level (LLM seed), not a per-take field → no fork.
        var bKw = host.querySelector(".svi-base-keywords");
        if (bKw) bKw.addEventListener("change", function () { shot._videoKeywords = bKw.value; save(); });
    }

    if (sel && !sel.base) {
        // Segment: shared wiring (via wireSviPanel) + the pose picker and Remove
        // (the base has neither: its pose comes from the shot, and the anchor is
        // permanent).
        var seg = wireSviPanel({ prefix: "svi-seg", enhance: SB._enhanceSviSegmentPrompt, defaultFrames: 33,
            takeSel: ".svi-take-picker" });
        var poseSel = host.querySelector(".svi-seg-pose");
        if (poseSel) poseSel.addEventListener("change", function () {
            seg.fork();
            sel.poseActionId = poseSel.value || null;
            if (sel.promptAuto !== false) { sel.prompt = SB._poseDesc2(actions, sel.poseActionId); sel.promptAuto = true; }
            save(); reRender();
        });
        host.querySelectorAll(".svi-anchor-thumb[data-anchor]").forEach(function (t) {
            t.addEventListener("click", function (e) {
                if (e.target.closest(".svi-anchor-zoom")) return;  // zoom handled below
                seg.fork();
                sel.anchorSource = t.dataset.anchor || "initial";
                save(); reRender();
            });
        });
        host.querySelectorAll(".svi-anchor-zoom[data-anchor-zoom]").forEach(function (z) {
            z.addEventListener("click", function (e) {
                e.stopPropagation();
                var cands = SB._buildAnchorCandidates(path, sel, SB._currentStepImage(shot));
                var c = null;
                for (var i = 0; i < cands.length; i++) { if (cands[i].value === z.dataset.anchorZoom) { c = cands[i]; break; } }
                if (c && SB._showRefViewLightbox) SB._showRefViewLightbox(SB.resolveImageUrl(c.imgUrl), c.label, "anchor");
            });
        });
        var rmBtn = host.querySelector(".svi-seg-remove");
        if (rmBtn) rmBtn.addEventListener("click", function () { SB._removeSviSegment(shot, sel.id); shot._sviEditId = null; save(); reRender(); });
    }
};

// Set the base/root pose from the shot, validate the active chain (prompts +
// LoRA mapping), and drive it — updating the shared preview/progress + per-segment
// status. Base prompt/frames are owned by the base node (filmstrip base panel).
SB._startSviExtendChain = function (shotIdx, overlay) {
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) return;
    var segs = SB._ensureSviSegments(shot);
    var path = SB._sviActivePath(segs, shot._sviActiveLeafId);
    var root = path[0];

    // Base/root: pose always comes from the shot. Prompt + frames are now owned
    // by the base node itself (edited in the filmstrip base panel), so they are no
    // longer read from the hidden WAN tab fields.
    if (root) {
        root.poseActionId = shot.actionId || null;
        root.poseAncestors = shot.actionAncestors || null;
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

    // Keep the filmstrip OPEN during generation — the gen preview/progress overlays
    // sit above it and are hidden on completion. (Previously we closed/reopened the
    // filmstrip, which desynced the Video tab and left the progress bar stuck.)
    SB._driveSviExtendChain(shotIdx, overlay, false);
};

// Shared driver: set up gen-tracking + the streamed-frame preview animator, wire
// the chain callbacks (progress / preview / status + finalize), and run the active
// chain via _runSviExtendChain (which SKIPS already-rendered nodes). Used by the
// fresh "Generate chain" path (_startSviExtendChain) AND by the page-refresh resume
// path (_resumeSviExtendChain). `resumed` suppresses the fresh path's
// force-open-detail + failure alert. `overlay` may be null (resume with no open
// detail); the finalize resolves the LIVE #shotDetailOverlay and only reopens the
// filmstrip when it is THIS shot's detail (overlay.dataset.shotIdx), so a
// background resume can't hijack another shot's open detail.
SB._driveSviExtendChain = function (shotIdx, overlay, resumed) {
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) return;
    var segs = SB._ensureSviSegments(shot);
    var path = SB._sviActivePath(segs, shot._sviActiveLeafId);
    var root = path[0];
    var total = path.length;

    var statusEl = overlay ? overlay.querySelector("#sviChainStatus") : null;
    var genBtn = overlay ? overlay.querySelector('[data-action="svi-generate-chain"]') : null;
    if (genBtn) genBtn.disabled = true;
    function setStatus(t) { if (statusEl && statusEl.isConnected) statusEl.textContent = t; }
    function $live(sel) { return (typeof document !== "undefined") ? document.querySelector(sel) : null; }

    // Resolve the live shot-detail overlay, but only when it is THIS shot's detail.
    function _liveOverlayForShot() {
        var ov = (overlay && overlay.isConnected) ? overlay
            : ((typeof document !== "undefined") ? document.getElementById("shotDetailOverlay") : null);
        return (ov && ov.isConnected && String(ov.dataset.shotIdx) === String(shotIdx)) ? ov : null;
    }

    // Where the live sampler preview renders. When the filmstrip is OPEN, render it
    // into the filmstrip HERO (the smaller combined-clip area) so the editor below
    // stays usable; otherwise (resume with the filmstrip closed) use the full-cover
    // gen-preview overlay. Returns a container that holds a single <img>.
    function _livePane() {
        var fs = $live("#shotSviFilmstrip");
        if (fs && fs.style.display && fs.style.display !== "none") {
            var hero = fs.querySelector(".svi-fs-hero");
            if (hero) {
                var live = hero.querySelector(".svi-fs-live");
                if (!live) {
                    live = document.createElement("div");
                    live.className = "svi-fs-live";
                    live.innerHTML = '<span class="svi-fs-live-cap">Live preview</span><img alt="Live preview" />';
                    hero.appendChild(live);
                }
                return live;
            }
        }
        var outer = $live("#shotVideoPreview");
        if (outer) outer.style.display = "";
        return outer;
    }

    // Loop the streamed sampler frames (animated preview) like the single-shot
    // WAN path, instead of just swapping the latest frame's src.
    var _previewAnimator = null;
    function _getSviAnim() {
        if (_previewAnimator && _previewAnimator._img && _previewAnimator._img.isConnected) return _previewAnimator;
        var pc = _livePane();
        if (!pc) return null;
        var pvEl = pc.querySelector("img");
        if (!pvEl) {
            pc.insertAdjacentHTML("beforeend", '<img alt="Live preview" />');
            pvEl = pc.querySelector("img");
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

    // The filmstrip stays OPEN during generation; the gen preview/progress overlays
    // sit above it (higher z-index) and are simply hidden on completion — no
    // close/reopen dance (which desynced the Video tab + left the progress bar
    // stuck over the editor). Hide the overlays + refresh the filmstrip in place.
    function _hideGenOverlays() {
        var p = $live("#shotVideoPreview"); if (p) p.style.display = "none";
        var pr = $live("#shotVideoProgress"); if (pr) pr.style.display = "none";
        var fs = $live("#shotSviFilmstrip");
        var live = fs && fs.querySelector(".svi-fs-live");
        if (live && live.parentNode) live.parentNode.removeChild(live);
    }
    function _showFilmstripResult(ov) {
        var fs = ov.querySelector("#shotSviFilmstrip");
        var fsOpen = !!(fs && fs.style.display && fs.style.display !== "none");
        if (fsOpen) { SB._renderSviExtendEditor(shotIdx, ov); }   // already open → just refresh
        else if (SB._openSviFilmstrip) { SB._openSviFilmstrip(shotIdx, ov); }  // resume → open it
    }

    // Once the whole chain finishes (or errors), ignore any trailing preview
    // events — a late VHS "executed" preview would otherwise re-create the
    // .svi-fs-live overlay on top of the freshly-rendered combined-clip hero and
    // sit there until the user navigates away and back.
    var _finished = false;

    SB._startGenTracking("WAN SVI Extend", { source: "shot", shotIdx: shotIdx });
    SB._runSviExtendChain(shotIdx, {
        onSegmentStart: function (pos) {
            setStatus("Segment " + (pos + 1) + "/" + total + "…");
            // Prep the live preview area (hero overlay when the filmstrip is open;
            // full-cover overlay otherwise).
            _livePane();
        },
        onProgress: function (pos, pct) {
            setStatus("Segment " + (pos + 1) + "/" + total + " — " + pct + "%");
            SB._updateMiniPreviewProgress(pct);
            // Only show the full-cover progress bar when the filmstrip is CLOSED; when
            // it's open the % rides #sviChainStatus (so the bar can't cover the editor).
            var fs = $live("#shotSviFilmstrip");
            if (fs && fs.style.display && fs.style.display !== "none") return;
            try {
                var bar = $live("#shotVideoProgress"); if (bar) bar.style.display = "";
                var fill = $live("#shotVideoProgressFill"); if (fill) fill.style.width = pct + "%";
                var pe = $live("#shotVideoProgressPct"); if (pe) pe.textContent = pct + "%";
                var lbl = $live("#shotVideoProgressLabel"); if (lbl) lbl.textContent = "Segment " + (pos + 1) + "/" + total;
            } catch (e) {}
        },
        onPreview: function (pos, url, pv) {
            if (_finished) return;  // chain done — drop trailing previews so they can't re-cover the hero
            SB._updateMiniPreviewImage(url, true);
            // VHS executed preview (already-animated gif/webp) — show directly.
            if (pv && pv.fromNode) {
                try {
                    var pc = _livePane();
                    if (!pc) return;
                    if (_previewAnimator) _previewAnimator.stop();
                    var img = pc.querySelector("img");
                    if (!img) { pc.insertAdjacentHTML("beforeend", '<img alt="Live preview" />'); img = pc.querySelector("img"); }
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
            _finished = true;
            SB._endGenTracking();
            if (_previewAnimator) { _previewAnimator.destroy(); _previewAnimator = null; }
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
            // Hide the gen overlays so the (still-open) filmstrip shows through,
            // then refresh board thumbnails + the filmstrip with the new clip.
            _hideGenOverlays();
            try { SB.renderStoryboardPreview(); } catch (e) {}
            var ov = _liveOverlayForShot();
            if (ov) {
                _showFilmstripResult(ov);
                if (SB.toast) SB.toast(resumed ? "Resumed generation finished" : "Segment generated");
            } else if (!resumed && SB.state.activeFeature === "storyboard") {
                // Fresh path only: the user navigated away mid-gen — reopen the
                // detail so they see the result. A background resume stays put.
                SB._showShotDetail(shotIdx);
            }
        },
        onError: function (pos, err) {
            _finished = true;
            SB._endGenTracking();
            if (_previewAnimator) { _previewAnimator.destroy(); _previewAnimator = null; }
            _hideGenOverlays();
            // Refresh the filmstrip so the user keeps access to the editor + can retry.
            var ov = _liveOverlayForShot();
            if (ov) _showFilmstripResult(ov);
            if (!resumed) alert("Segment " + (pos + 1) + " failed: " + (err && err.message ? err.message : err));
        },
    });
};

// Finalize a just-restored chain segment onto its node + report chain status.
// Pure over the segment tree (no DOM/network): finds the node by job.meta.segId,
// writes its extracted outputs (clip/combined/latent), marks it "done", and
// returns { node, hasPending, allDone, combinedUrl }. Returns null when the node
// can't be resolved (caller falls back to the generic restore save). This is the
// fix for the refresh desync: the generic resume saved the clip to the media step
// but never wrote it back onto the chain node, so the driver re-rendered the base.
// Exposed for unit testing.
SB._sviResumeApply = function (shot, job, result) {
    if (!shot || !job) return null;
    var segs = SB._ensureSviSegments(shot);
    var meta = job.meta || {};
    var node = SB._sviById(segs, meta.segId);
    if (!node) return null;
    var outputs = SB._extractSviSegmentOutputs((result && result.histData) || {}, job.promptId, meta.segmentIndex || 0);
    var videoFallback = (result && result.videoUrl) || null;
    node.clipUrl = outputs.clipUrl || videoFallback || node.clipUrl || null;
    node.combinedUrl = outputs.combinedUrl || videoFallback || node.combinedUrl || null;
    node.latentUrl = outputs.latentUrl || node.latentUrl || null;
    node.endFrameUrl = outputs.endFrameUrl || node.endFrameUrl || null;
    node.status = "done";
    try { SB.saveStoryboardShots(SB.state.storyboardShots); } catch (e) {}
    var path = SB._sviActivePath(segs, shot._sviActiveLeafId);
    var hasPending = path.some(function (n) {
        return !(n.status === "done" && n.combinedUrl && n.latentUrl);
    });
    var combinedUrl = null;
    for (var k = path.length - 1; k >= 0; k--) { if (path[k].combinedUrl) { combinedUrl = path[k].combinedUrl; break; } }
    return { node: node, hasPending: hasPending, allDone: !hasPending, combinedUrl: combinedUrl };
};

// Resume an SVI extend chain after a page refresh: finalize the restored segment's
// node (so the driver no longer thinks it's un-rendered), then drive the active
// chain — which continues any remaining pending segments, or just finalizes the UI
// if this was the last. Returns true when it handled the job (so jobs.js skips its
// generic single-clip save), false to fall back. Called from jobs.js
// _applyRestoredResult for wan_svi jobs carrying meta.sviExtend.
SB._resumeSviExtendChain = function (job, result) {
    if (!job || !job.meta || !job.meta.sviExtend) return false;
    if (job.shotIdx == null || job.shotIdx < 0) return false;
    var shot = SB.state.storyboardShots[job.shotIdx];
    if (!shot) return false;
    var applied = SB._sviResumeApply(shot, job, result);
    if (!applied) return false;
    var liveOverlay = (typeof document !== "undefined") ? document.getElementById("shotDetailOverlay") : null;
    var overlay = (liveOverlay && String(liveOverlay.dataset.shotIdx) === String(job.shotIdx)) ? liveOverlay : null;
    SB._driveSviExtendChain(job.shotIdx, overlay, true);
    return true;
};

// Subscribe the filmstrip HERO live preview (.svi-fs-live) to a RESUMED in-flight
// job's frames + progress. After a refresh, restoreActiveJob can only paste the job's
// old previewUrl — a dead blob: URL — so it never animates until the segment
// completes. This bridges the live jobs event stream (re-fed by jobs._restore's WS
// re-track) to the hero preview, animating it during the resumed segment. Self-cleans
// when the filmstrip/preview is gone (detail closed, switched to LTX) or the job
// completes (the chain driver then owns the preview for subsequent segments).
SB._subscribeResumePreview = function (job) {
    if (!job || !SB.jobs || !SB.jobs.on || typeof document === "undefined") return;
    var anim = null;
    var offs = [];
    function cleanup() {
        offs.forEach(function (f) { try { f(); } catch (e) {} });
        offs = [];
        if (anim) { try { anim.destroy(); } catch (e) {} anim = null; }
    }
    // Resolve (creating if needed) the live-preview <img> in the filmstrip hero.
    // Returns null when the filmstrip isn't open (detail closed / switched to LTX).
    function liveImg() {
        var fs = document.getElementById("shotSviFilmstrip");
        if (!fs || !fs.style.display || fs.style.display === "none") return null;
        var hero = fs.querySelector(".svi-fs-hero");
        if (!hero) return null;
        var live = hero.querySelector(".svi-fs-live");
        if (!live) {
            live = document.createElement("div");
            live.className = "svi-fs-live";
            live.innerHTML = '<span class="svi-fs-live-cap">Live preview</span><img alt="Live preview" />';
            hero.appendChild(live);
        }
        var img = live.querySelector("img");
        return (img && img.isConnected) ? img : null;
    }
    offs.push(SB.jobs.on("preview", function (j, data) {
        if (!j || j.id !== job.id || !data || !data.url) return;
        var img = liveImg();
        if (!img) { cleanup(); return; }  // filmstrip closed / detail rebuilt
        if (data.fromNode) {            // VHS gif/webp — show directly
            if (anim) { try { anim.stop(); } catch (e) {} }
            img.src = data.url;
            return;
        }
        if (!anim || anim._img !== img) {
            if (anim) { try { anim.destroy(); } catch (e) {} }
            anim = new SB.PreviewAnimator(img, { fps: 12 });
        }
        anim.addFrame(data.url);
    }));
    offs.push(SB.jobs.on("progress", function (j) {
        if (!j || j.id !== job.id) return;
        if (!liveImg()) { cleanup(); return; }
        var st = document.getElementById("sviChainStatus");
        if (st && st.isConnected) st.textContent = "Resuming… " + (j.percent || 0) + "%";
    }));
    offs.push(SB.jobs.on("complete", function (j) { if (j && j.id === job.id) cleanup(); }));
    offs.push(SB.jobs.on("error", function (j) { if (j && j.id === job.id) cleanup(); }));
};


