/**
 * shot-wan-svi.js — Wan SVI chain video generation UI.
 *
 * Storyboard-level drag-select: users click/shift-click/drag across shot
 * cards in the storyboard grid to select consecutive shots.  Each adjacent
 * pair of selected shots becomes a video segment with its own prompt.
 *
 * Single-shot mode: when exactly 1 shot is selected the user picks
 * "first frame" or "last frame" and provides a single prompt.
 *
 * The inline chain editor panel appears below the storyboard board when
 * shots are selected, with per-segment prompt textareas and a generate button.
 */
window.SB = window.SB || {};

/* ================================================================
   STATE
   ================================================================ */

SB._wanSvi = {
    active: false,              // SVI selection mode on/off
    selectedIndices: [],        // sorted array of selected shot indices
    dragStart: null,            // index where mouse-down started (for drag-select)
    dragging: false,            // currently dragging?
    engine: "wan_svi",          // "wan_svi" or "ltx_chain"
};

/* ================================================================
   TOGGLE SVI SELECTION MODE
   ================================================================ */

SB._toggleWanSviMode = function () {
    var st = SB._wanSvi;
    st.active = !st.active;
    st.selectedIndices = [];
    st.dragStart = null;
    st.dragging = false;

    var board = SB.$("#generationPanel").querySelector(".board");
    if (!board) return;

    // Toggle class on the board for styling hooks
    board.classList.toggle("board--svi-mode", st.active);

    // Toggle header button highlight
    var btn = SB.$("#generationPanel").querySelector("#wanSviModeBtn");
    if (btn) btn.classList.toggle("active", st.active);

    // Remove any existing chain editor
    var existing = SB.$("#generationPanel").querySelector(".wan-chain-editor");
    if (existing) existing.remove();

    // Clear card selection highlights
    board.querySelectorAll(".card-pol--selected").forEach(function (c) {
        c.classList.remove("card-pol--selected");
    });

    if (st.active) {
        // Disable normal card dragging while in SVI mode
        board.querySelectorAll(".card-pol[draggable]").forEach(function (c) {
            c.setAttribute("draggable", "false");
            c.dataset.wasDraggable = "true";
        });
        _bindSviSelection(board);
    } else {
        // Restore normal dragging
        board.querySelectorAll(".card-pol[data-was-draggable]").forEach(function (c) {
            c.setAttribute("draggable", "true");
            delete c.dataset.wasDraggable;
        });
        _unbindSviSelection(board);
    }
};

/* ================================================================
   SELECTION LOGIC  (click / shift-click / drag)
   ================================================================ */

var _sviHandlers = {};  // store references for unbinding

function _bindSviSelection(board) {
    var cards = board.querySelectorAll(".card-pol[data-shot-idx]");

    _sviHandlers.mousedown = function (e) {
        var card = e.target.closest(".card-pol[data-shot-idx]");
        if (!card) return;
        // Don't interfere with delete button
        if (e.target.closest(".card-del")) return;

        var idx = parseInt(card.dataset.shotIdx, 10);
        var shot = SB.state.storyboardShots[idx];
        if (!shot || !SB._bestImage(shot)) return;  // need an image

        e.preventDefault();
        var st = SB._wanSvi;

        if (e.shiftKey && st.selectedIndices.length > 0) {
            // Shift-click: extend selection from last selected to this index
            var last = st.selectedIndices[st.selectedIndices.length - 1];
            var lo = Math.min(last, idx);
            var hi = Math.max(last, idx);
            st.selectedIndices = [];
            for (var i = lo; i <= hi; i++) {
                if (SB.state.storyboardShots[i] && SB._bestImage(SB.state.storyboardShots[i])) {
                    st.selectedIndices.push(i);
                }
            }
        } else {
            // Normal click: start drag-select
            st.dragStart = idx;
            st.dragging = true;
            st.selectedIndices = [idx];
        }
        _refreshSelectionUI(board);
    };

    _sviHandlers.mouseover = function (e) {
        var st = SB._wanSvi;
        if (!st.dragging) return;
        var card = e.target.closest(".card-pol[data-shot-idx]");
        if (!card) return;
        var idx = parseInt(card.dataset.shotIdx, 10);

        // Build range from dragStart to current
        var lo = Math.min(st.dragStart, idx);
        var hi = Math.max(st.dragStart, idx);
        st.selectedIndices = [];
        for (var i = lo; i <= hi; i++) {
            if (SB.state.storyboardShots[i] && SB.state.storyboardShots[i].imageUrl) {
                st.selectedIndices.push(i);
            }
        }
        _refreshSelectionUI(board);
    };

    _sviHandlers.mouseup = function () {
        var st = SB._wanSvi;
        if (st.dragging) {
            st.dragging = false;
            st.dragStart = null;
            // Show/update chain editor if we have a valid selection
            _showChainEditor(board);
        }
    };

    board.addEventListener("mousedown", _sviHandlers.mousedown);
    board.addEventListener("mouseover", _sviHandlers.mouseover);
    document.addEventListener("mouseup", _sviHandlers.mouseup);
}

function _unbindSviSelection(board) {
    if (_sviHandlers.mousedown) board.removeEventListener("mousedown", _sviHandlers.mousedown);
    if (_sviHandlers.mouseover) board.removeEventListener("mouseover", _sviHandlers.mouseover);
    if (_sviHandlers.mouseup) document.removeEventListener("mouseup", _sviHandlers.mouseup);
    _sviHandlers = {};
}

function _refreshSelectionUI(board) {
    var st = SB._wanSvi;
    // Update card highlights
    board.querySelectorAll(".card-pol[data-shot-idx]").forEach(function (c) {
        var idx = parseInt(c.dataset.shotIdx, 10);
        c.classList.toggle("card-pol--selected", st.selectedIndices.indexOf(idx) >= 0);
    });
}

/* ================================================================
   CHAIN EDITOR PANEL (appears below the board)
   ================================================================ */

function _showChainEditor(board) {
    var st = SB._wanSvi;
    var esc = SB.escapeHtml;
    var indices = st.selectedIndices;
    var shots = SB.state.storyboardShots;

    // Re-render to get the SVI group wrapper in place
    SB.renderStoryboardPreview();
    // Re-grab board after re-render
    board = SB.$("#generationPanel").querySelector(".board");
    if (!board) return;
    // Re-apply SVI mode class and selection UI
    board.classList.add("board--svi-mode");
    _refreshSelectionUI(board);
    // Re-bind selection handlers
    _unbindSviSelection(board);
    _bindSviSelection(board);

    // Find the editor slot inside the SVI group
    var editorSlot = board.querySelector(".svi-group-editor-slot");
    if (!editorSlot && indices.length === 0) return;

    // Remove any existing editor
    var existing = board.querySelector(".wan-chain-editor");
    if (existing) existing.remove();

    if (indices.length === 0) return;

    var panel = document.createElement("div");
    panel.className = "wan-chain-editor";

    var html = '';

    // Engine toggle (shared by single and multi)
    var eng = st.engine || "wan_svi";
    var engineHtml = '<div class="wan-engine-toggle">' +
        '<button class="wan-engine-btn' + (eng === "wan_svi" ? " wan-engine-btn--active" : "") + '" data-engine="wan_svi">WAN SVI</button>' +
        '<button class="wan-engine-btn' + (eng === "ltx_chain" ? " wan-engine-btn--active" : "") + '" data-engine="ltx_chain">LTX Chain</button>' +
    '</div>';

    if (indices.length === 1) {
        // ── Single-shot mode ──
        var shotIdx = indices[0];
        var shot = shots[shotIdx];
        var engineLabel = eng === "ltx_chain" ? "LTX Chain" : "Wan SVI";
        html += '<div class="wan-chain-header">' +
            '<span class="wan-chain-title">' + engineLabel + ' — Shot ' + (shotIdx + 1) + ' (single)</span>' +
            engineHtml +
            '<button class="wan-chain-close" title="Close">&times;</button>' +
        '</div>';
        html += '<div class="wan-single-mode">' +
            '<label class="shot-field-label">Use image as:</label>' +
            '<div class="wan-mode-toggle">' +
                '<button class="wan-mode-btn wan-mode-btn--active" data-mode="first_frame">First Frame</button>' +
                '<button class="wan-mode-btn" data-mode="last_frame">Last Frame</button>' +
            '</div>' +
        '</div>';
        html += '<div class="wan-segment-prompt">' +
            '<label class="shot-field-label">Video Prompt</label>' +
            '<textarea class="wan-prompt-input" data-segment="0" rows="2" ' +
                'placeholder="Describe the motion / scene...">' +
                esc(shot._wanSviPrompt || '') +
            '</textarea>' +
        '</div>';
    } else {
        // ── Multi-shot mode ──
        var numSegments = indices.length - 1;
        var engineLabel = eng === "ltx_chain" ? "LTX Chain" : "Wan SVI Chain";
        html += '<div class="wan-chain-header">' +
            '<span class="wan-chain-title">' + engineLabel + ' — ' + numSegments + ' segment' + (numSegments > 1 ? 's' : '') +
                ' (shots ' + (indices[0] + 1) + '–' + (indices[indices.length - 1] + 1) + ')</span>' +
            engineHtml +
            '<button class="wan-chain-close" title="Close">&times;</button>' +
        '</div>';

        // LTX chain: single global prompt + per-segment frame sliders
        // WAN SVI: per-segment prompts + per-segment frame sliders
        if (eng === "ltx_chain") {
            // Retrieve stored global LTX prompt from first shot
            var ltxPrompt = shots[indices[0]]._ltxChainPrompt || '';
            html += '<div class="wan-segment-prompt">' +
                '<label class="shot-field-label">Video Prompt (entire sequence)</label>' +
                '<textarea class="wan-prompt-input ltx-global-prompt" data-segment="global" rows="3" ' +
                    'placeholder="Describe the full video sequence...">' +
                    esc(ltxPrompt) +
                '</textarea>' +
            '</div>';
        }

        for (var s = 0; s < numSegments; s++) {
            var fromIdx = indices[s];
            var toIdx = indices[s + 1];
            var fromShot = shots[fromIdx];
            var toShot = shots[toIdx];
            var fromThumb = fromShot.imageUrl ? SB.resolveImageUrl(SB._bestImage(fromShot)) : '';
            var toThumb = toShot.imageUrl ? SB.resolveImageUrl(SB._bestImage(toShot)) : '';
            // LTX uses larger default frame counts
            var defaultFrames = eng === "ltx_chain" ? 73 : 33;
            var storedFrames = (fromShot._wanSviFrames && fromShot._wanSviFrames[toIdx]) || defaultFrames;
            var sliderMin = eng === "ltx_chain" ? 25 : 9;
            var sliderMax = eng === "ltx_chain" ? 300 : 81;
            var sliderStep = eng === "ltx_chain" ? 1 : 8;

            html += '<div class="wan-segment">' +
                '<div class="wan-segment-header">' +
                    '<div class="wan-segment-thumbs">' +
                        (fromThumb ? '<img src="' + esc(fromThumb) + '" class="wan-seg-thumb" />' : '') +
                        '<span class="wan-seg-arrow">&rarr;</span>' +
                        (toThumb ? '<img src="' + esc(toThumb) + '" class="wan-seg-thumb" />' : '') +
                    '</div>' +
                    '<span class="wan-segment-label">Segment ' + (s + 1) + ': Shot ' + (fromIdx + 1) + ' &rarr; ' + (toIdx + 1) + '</span>' +
                    '<div class="wan-segment-frames">' +
                        '<label class="wan-frame-label">Frames:</label>' +
                        '<input type="range" class="wan-frame-slider" data-from="' + fromIdx + '" data-to="' + toIdx + '" ' +
                            'min="' + sliderMin + '" max="' + sliderMax + '" step="' + sliderStep + '" value="' + storedFrames + '" />' +
                        '<span class="wan-frame-value">' + storedFrames + '</span>' +
                    '</div>' +
                '</div>';

            // Per-segment prompt (WAN SVI only)
            if (eng !== "ltx_chain") {
                html += '<textarea class="wan-prompt-input" data-segment="' + s + '" rows="2" ' +
                    'placeholder="Prompt for this segment...">' +
                    esc(_getStoredSegmentPrompt(fromIdx, toIdx) || '') +
                '</textarea>';
            }

            html += '</div>';
        }
    }

    // Progress area (hidden until generation starts)
    html += '<div class="wan-chain-progress" id="wanChainProgress" style="display:none;">' +
        '<div class="shot-video-progress-label" id="wanChainProgressLabel">Generating...</div>' +
        '<div class="shot-video-progress-track">' +
            '<div class="shot-video-progress-fill" id="wanChainProgressFill"></div>' +
        '</div>' +
        '<div class="shot-video-progress-pct" id="wanChainProgressPct"></div>' +
    '</div>';

    // Preview area
    html += '<div class="wan-svi-preview" id="wanChainPreview" style="display:none;">' +
        '<img id="wanChainPreviewImg" alt="Preview" style="max-width:100%;max-height:200px;object-fit:contain;border-radius:0.4rem;" />' +
    '</div>';

    // Actions
    html += '<div class="wan-chain-actions">' +
        '<button class="btn btn-primary btn-small" id="wanChainGenerate">' +
            SB.icon("play", 14) + ' Generate' +
        '</button>' +
        '<span class="shot-video-status" id="wanChainStatus"></span>' +
    '</div>';

    panel.innerHTML = html;

    // Insert into the group's editor slot (inline below grouped shots)
    if (editorSlot) {
        editorSlot.appendChild(panel);
    } else {
        // Fallback: insert after the board
        var genPanel = SB.$("#generationPanel");
        var boardEl = genPanel.querySelector(".board");
        if (boardEl && boardEl.nextSibling) {
            genPanel.insertBefore(panel, boardEl.nextSibling);
        } else {
            genPanel.appendChild(panel);
        }
    }

    // Wire close button
    panel.querySelector(".wan-chain-close").addEventListener("click", function () {
        st.selectedIndices = [];
        SB.renderStoryboardPreview();
        // Re-activate SVI mode after re-render
        board = SB.$("#generationPanel").querySelector(".board");
        if (board) {
            board.classList.add("board--svi-mode");
            _unbindSviSelection(board);
            _bindSviSelection(board);
        }
    });

    // Wire engine toggle
    panel.querySelectorAll(".wan-engine-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
            var newEngine = btn.dataset.engine;
            if (newEngine === st.engine) return;
            st.engine = newEngine;
            // Re-show the editor with the new engine
            _showChainEditor(board);
        });
    });

    // Wire single-shot mode toggle
    var modeBtns = panel.querySelectorAll(".wan-mode-btn");
    modeBtns.forEach(function (btn) {
        btn.addEventListener("click", function () {
            modeBtns.forEach(function (b) { b.classList.remove("wan-mode-btn--active"); });
            btn.classList.add("wan-mode-btn--active");
        });
    });

    // Wire frame sliders
    panel.querySelectorAll(".wan-frame-slider").forEach(function (slider) {
        slider.addEventListener("input", function () {
            var fromIdx = parseInt(slider.dataset.from, 10);
            var toIdx = parseInt(slider.dataset.to, 10);
            var val = parseInt(slider.value, 10);
            // Update display
            var valSpan = slider.parentElement.querySelector(".wan-frame-value");
            if (valSpan) valSpan.textContent = val;
            // Update frame connector in the group
            var conn = board.querySelector('.svi-frame-connector[data-from="' + fromIdx + '"][data-to="' + toIdx + '"]');
            if (conn) {
                var countEl = conn.querySelector(".svi-frame-count");
                if (countEl) countEl.textContent = val + "f";
            }
            // Persist on shot
            var fromShot = SB.state.storyboardShots[fromIdx];
            if (fromShot) {
                if (!fromShot._wanSviFrames) fromShot._wanSviFrames = {};
                fromShot._wanSviFrames[toIdx] = val;
            }
        });
    });

    // Wire generate button — dispatch to the right engine
    panel.querySelector("#wanChainGenerate").addEventListener("click", function () {
        if (st.engine === "ltx_chain") {
            _startLtxChainGeneration(panel, board);
        } else {
            _startWanSviGeneration(panel, board);
        }
    });

    // Restore active job if present
    _restoreWanSviChainJob(panel);

    // Scroll to editor
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ================================================================
   STORED SEGMENT PROMPTS  (persisted on shot objects)
   ================================================================ */

function _getStoredSegmentPrompt(fromIdx, toIdx) {
    var shot = SB.state.storyboardShots[fromIdx];
    if (!shot) return '';
    var prompts = shot._wanSegmentPrompts || {};
    return prompts[toIdx] || '';
}

function _saveSegmentPrompts(indices, panel) {
    var shots = SB.state.storyboardShots;
    var textareas = panel.querySelectorAll(".wan-prompt-input");

    if (indices.length === 1) {
        // Single-shot: store on the shot itself
        var shot = shots[indices[0]];
        if (shot && textareas[0]) {
            shot._wanSviPrompt = textareas[0].value.trim();
        }
    } else {
        // Multi-shot: store per-segment on each "from" shot
        for (var s = 0; s < indices.length - 1; s++) {
            var fromShot = shots[indices[s]];
            if (!fromShot) continue;
            if (!fromShot._wanSegmentPrompts) fromShot._wanSegmentPrompts = {};
            fromShot._wanSegmentPrompts[indices[s + 1]] = textareas[s] ? textareas[s].value.trim() : '';
        }
    }
    SB.saveStoryboardShots(shots);
}

/* ================================================================
   GENERATION
   ================================================================ */

function _startWanSviGeneration(panel, board) {
    var st = SB._wanSvi;
    var indices = st.selectedIndices.slice();
    var shots = SB.state.storyboardShots;
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();

    if (!apiBase || !comfy) {
        alert("Configure backend API and ComfyUI URL first.");
        return;
    }

    // Collect prompts
    var textareas = panel.querySelectorAll(".wan-prompt-input");
    var prompts = [];
    for (var i = 0; i < textareas.length; i++) {
        var val = textareas[i].value.trim();
        if (!val) {
            alert("Please fill in all segment prompts.");
            return;
        }
        prompts.push(val);
    }

    // Collect image URLs
    var imageUrls = [];
    for (var j = 0; j < indices.length; j++) {
        var shot = shots[indices[j]];
        if (!shot || !SB._bestImage(shot)) {
            alert("Shot " + (indices[j] + 1) + " has no image.");
            return;
        }
        imageUrls.push(SB._bestImage(shot));
    }

    // Single-shot mode
    var singleShotMode = null;
    if (indices.length === 1) {
        var activeMode = panel.querySelector(".wan-mode-btn--active");
        singleShotMode = activeMode ? activeMode.dataset.mode : "first_frame";
    }

    // Save prompts for persistence
    _saveSegmentPrompts(indices, panel);

    // Gather settings
    var vs = SB.loadSettings();

    // Get frame length from slider (use first slider value, or fallback to settings)
    var frameSlider = panel.querySelector(".wan-frame-slider");
    var segLength = frameSlider ? parseInt(frameSlider.value, 10) : (vs.wanLength || 33);
    // Save frame settings on shots
    if (indices.length > 1) {
        for (var fi = 0; fi < indices.length - 1; fi++) {
            var fShot = shots[indices[fi]];
            if (fShot) {
                if (!fShot._wanSviFrames) fShot._wanSviFrames = {};
                var fSlider = panel.querySelector('.wan-frame-slider[data-from="' + indices[fi] + '"]');
                if (fSlider) fShot._wanSviFrames[indices[fi + 1]] = parseInt(fSlider.value, 10);
            }
        }
        SB.saveStoryboardShots(shots);
    }

    var body = {
        shot_image_urls: imageUrls,
        segment_prompts: prompts,
        single_shot_mode: singleShotMode,
        seed: vs.wanSeed || -1,
        megapixels: vs.wanMegapixels,
        length: segLength,
        segment_lengths: (function () {
            var sl = [];
            var allSliders = panel.querySelectorAll(".wan-frame-slider");
            for (var sli = 0; sli < allSliders.length; sli++) sl.push(parseInt(allSliders[sli].value, 10) || 33);
            return sl.length > 1 ? sl : undefined;
        })(),
        high_steps: vs.wanHighSteps,
        low_steps: vs.wanLowSteps,
        cfg: vs.wanCfg,
        motion_latent_count: vs.wanMotionLatentCount,
        slots_to_cut: vs.wanSlotsToCut,
        frame_rate: vs.wanFrameRate,
        crf: vs.wanCrf,
    };
    if (vs.wanHighNoiseUnet) body.high_noise_unet = vs.wanHighNoiseUnet;
    if (vs.wanLowNoiseUnet) body.low_noise_unet = vs.wanLowNoiseUnet;

    // Disable button
    var genBtn = panel.querySelector("#wanChainGenerate");
    var statusEl = panel.querySelector("#wanChainStatus");
    if (genBtn) { genBtn.disabled = true; genBtn.textContent = "Queuing..."; }
    if (statusEl) statusEl.textContent = "";

    var firstShotIdx = indices[0];
    var numSegments = indices.length <= 1 ? 1 : indices.length - 1;
    var segmentVideoUrls = [];
    var uploadedFilenames = null;  // re-use after first segment upload

    function $p(sel) { return document.querySelector(sel); }
    var _sviAnimator = null;

    function _getSviAnimator() {
        if (_sviAnimator) return _sviAnimator;
        var pc = $p("#wanChainPreview");
        if (!pc) return null;
        pc.style.display = "";
        var pvEl = pc.querySelector("#wanChainPreviewImg");
        if (!pvEl || pvEl.tagName !== "IMG") {
            pc.innerHTML = '<img id="wanChainPreviewImg" alt="Preview" style="max-width:100%;max-height:200px;object-fit:contain;border-radius:0.4rem;" />';
            pvEl = pc.querySelector("#wanChainPreviewImg");
        }
        _sviAnimator = new SB.PreviewAnimator(pvEl, { fps: 12 });
        return _sviAnimator;
    }

    SB._startGenTracking("WAN SVI", { source: "shot", shotIdx: firstShotIdx });

    // Queue segments one at a time — segment N waits for segment N-1 to complete
    // so that SaveLatent/LoadLatent chaining works.
    function _queueSegment(segIdx) {
        var segBody = Object.assign({}, body, {
            segment_index: segIdx,
        });
        if (uploadedFilenames) segBody.uploaded_filenames = uploadedFilenames;

        if (genBtn) genBtn.textContent = "Segment " + (segIdx + 1) + "/" + numSegments + "...";
        if (statusEl) statusEl.textContent = "Queuing segment " + (segIdx + 1);

        fetch(apiBase + "/api/video/wan-svi-chain", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify(segBody),
        })
        .then(function (res) { return res.json().then(function (d) { return { ok: res.ok, data: d }; }); })
        .then(function (result) {
            if (!result.ok) throw new Error(result.data.error || "HTTP error");
            var data = result.data;

            // Save uploaded filenames from first segment for re-use
            if (!uploadedFilenames && data.uploaded_filenames) {
                uploadedFilenames = data.uploaded_filenames;
            }

            if (statusEl) statusEl.textContent = "Seg " + (segIdx + 1) + "/" + numSegments;

            // Reset preview animator for this segment
            if (_sviAnimator) { _sviAnimator.destroy(); _sviAnimator = null; }

            SB.jobs.start({
                type: "wan_svi", shotIdx: firstShotIdx, comfyUrl: comfy,
                clientId: data.client_id, promptId: data.prompt_id,
                meta: { segmentIndex: segIdx, numSegments: numSegments, selectedIndices: indices },
                onProgress: function (job, info) {
                    if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                    SB._updateMiniPreviewProgress(info.percent || 0);
                    var pct = info.totalSteps > 0 ? Math.round((info.step / info.totalSteps) * 100) : (info.percent || 0);
                    job.percent = pct;
                    try {
                        var bar = $p("#wanChainProgress"); if (bar) bar.style.display = "";
                        var fill = $p("#wanChainProgressFill"); if (fill) fill.style.width = pct + "%";
                        var pctEl = $p("#wanChainProgressPct"); if (pctEl) pctEl.textContent = pct + "%";
                        var lbl = $p("#wanChainProgressLabel");
                        if (lbl) lbl.textContent = "Seg " + (segIdx + 1) + "/" + numSegments + " — step " + info.step + "/" + info.totalSteps;
                        var stEl = $p("#wanChainStatus"); if (stEl) stEl.textContent = "Seg " + (segIdx + 1) + ": " + pct + "%";
                    } catch (e) {}
                },
                onPreview: function (job, pvData) {
                    if (!pvData || !pvData.url) return;
                    if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                    SB._updateMiniPreviewImage(pvData.url, true);
                    var d = pvData;
                    if (d.fromNode) {
                        try {
                            var pc = $p("#wanChainPreview");
                            if (!pc) return;
                            pc.style.display = "";
                            if (_sviAnimator) { _sviAnimator.stop(); }
                            var pvEl = pc.querySelector("#wanChainPreviewImg");
                            if (!pvEl || pvEl.tagName !== "IMG") {
                                pc.innerHTML = '<img id="wanChainPreviewImg" alt="Preview" style="max-width:100%;max-height:200px;object-fit:contain;border-radius:0.4rem;" />';
                                pvEl = pc.querySelector("#wanChainPreviewImg");
                            }
                            pvEl.src = d.url;
                        } catch (e) {}
                        return;
                    }
                    var anim = _getSviAnimator();
                    if (anim) anim.addFrame(d.url);
                },
                onComplete: function (job, result) {
                    // Collect this segment's video URL
                    if (result.videoUrl) segmentVideoUrls.push(result.videoUrl);

                    var nextSeg = segIdx + 1;
                    if (nextSeg < numSegments) {
                        // Queue next segment
                        _queueSegment(nextSeg);
                    } else {
                        // All segments done
                        SB._endGenTracking();
                        if (_sviAnimator) { _sviAnimator.destroy(); _sviAnimator = null; }

                        // Use the last segment's video URL (or all of them)
                        var lastVideoUrl = segmentVideoUrls.length ? segmentVideoUrls[segmentVideoUrls.length - 1] : null;
                        if (lastVideoUrl) {
                            var firstShot = SB.state.storyboardShots[firstShotIdx];
                            if (firstShot) {
                                firstShot.wanSviVideoUrl = lastVideoUrl;
                                firstShot.wanSviSegmentVideos = segmentVideoUrls.slice();
                                SB.saveStoryboardShots(SB.state.storyboardShots);
                            }
                            SB.assets.addVideo(firstShot.imageUrl, lastVideoUrl, prompts.join(" | "));
                        }

                        if (SB.state.activeFeature === "storyboard") {
                            SB.renderStoryboardPreview();
                            SB._wanSvi.active = false;
                            SB._toggleWanSviMode();
                        }
                    }
                },
                onError: function (job) {
                    SB._endGenTracking();
                    if (_sviAnimator) { _sviAnimator.destroy(); _sviAnimator = null; }
                    try {
                        var stEl = $p("#wanChainStatus");
                        if (stEl) stEl.textContent = "Error (seg " + (segIdx + 1) + ")";
                        var btn = $p("#wanChainGenerate");
                        if (btn) { btn.disabled = false; btn.innerHTML = SB.icon("play", 14) + " Generate"; }
                    } catch (e) {}
                },
            });
        })
        .catch(function (err) {
            console.error("Wan SVI segment error:", err);
            SB._endGenTracking();
            if (statusEl) statusEl.textContent = "Error: " + err.message;
            if (genBtn) { genBtn.disabled = false; genBtn.innerHTML = SB.icon("play", 14) + " Generate"; }
        });
    }

    // Kick off with segment 0
    _queueSegment(0);
}

/* ================================================================
   LTX CHAIN GENERATION
   ================================================================ */

function _startLtxChainGeneration(panel, board) {
    var st = SB._wanSvi;
    var indices = st.selectedIndices.slice();
    var shots = SB.state.storyboardShots;
    var comfy = SB.getComfyUrl();
    var apiBase = SB.getApiBaseUrl();

    if (!apiBase || !comfy) {
        alert("Configure backend API and ComfyUI URL first.");
        return;
    }

    // Collect prompt
    var prompt = '';
    var globalPromptEl = panel.querySelector(".ltx-global-prompt");
    if (globalPromptEl) {
        prompt = globalPromptEl.value.trim();
    } else {
        // Single-shot: use the first textarea
        var ta = panel.querySelector(".wan-prompt-input");
        if (ta) prompt = ta.value.trim();
    }
    if (!prompt) {
        alert("Please enter a video prompt.");
        return;
    }

    // Save global prompt on first shot
    var firstShot = shots[indices[0]];
    if (firstShot) firstShot._ltxChainPrompt = prompt;

    // Collect image URLs
    var imageUrls = [];
    for (var j = 0; j < indices.length; j++) {
        var shot = shots[indices[j]];
        if (!shot || !SB._bestImage(shot)) {
            alert("Shot " + (indices[j] + 1) + " has no image.");
            return;
        }
        imageUrls.push(SB._bestImage(shot));
    }

    // Single-shot mode
    var singleShotMode = null;
    if (indices.length === 1) {
        var activeMode = panel.querySelector(".wan-mode-btn--active");
        singleShotMode = activeMode ? activeMode.dataset.mode : "first_frame";
    }

    // Collect per-segment frame lengths from sliders
    var segmentLengths = [];
    var allSliders = panel.querySelectorAll(".wan-frame-slider");
    for (var sli = 0; sli < allSliders.length; sli++) {
        segmentLengths.push(parseInt(allSliders[sli].value, 10) || 73);
    }

    // Save frame settings on shots
    if (indices.length > 1) {
        for (var fi = 0; fi < indices.length - 1; fi++) {
            var fShot = shots[indices[fi]];
            if (fShot) {
                if (!fShot._wanSviFrames) fShot._wanSviFrames = {};
                var fSlider = panel.querySelector('.wan-frame-slider[data-from="' + indices[fi] + '"]');
                if (fSlider) fShot._wanSviFrames[indices[fi + 1]] = parseInt(fSlider.value, 10);
            }
        }
    }
    SB.saveStoryboardShots(shots);

    // Gather settings
    var vs = SB.loadSettings();

    var body = {
        shot_image_urls: imageUrls,
        prompt: prompt,
        single_shot_mode: singleShotMode,
        seed: vs.ltxSeed || -1,
        segment_lengths: segmentLengths.length ? segmentLengths : undefined,
        width: vs.ltxWidth || 1280,
        height: vs.ltxHeight || 720,
        frame_rate: vs.ltxFrameRate || 24,
        cfg: vs.ltxCfg,
    };
    if (vs.ltxUnetName) body.unet_name = vs.ltxUnetName;
    if (vs.ltxSigmas) body.sigmas = vs.ltxSigmas;
    if (vs.ltxLora1Name) { body.lora_1_name = vs.ltxLora1Name; body.lora_1_strength = vs.ltxLora1Strength; }
    if (vs.ltxLora2Name) { body.lora_2_name = vs.ltxLora2Name; body.lora_2_strength = vs.ltxLora2Strength; }

    // Disable button
    var genBtn = panel.querySelector("#wanChainGenerate");
    var statusEl = panel.querySelector("#wanChainStatus");
    if (genBtn) { genBtn.disabled = true; genBtn.textContent = "Queuing..."; }
    if (statusEl) statusEl.textContent = "";

    var firstShotIdx = indices[0];

    fetch(apiBase + "/api/video/ltx-chain", {
        method: "POST",
        headers: SB.comfyHeaders(),
        body: JSON.stringify(body),
    })
    .then(function (res) { return res.json().then(function (d) { return { ok: res.ok, data: d }; }); })
    .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || "HTTP error");
        var data = result.data;
        var promptId = data.prompt_id;
        var clientId = data.client_id;

        if (genBtn) genBtn.textContent = "Generating (LTX)...";
        if (statusEl) statusEl.textContent = "Queued";

        function $p(sel) { return document.querySelector(sel); }
        var _ltxAnimator = null;

        function _getLtxAnimator() {
            if (_ltxAnimator) return _ltxAnimator;
            var pc = $p("#wanChainPreview");
            if (!pc) return null;
            pc.style.display = "";
            var pvEl = pc.querySelector("#wanChainPreviewImg");
            if (!pvEl || pvEl.tagName !== "IMG") {
                pc.innerHTML = '<img id="wanChainPreviewImg" alt="Preview" style="max-width:100%;max-height:200px;object-fit:contain;border-radius:0.4rem;" />';
                pvEl = pc.querySelector("#wanChainPreviewImg");
            }
            _ltxAnimator = new SB.PreviewAnimator(pvEl, { fps: 12 });
            return _ltxAnimator;
        }

        SB._startGenTracking("LTX Chain", { source: "shot", shotIdx: firstShotIdx });
        SB.jobs.start({
            type: "ltx_chain", shotIdx: firstShotIdx, comfyUrl: comfy,
            clientId: clientId, promptId: promptId,
            meta: { selectedIndices: indices, prompt: prompt, singleShotMode: singleShotMode },
            onProgress: function (job, info) {
                if (SB._activeEntityGen) SB._activeEntityGen.percent = info.percent || 0;
                SB._updateMiniPreviewProgress(info.percent || 0);
                var pct = info.totalSteps > 0 ? Math.round((info.step / info.totalSteps) * 100) : (info.percent || 0);
                job.percent = pct;
                try {
                    var bar = $p("#wanChainProgress"); if (bar) bar.style.display = "";
                    var fill = $p("#wanChainProgressFill"); if (fill) fill.style.width = pct + "%";
                    var pctEl = $p("#wanChainProgressPct"); if (pctEl) pctEl.textContent = pct + "%";
                    var lbl = $p("#wanChainProgressLabel");
                    if (lbl) lbl.textContent = "Generating — step " + info.step + "/" + info.totalSteps;
                    var stEl = $p("#wanChainStatus"); if (stEl) stEl.textContent = pct + "%";
                } catch (e) {}
            },
            onPreview: function (job, pvData) {
                if (!pvData || !pvData.url) return;
                if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = pvData.url;
                SB._updateMiniPreviewImage(pvData.url);
                // LTX2SamplingPreviewOverride sends decoded frames
                var anim = _getLtxAnimator();
                if (anim) anim.addFrame(pvData.url);
            },
            onComplete: function (job, result) {
                SB._endGenTracking();
                if (_ltxAnimator) { _ltxAnimator.destroy(); _ltxAnimator = null; }

                var videoUrl = result.videoUrl;
                if (videoUrl) {
                    var fShot = SB.state.storyboardShots[firstShotIdx];
                    if (fShot) {
                        fShot.ltxChainVideoUrl = videoUrl;
                        SB.saveStoryboardShots(SB.state.storyboardShots);
                    }
                    SB.assets.addVideo(fShot.imageUrl, videoUrl, prompt);
                }

                if (SB.state.activeFeature === "storyboard") {
                    SB.renderStoryboardPreview();
                    SB._wanSvi.active = false;
                    SB._toggleWanSviMode();
                }
            },
            onError: function (job) {
                SB._endGenTracking();
                if (_ltxAnimator) { _ltxAnimator.destroy(); _ltxAnimator = null; }
                try {
                    var stEl = $p("#wanChainStatus");
                    if (stEl) stEl.textContent = "Error";
                    var btn = $p("#wanChainGenerate");
                    if (btn) { btn.disabled = false; btn.innerHTML = SB.icon("play", 14) + " Generate"; }
                } catch (e) {}
            },
        });
    })
    .catch(function (err) {
        console.error("LTX chain error:", err);
        if (statusEl) statusEl.textContent = "Error: " + err.message;
        if (genBtn) { genBtn.disabled = false; genBtn.innerHTML = SB.icon("play", 14) + " Generate"; }
    });
}

/* ================================================================
   RESTORE ACTIVE JOB
   ================================================================ */

function _restoreWanSviChainJob(panel) {
    // Look for any active wan_svi job
    var indices = SB._wanSvi.selectedIndices;
    if (!indices.length) return;
    var job = SB.jobs.getForShot(indices[0], "wan_svi") || SB.activeJobs["shot:" + indices[0] + ":wan_svi"];
    if (!job) return;

    var progressBar = panel.querySelector("#wanChainProgress");
    var progressFill = panel.querySelector("#wanChainProgressFill");
    var progressPct = panel.querySelector("#wanChainProgressPct");
    var progressLabel = panel.querySelector("#wanChainProgressLabel");
    var statusEl = panel.querySelector("#wanChainStatus");
    var genBtn = panel.querySelector("#wanChainGenerate");

    if (progressBar) progressBar.style.display = "";
    if (progressFill) progressFill.style.width = (job.percent || 0) + "%";
    if (progressPct) progressPct.textContent = (job.percent || 0) + "%";
    if (progressLabel) progressLabel.textContent = job.status || "Generating...";
    if (statusEl) statusEl.textContent = (job.percent || 0) + "%";
    if (genBtn) { genBtn.disabled = true; genBtn.textContent = "Generating..."; }
}
