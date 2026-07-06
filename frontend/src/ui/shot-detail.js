/**
 * shot-detail.js — Shot detail overlay with preview, editing, and video tools.
 */
window.SB = window.SB || {};

// ---- Shot ↔ Workshop round trip (phase B2) ----
// Opens the Workshop on the shot's current step image. "Use this image"
// saves the result into the step's edit history (same path as the edit
// tools); "Use depth" locks the shot's composition to an extracted depth
// map (depth-conditioned archs pick it up on the next generate).
SB._openShotWorkshop = function (shotIdx) {
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot || !SB.workshop) return;
    var img = SB._currentStepImage ? SB._currentStepImage(shot)
        : (shot.media && shot.media["1"] && shot.media["1"].imageUrl);
    if (!img) {
        alert("Generate the shot first — the Workshop needs an image to work on.");
        return;
    }
    SB.workshop.open(img, {
        label: shot.label || "shot",
        onUse: function (url) {
            SB._autoSaveEditResult(url, shotIdx, "workshop", "workshop result");
            if (SB.toast) SB.toast("Saved into the shot's edits");
            SB._showShotDetail(shotIdx);   // refresh the detail view
        },
        onUseDepth: function (url) {
            var s = SB.state.storyboardShots[shotIdx];
            if (!s) return;
            s.depthMap = url;
            SB.saveStoryboardShots(SB.state.storyboardShots);
            if (SB.toast) SB.toast("Composition locked to this depth map");
        },
    });
};

// ---- Composition snapshot (read-only tab on the shot detail) ----
// A shot built in the visual composer carries the stage that produced it
// (pose composite, per-actor placements + "what they're doing" lines, control
// maps + strengths, regional mode). Surface it as a tab so you can see WHY a
// shot looks the way it does — and what to tweak on a re-generate.

SB._shotHasComposition = function (shot) {
    if (!shot) return false;
    var c = shot.composition;
    return !!(
        (c && (c.poseComposite || (c.placements || []).length || (c.segments || []).length)) ||
        shot.depthMap || shot.cannyMap || (shot.regions && shot.regions.length)
    );
};

SB._compositionTabHtml = function (shot, characters) {
    var esc = SB.escapeHtml;
    var c = shot.composition || {};
    characters = characters || (SB.loadEntities ? SB.loadEntities("characters") : []);
    function charTag(id) {
        var e = characters.find(function (x) { return x.id === id; });
        return e ? (e.tag || e.name || id) : id;
    }
    function resolveUrl(u) { return SB.resolveImageUrl ? SB.resolveImageUrl(u) : u; }

    // Control maps (pose / depth / edges) as labelled thumbnails.
    var maps = [];
    if (c.poseComposite) maps.push(["Pose", c.poseComposite]);
    if (shot.depthMap) maps.push(["Depth", shot.depthMap]);
    if (shot.cannyMap) maps.push(["Edges", shot.cannyMap]);
    var mapsHtml = maps.map(function (m) {
        return '<figure class="shot-comp-map">' +
            '<img src="' + esc(resolveUrl(m[1])) + '" alt="' + esc(m[0]) + ' map" loading="lazy" />' +
            '<figcaption>' + esc(m[0]) + '</figcaption></figure>';
    }).join("");

    // Per-actor rows: character tag + the segment line ("dancing", "casting…").
    var segs = {};
    (c.segments || []).forEach(function (s) { segs[s.characterId] = s.prompt; });
    var actorIds = (c.placements || []).map(function (p) { return p.characterId; });
    (c.segments || []).forEach(function (s) {
        if (actorIds.indexOf(s.characterId) < 0) actorIds.push(s.characterId);
    });
    actorIds = actorIds.filter(function (id, i, a) { return id && a.indexOf(id) === i; });
    var actorsHtml = actorIds.map(function (id) {
        var line = (segs[id] || "").trim();
        return '<div class="shot-comp-actor">' +
            '<span class="sb-chip sb-chip--char">' + esc(charTag(id)) + '</span>' +
            (line ? '<span class="shot-comp-line">' + esc(line) + '</span>' : '') +
            '</div>';
    }).join("");

    // Control apply strengths + optional window.
    function ctrl(kind, label) {
        var st = shot.controlStrength && shot.controlStrength[kind];
        if (st == null) return "";
        var s0 = shot.controlStart && shot.controlStart[kind];
        var e0 = shot.controlEnd && shot.controlEnd[kind];
        var win = (s0 != null && e0 != null) ? ' <small>(' + s0 + "–" + e0 + ")</small>" : "";
        return '<span class="shot-comp-ctrl">' + label + " <b>" + st + "</b>" + win + "</span>";
    }
    var ctrls = [];
    if (c.poseComposite) ctrls.push(ctrl("pose", "Pose"));
    if (shot.depthMap) ctrls.push(ctrl("depth", "Depth"));
    if (shot.cannyMap) ctrls.push(ctrl("canny", "Edges"));
    ctrls = ctrls.filter(Boolean);

    var regional = (shot.regions && shot.regions.length)
        ? (shot.attentionCouple ? "Attention Couple" : "Masked prompt")
        : "";

    return '<div class="shot-comp-tab">' +
        (mapsHtml ? '<div class="shot-comp-maps">' + mapsHtml + "</div>" : "") +
        '<div class="shot-comp-meta">' +
            (regional ? '<div class="shot-comp-mode">Regional separation: <b>' + esc(regional) + "</b></div>" : "") +
            (actorsHtml ? '<div class="shot-comp-actors">' + actorsHtml + "</div>" : "") +
            (ctrls.length ? '<div class="shot-comp-ctrls">' + ctrls.join("") + "</div>" : "") +
        "</div>" +
    "</div>";
};

// ---- Shot detail overlay ----

SB._showShotDetail = function (shotIdx) {
    var existing = document.getElementById("shotDetailOverlay");
    if (existing) existing.remove();
    // Clear any previous active card highlight
    document.querySelectorAll(".card-pol--active").forEach(function (el) { el.classList.remove("sb-card--active"); });
    // Highlight selected card
    var activeCard = document.querySelector('.card-pol[data-shot-idx="' + shotIdx + '"]');
    if (activeCard) activeCard.classList.add("sb-card--active");

    var esc = SB.escapeHtml;
    var shot = SB.state.storyboardShots[shotIdx];
    if (!shot) return;

    var styles = SB.loadEntities("styles");
    var characters = SB.loadEntities("characters");
    var locations = SB.loadEntities("locations");
    var actions = SB.loadEntities("actions");
    function find(list, id) { return list.find(function (e) { return e.id === id; }) || null; }

    var style     = find(styles, shot.styleId);
    var character = find(characters, shot.characterId);
    var location  = find(locations, shot.locationId);
    var action    = find(actions, shot.actionId);

    var overlay = document.createElement("div");
    overlay.id = "shotDetailOverlay";
    overlay.className = "shot-detail-overlay";
    overlay.dataset.shotIdx = shotIdx;  // lets a resumed SVI chain target the right detail

    // Steps data — read from shot.media map
    var media = shot.media || {};
    var currentStep = shot._viewStep || 1;
    var stepUrls = {
        1: media["1"] ? media["1"].imageUrl : null,
        2: media["2"] ? media["2"].imageUrl : null,
        3: media["3"] ? media["3"].imageUrl : null,
    };
    var stepVideos = {
        1: media["1"] ? media["1"].videoUrl : null,
        2: media["2"] ? media["2"].videoUrl : null,
        3: media["3"] ? media["3"].videoUrl : null,
    };
    var currentStepVideo = stepVideos[currentStep] || null;

    var hasImage = !!stepUrls[1];
    var hasComp = SB._shotHasComposition(shot);

    // Video tab: base prompt is the combined desc2 descriptions of the shot's
    // entities; each engine pre-fills its own editable prompt from it so the
    // user can generate without running the LLM. The LLM button only refines it.
    var baseVidPrompt = SB._buildVideoPrompt(shot);
    var ltxPromptVal  = shot._generatedVideoPrompt || baseVidPrompt;
    var videoEngine   = shot._videoEngine || "ltx";

    var detailHtml =
        '<div class="shot-detail-card">' +
            /* ---- Full-bleed image area ---- */
            '<div class="shot-detail-image" id="shotImageArea">' +
                '<img id="shotMainImage" src="' + esc(SB.resolveImageUrl(stepUrls[currentStep] || stepUrls[1] || '')) + '" alt="" />' +
                '<canvas id="shotMaskCanvas" width="1" height="1"></canvas>' +
                '<div class="shot-preview-overlay" id="shotPreviewOverlay" style="display:none;">' +
                    '<img id="shotPreviewImg" alt="" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" />' +
                    '<span class="shot-preview-label" id="shotPreviewLabel">Generating...</span>' +
                '</div>' +
                '<div class="shot-mask-tools" id="shotMaskTools" style="display:none;">' +
                    '<input type="range" id="shotBrushSize" min="5" max="80" value="30" title="Brush size" />' +
                    '<button class="btn btn-ghost btn-small btn-icon" id="shotClearMask" title="Clear mask">' + SB.icon("eraser", 14) + '</button>' +
                '</div>' +
                /* Video player overlay — hidden by default, shown via Video tab */
                '<div class="shot-image-video" id="shotImageVideo" style="display:none;">' +
                    (currentStepVideo
                        ? '<video src="' + esc(SB.resolveVideoUrl(currentStepVideo)) + '" controls loop></video>'
                        : '') +
                '</div>' +
                /* Full-cover sampler preview — used by the LTX generator (and as a
                   fallback). WAN/SVI renders its live preview in the filmstrip hero
                   (.svi-fs-live) instead. */
                '<div class="shot-video-preview shot-image-video-preview" id="shotVideoPreview" style="display:none;">' +
                    '<img id="shotVideoPreviewImg" alt="Sampler preview" />' +
                '</div>' +
                '<div class="shot-video-progress shot-image-video-progress" id="shotVideoProgress" style="display:none;">' +
                    '<div class="shot-video-progress-label" id="shotVideoProgressLabel">Generating...</div>' +
                    '<div class="shot-video-progress-track">' +
                        '<div class="shot-video-progress-fill" id="shotVideoProgressFill"></div>' +
                    '</div>' +
                    '<div class="shot-video-progress-pct" id="shotVideoProgressPct"></div>' +
                '</div>' +
                /* ── Extend filmstrip takeover (covers the image area when open) ── */
                '<div class="svi-filmstrip" id="shotSviFilmstrip" style="display:none;"></div>' +
                /* ── Top-left: close + meta ── */
                '<button class="shot-detail-close">&times;</button>' +
                '<div class="shot-detail-meta-overlay">' +
                    '<span class="shot-detail-label">' + esc(shot.label || "Shot " + (shotIdx + 1)) + '</span>' +
                    (shot.params && shot.params.seed && shot.params.seed !== -1 ? '<span class="shot-detail-seed">Seed ' + esc(String(shot.params.seed)) + '</span>' : '') +
                    '<div class="shot-detail-entities">' +
                        (style     ? '<span class="sb-chip sb-chip--style" title="' + esc(style.name) + '">' + esc(style.tag) + '</span>' : '') +
                        (character ? '<span class="sb-chip sb-chip--char" title="' + esc(character.name) + '">' + esc(character.tag) + '</span>' : '') +
                        (action    ? '<span class="sb-chip sb-chip--action" title="' + esc(action.name) + '">' + esc(action.tag) + '</span>' : '') +
                        (location  ? '<span class="sb-chip sb-chip--loc" title="' + esc(location.name) + '">' + esc(location.tag) + '</span>' : '') +
                        (shot.depthMap ? '<span class="sb-chip sb-chip--depth" title="Composition locked to a depth map">depth</span>' : '') +
                    '</div>' +
                '</div>' +
                /* ── Top-right: tool tab icons ── */
                '<div class="shot-detail-tabs">' +
                    '<button class="shot-tab-btn" data-tab="video" title="Video">' + SB.icon("video", 16) + '</button>' +
                    '<button class="shot-tab-btn" data-tab="edit" title="Edit">' + SB.icon("paintbrush", 16) + '</button>' +
                    '<button class="shot-tab-btn" data-tab="camera" title="3D Camera">' + SB.icon("camera", 16) + '</button>' +
                    (hasComp ? '<button class="shot-tab-btn" data-tab="composition" title="Composition (pose &amp; control)">' + SB.icon("layers", 16) + '</button>' : '') +
                    '<button class="shot-tab-btn" data-tab="workshop" title="Workshop (fix, split, extract)">' + SB.craftIcon("wand", 16) + '</button>' +
                '</div>' +
                /* ── Bottom: video toggle + steps + action buttons ── */
                (currentStepVideo
                    ? '<div class="shot-media-toggle" id="shotMediaToggle">' +
                        '<button class="smt-btn smt-btn--active" data-media="image" title="Image">' + SB.icon("image", 14) + '</button>' +
                        '<button class="smt-btn" data-media="video" title="Video">' + SB.icon("play", 14) + '</button>' +
                      '</div>'
                    : '') +
                '<div class="shot-detail-steps">' +
                    '<button class="shot-step-btn shot-step-btn--redo" data-action="regenerate" title="Regenerate">' + SB.icon("refresh-cw", 14) + '</button>' +
                    [1, 2, 3].map(function (n) {
                        var labels = { 1: "Base", 2: "Refine", 3: "Upscale" };
                        // Green = the step you're LOOKING at. A step whose
                        // PREREQUISITE exists is actionable (click = generate)
                        // and must not look dead — only truly-blocked steps
                        // (upscale without refine) dim. For staged multi-char
                        // shots Refine carries the per-character identity
                        // passes (layout-base architecture).
                        var isActive = n === currentStep;
                        var canGen = (n === 2 && !!stepUrls[1]) ||
                                     (n === 3 && !!stepUrls[2]);
                        var blocked = !stepUrls[n] && !canGen;
                        return '<button class="shot-step-btn' +
                            (isActive ? ' active' : '') + (blocked ? ' disabled' : '') +
                            '" data-step="' + n + '"' + (blocked ? ' disabled' : '') +
                            (!stepUrls[n] && canGen ? ' title="Generate ' + labels[n] + '"' : '') +
                            '>' + labels[n] + '</button>';
                    }).join("") +
                '</div>' +
                /* ── Slide-up drawer: tool panels ── */
                '<div class="shot-drawer" id="shotDrawer" style="display:none;">' +
                    '<div class="shot-drawer-handle" id="shotDrawerHandle"></div>' +
                    /* ---- Video controls ---- */
                    '<div class="shot-tab-content" id="shotTabVideo" style="display:none;">' +
                        /* Engine toggle: LTX vs WAN */
                        '<div class="wan-engine-toggle shot-video-engine-toggle">' +
                            '<button class="wan-engine-btn' + (videoEngine === "ltx" ? " wan-engine-btn--active" : "") + '" data-video-engine="ltx">LTX</button>' +
                            '<button class="wan-engine-btn' + (videoEngine === "wan" ? " wan-engine-btn--active" : "") + '" data-video-engine="wan">WAN</button>' +
                        '</div>' +
                        /* ---- LTX engine ---- */
                        '<div class="shot-video-ltx" id="shotVideoLtx"' + (videoEngine === "ltx" ? "" : ' style="display:none;"') + '>' +
                            '<label class="shot-field-label">Keywords <small>(for LLM prompt)</small></label>' +
                            '<textarea id="shotVideoKeywords" rows="2" placeholder="Duration, theme, style, speech direction..."' + (!hasImage ? ' disabled' : '') + '>' + esc(shot._videoKeywords || SB._buildVideoKeywords(shot)) + '</textarea>' +
                            '<div class="shot-field-row">' +
                                '<button class="btn btn-ghost btn-small" data-action="generate-prompt"' + (!hasImage ? ' disabled' : '') + '>' + SB.icon("wand", 14) + ' Generate with LLM</button>' +
                                '<span class="shot-video-status" id="shotVideoStatus"></span>' +
                            '</div>' +
                            '<div class="shot-video-generated" id="shotVideoGenerated">' +
                                '<label class="shot-field-label">LTX Prompt <small>(edit or write your own)</small></label>' +
                                '<textarea id="shotVideoPromptText" rows="4"' + (!hasImage ? ' disabled' : '') + '>' + esc(ltxPromptVal) + '</textarea>' +
                                '<div class="shot-field-row">' +
                                    '<button class="btn btn-primary btn-small" data-action="accept-generate"' + (!hasImage ? ' disabled' : '') + '>' + SB.icon("play", 14) + ' Video</button>' +
                                '</div>' +
                            '</div>' +
                        '</div>' +
                        /* ---- WAN engine (wan_svi_segment) ---- */
                        /* WAN = the image-area filmstrip takeover (auto-opens on WAN select).
                           This drawer pane is only a fallback hint; its old keywords/prompt/
                           frames/Video controls now live in the filmstrip base editor. */
                        '<div class="shot-video-wan" id="shotVideoWan"' + (videoEngine === "wan" ? "" : ' style="display:none;"') + '>' +
                            '<div class="shot-video-wan-hint">' +
                                (hasImage
                                    ? 'WAN extend opens in the image area — edit the base clip and append segments in the filmstrip.'
                                    : 'Generate a shot image first — WAN extend needs an anchor frame.') +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                    /* ---- Edit controls ---- */
                    '<div class="shot-tab-content" id="shotTabEdit" style="display:none;">' +
                        '<div class="shot-detail-edit-modes">' +
                            '<button class="btn btn-ghost btn-small shot-edit-mode-btn active" data-edit-mode="instruct" title="Instruct Edit">' + SB.icon("wand", 14) + '</button>' +
                            '<button class="btn btn-ghost btn-small shot-edit-mode-btn" data-edit-mode="colorpaint" title="Color Paint">' + SB.icon("paintbrush", 14) + '</button>' +
                            '<button class="btn btn-ghost btn-small shot-edit-mode-btn" data-edit-mode="outpaint" title="Outpaint">' + SB.icon("layout", 14) + '</button>' +
                            '<button class="btn btn-ghost btn-small shot-edit-mode-btn" data-edit-mode="inpaint" title="Mask Inpaint">' + SB.icon("eraser", 14) + '</button>' +
                            '<button class="btn btn-ghost btn-small shot-edit-mode-btn" data-edit-mode="sam" title="SAM Segment">' + SB.icon("grid", 14) + '</button>' +
                            '<button class="btn btn-ghost btn-small shot-edit-mode-btn" data-edit-mode="rmbg" title="Remove BG">' + SB.icon("layers", 14) + '</button>' +
                            '<button class="btn btn-ghost btn-small shot-edit-mode-btn" data-edit-mode="style" title="Style Transfer">' + SB.icon("image", 14) + '</button>' +
                        '</div>' +
                        '<div class="shot-edit-panel" id="shotEditPanel"></div>' +
                    '</div>' +
                    /* ---- Composition snapshot (read-only) ---- */
                    (hasComp
                        ? '<div class="shot-tab-content" id="shotTabComposition" style="display:none;">' +
                            SB._compositionTabHtml(shot, characters) +
                            (shot.regions && shot.regions.length
                                ? '<button class="btn btn-ghost btn-small" data-action="preview-masks" ' +
                                  (hasImage ? '' : 'disabled ') +
                                  'title="Render the EXACT masks the identity/refine pass will use (per character: identity box + face gate) — no sampling, debug only">' +
                                  SB.icon("grid", 13) + ' preview refine masks</button>'
                                : '') +
                          '</div>'
                        : '') +
                    /* ---- 3D Camera controls ---- */
                    '<div class="shot-tab-content" id="shotTabCamera" style="display:none;">' +
                        '<div class="camera-sub-tabs">' +
                            '<button class="camera-sub-tab active" data-camtab="3d">3D Camera</button>' +
                            '<button class="camera-sub-tab" data-camtab="sliders">Sliders</button>' +
                        '</div>' +
                        '<div class="camera-panel" id="camera3dPanel">' +
                            '<div class="camera-viewport-wrap" id="camera3dViewport"></div>' +
                            '<div class="camera-status-text" id="camera3dStatus">No camera movement</div>' +
                        '</div>' +
                        '<div class="camera-panel" id="cameraSliderPanel" style="display:none;">' +
                            '<div class="camera-angle-grid">' +
                                '<label class="shot-field-label">View Direction</label>' +
                                '<div class="camera-btn-row" id="cameraAzimuth">' +
                                    '<button class="cam-btn active" data-val="front view">Front</button>' +
                                    '<button class="cam-btn" data-val="front-right quarter view">F-Right</button>' +
                                    '<button class="cam-btn" data-val="right side view">Right</button>' +
                                    '<button class="cam-btn" data-val="back-right quarter view">B-Right</button>' +
                                    '<button class="cam-btn" data-val="back view">Back</button>' +
                                    '<button class="cam-btn" data-val="back-left quarter view">B-Left</button>' +
                                    '<button class="cam-btn" data-val="left side view">Left</button>' +
                                    '<button class="cam-btn" data-val="front-left quarter view">F-Left</button>' +
                                '</div>' +
                                '<label class="shot-field-label">Elevation</label>' +
                                '<div class="camera-btn-row" id="cameraElevation">' +
                                    '<button class="cam-btn" data-val="low-angle shot">Low</button>' +
                                    '<button class="cam-btn active" data-val="eye-level shot">Eye Level</button>' +
                                    '<button class="cam-btn" data-val="high-angle shot">High</button>' +
                                    '<button class="cam-btn" data-val="overhead shot">Overhead</button>' +
                                '</div>' +
                                '<label class="shot-field-label">Distance</label>' +
                                '<div class="camera-btn-row" id="cameraDistance">' +
                                    '<button class="cam-btn" data-val="close-up">Close-up</button>' +
                                    '<button class="cam-btn active" data-val="medium shot">Medium</button>' +
                                    '<button class="cam-btn" data-val="wide shot">Wide</button>' +
                                '</div>' +
                            '</div>' +
                        '</div>' +
                        '<div class="camera-prompt-preview" id="cameraPromptPreview">&lt;sks&gt; front view eye-level shot medium shot</div>' +
                        '<div class="camera-lora-settings">' +
                            '<label class="shot-field-label">LoRA Strength</label>' +
                            '<input type="range" id="cameraLoraStrength" min="0.1" max="1.5" step="0.05" value="1.0" />' +
                            '<span id="cameraLoraStrengthVal">1.0</span>' +
                        '</div>' +
                        '<div class="camera-bottom-actions">' +
                            '<button class="btn btn-ghost btn-small" data-action="reset-camera">Reset</button>' +
                            '<button class="btn btn-primary btn-small" data-action="run-camera"' + (!hasImage ? ' disabled' : '') + '>Generate</button>' +
                            '<span class="shot-video-status" id="cameraStatus"></span>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
            '</div>' +
        '</div>';

    overlay.innerHTML = detailHtml;
    var genPanel = SB.$("#generationPanel");
    genPanel.appendChild(overlay);
    overlay.scrollIntoView({ behavior: "smooth", block: "start" });

    // Wire close
    overlay.querySelector(".shot-detail-close").addEventListener("click", function () {
        overlay.remove();
        document.querySelectorAll(".card-pol--active").forEach(function (el) { el.classList.remove("sb-card--active"); });
    });

    // Quick-convert button on the image
    if (SB._initQuickConvert) SB._initQuickConvert(shotIdx, overlay);

    // Wire step tabs — switch if available, trigger refinement if not
    overlay.querySelectorAll(".shot-step-btn[data-step]").forEach(function (btn) {
        btn.addEventListener("click", function () {
            var step = parseInt(btn.dataset.step, 10);
            if (stepUrls[step]) {
                // Step exists — switch to it
                shot._viewStep = step;
                overlay.remove();
                SB._showShotDetail(shotIdx);
            } else if (step === 2 && hasImage) {
                // No step 2 yet — trigger refine
                SB._refineShotImage(shotIdx, 2, overlay);
            } else if (step === 3 && stepUrls[2]) {
                // No step 3 yet — trigger upscale
                SB._refineShotImage(shotIdx, 3, overlay);
            }
        });
    });

    // Wire the mask-debug preview (composition tab): backend renders the
    // EXACT identity/face masks the refine pass will use — no sampling.
    var maskDbgBtn = overlay.querySelector('[data-action="preview-masks"]');
    if (maskDbgBtn) {
        maskDbgBtn.addEventListener("click", function () {
            if (maskDbgBtn.disabled) return;
            maskDbgBtn.disabled = true;
            maskDbgBtn.textContent = "rendering masks…";
            SB._previewRefineMasks(shotIdx, function () {
                if (maskDbgBtn.isConnected) {
                    maskDbgBtn.disabled = false;
                    maskDbgBtn.innerHTML = SB.icon("grid", 13) + " preview refine masks";
                }
            });
        });
    }

    // Wire regenerate — ONE contextual redo: it re-runs the step you're
    // LOOKING at (refine/upscale → re-run that step; base → full regenerate).
    // Alt+click always does the full start-over (wipe + base regen).
    var regenBtn = overlay.querySelector('[data-action="regenerate"]');
    if (regenBtn) {
        if (currentStep === 2 && stepUrls[2]) {
            regenBtn.title = "Re-run Refine — Alt+click to start over";
        } else if (currentStep === 3 && stepUrls[3]) {
            regenBtn.title = "Re-run Upscale — Alt+click to start over";
        }
        regenBtn.addEventListener("click", function (ev) {
            if (!ev.altKey) {
                if (currentStep === 2 && stepUrls[2]) {
                    SB._refineShotImage(shotIdx, 2, overlay);
                    return;
                }
                if (currentStep === 3 && stepUrls[3]) {
                    SB._refineShotImage(shotIdx, 3, overlay);
                    return;
                }
            }
            overlay.remove();
            // Full start-over: clear existing media and regenerate the base
            shot.media = {};
            shot.params = null;
            shot._viewStep = 1;
            SB.saveStoryboardShots(SB.state.storyboardShots);
            SB.renderStoryboardPreview();
            // Re-run always rolls a fresh seed, even if a fixed seed is set globally.
            shot._forceRandomSeed = true;
            // Auto-trigger generation
            var createEl = SB.$("#generationPanel").querySelector('.card-pol-create[data-shot-idx="' + shotIdx + '"]');
            if (createEl) createEl.click();
        });
    }

    // ---- Wire video engine toggle (LTX / WAN) ----
    // WAN is the image-area filmstrip takeover: selecting it opens the filmstrip;
    // selecting LTX closes it and reveals the LTX pane.
    var ltxPane = overlay.querySelector("#shotVideoLtx");
    var wanPane = overlay.querySelector("#shotVideoWan");
    overlay.querySelectorAll("[data-video-engine]").forEach(function (btn) {
        btn.addEventListener("click", function () {
            var engine = btn.dataset.videoEngine;
            overlay.querySelectorAll("[data-video-engine]").forEach(function (b) {
                b.classList.toggle("wan-engine-btn--active", b === btn);
            });
            if (ltxPane) ltxPane.style.display = engine === "ltx" ? "" : "none";
            if (wanPane) wanPane.style.display = engine === "wan" ? "" : "none";
            shot._videoEngine = engine;
            SB.saveStoryboardShots(SB.state.storyboardShots);
            if (engine === "wan") {
                if (hasImage && SB._openSviFilmstrip) SB._openSviFilmstrip(shotIdx, overlay);
            } else if (SB._closeSviFilmstrip) {
                SB._closeSviFilmstrip(overlay, true);
            }
        });
    });

    // ---- LTX: optional LLM prompt refinement (two-step) ----
    var genPromptBtn = overlay.querySelector('[data-action="generate-prompt"]');
    if (genPromptBtn && !genPromptBtn.disabled) {
        genPromptBtn.addEventListener("click", function () {
            SB._generateVideoPrompt(shotIdx, overlay);
        });
    }
    // ---- LTX: generate video from the (editable, pre-filled) prompt ----
    var acceptBtn = overlay.querySelector('[data-action="accept-generate"]');
    if (acceptBtn) {
        acceptBtn.addEventListener("click", function () {
            var promptText = overlay.querySelector("#shotVideoPromptText").value.trim();
            if (!promptText) { alert("Prompt is empty."); return; }
            SB._generateShotVideo(shotIdx, overlay, promptText);
        });
    }

    // ---- WAN: base clip + appended segments are edited in the filmstrip
    //      (auto-opens on WAN select); no drawer controls remain here. ----

    // ---- Wire media toggle (image ↔ video) ----
    var videoOverlay = overlay.querySelector("#shotImageVideo");
    var mediaToggle = overlay.querySelector("#shotMediaToggle");
    if (mediaToggle) {
        mediaToggle.querySelectorAll(".smt-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
                var mode = btn.dataset.media;
                mediaToggle.querySelectorAll(".smt-btn").forEach(function (b) { b.classList.remove("smt-btn--active"); });
                btn.classList.add("smt-btn--active");
                if (videoOverlay) videoOverlay.style.display = mode === "video" ? "" : "none";
            });
        });
    }

    // ---- Wire tab switching (Video / Edit / 3D Camera) — drawer toggle ----
    var _activeTab = null;
    var drawer = overlay.querySelector("#shotDrawer");

    overlay.querySelectorAll(".shot-tab-btn").forEach(function (tabBtn) {
        tabBtn.addEventListener("click", function () {
            var tab = tabBtn.dataset.tab;

            // Workshop is an overlay, not a drawer tab — open and bail.
            if (tab === "workshop") {
                SB._openShotWorkshop(shotIdx);
                return;
            }

            // Toggle: clicking active tab closes drawer
            if (_activeTab === tab) {
                // WAN video tab whose filmstrip is currently hidden (e.g. behind the
                // in-progress preview while a chain generates): the tab is still
                // "active", so bring the filmstrip back in ONE click instead of
                // toggling the tab closed (which then needs a second click to reopen).
                var fsEl = overlay.querySelector("#shotSviFilmstrip");
                var fsHidden = !fsEl || !fsEl.style.display || fsEl.style.display === "none";
                if (tab === "video" && shot._videoEngine === "wan" && hasImage && fsHidden && SB._openSviFilmstrip) {
                    SB._openSviFilmstrip(shotIdx, overlay);
                    return;
                }
                _activeTab = null;
                overlay.querySelectorAll(".shot-tab-btn").forEach(function (b) { b.classList.remove("active"); });
                // Close the WAN filmstrip if it's covering the image (restoring the
                // plain image chrome), then collapse the drawer.
                if (SB._closeSviFilmstrip) SB._closeSviFilmstrip(overlay, true);
                drawer.style.display = "none";
                var ep = overlay.querySelector("#shotEditPanel");
                if (ep && ep._deactivateMask) ep._deactivateMask();
                return;
            }

            _activeTab = tab;
            overlay.querySelectorAll(".shot-tab-btn").forEach(function (b) { b.classList.remove("active"); });
            tabBtn.classList.add("active");

            // Close any open WAN filmstrip first — unless we're (re)entering the WAN
            // video view — so switching tabs frees the image area.
            var enterWanFilmstrip = (tab === "video" && shot._videoEngine === "wan" && hasImage);
            if (!enterWanFilmstrip && SB._closeSviFilmstrip) SB._closeSviFilmstrip(overlay, true);

            drawer.style.display = "";

            overlay.querySelector("#shotTabVideo").style.display   = tab === "video"   ? "" : "none";
            overlay.querySelector("#shotTabEdit").style.display    = tab === "edit"    ? "" : "none";
            overlay.querySelector("#shotTabCamera").style.display  = tab === "camera"  ? "" : "none";
            var _compEl = overlay.querySelector("#shotTabComposition");
            if (_compEl) _compEl.style.display = tab === "composition" ? "" : "none";

            // Deactivate mask when leaving edit tab
            var editPanel = overlay.querySelector("#shotEditPanel");
            if (tab !== "edit" && editPanel && editPanel._deactivateMask) {
                editPanel._deactivateMask();
            }
            // Lazy-init edit panel on first open
            if (tab === "edit") {
                if (editPanel && !editPanel.querySelector("[class^='edit-'][class$='-panel']")) {
                    SB._renderEditPanel(shotIdx, "instruct", overlay);
                }
            }
            // Video tab with WAN engine = open the filmstrip takeover directly.
            if (enterWanFilmstrip && SB._openSviFilmstrip) {
                SB._openSviFilmstrip(shotIdx, overlay);
            }
        });
    });

    // Wire edit mode sub-tabs (Inpaint / Instruct)
    var editTab = overlay.querySelector("#shotTabEdit");
    if (editTab) {
        editTab.addEventListener("click", function (e) {
            var btn = e.target.closest(".shot-edit-mode-btn");
            if (!btn) return;
            editTab.querySelectorAll(".shot-edit-mode-btn").forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            SB._renderEditPanel(shotIdx, btn.dataset.editMode, overlay);
        });
    }

    // Restore active job status if generation is in progress for this shot
    // (covers both the LTX "video" job and the WAN single-shot "wan_svi" job).
    (function restoreActiveJob() {
        var job = SB.jobs.getForShot(shotIdx, "video") || SB.activeJobs["shot:" + shotIdx + ":video"] ||
                  SB.jobs.getForShot(shotIdx, "wan_svi") || SB.activeJobs["shot:" + shotIdx + ":wan_svi"];
        // getForShot already excludes finished jobs, but the SB.activeJobs[...]
        // fallback can still return a just-completed job (it lingers ~1s before
        // cleanup). Restoring the "generating" UI for it re-disables the WAN
        // buttons — incl. the Extend launcher — on the rebuild fired from
        // onComplete, leaving them stuck disabled until a page reload.
        if (!SB.jobs.isInProgress(job)) return;

        var isSvi = job.type === "wan_svi";

        // The SVI chain renders its preview + progress inside the filmstrip; the
        // full-cover progress bar would sit over the editor, so restore it only for
        // LTX/other jobs.
        if (!isSvi) {
            var progressBar = overlay.querySelector("#shotVideoProgress");
            var progressFill = overlay.querySelector("#shotVideoProgressFill");
            var progressPct = overlay.querySelector("#shotVideoProgressPct");
            var progressLabel = overlay.querySelector("#shotVideoProgressLabel");
            var statusEl = overlay.querySelector("#shotVideoStatus");
            if (progressBar) progressBar.style.display = "";
            if (progressFill) progressFill.style.width = (job.percent || 0) + "%";
            if (progressPct) progressPct.textContent = (job.percent || 0) + "%";
            if (progressLabel) progressLabel.textContent = job.status || "Generating...";
            if (statusEl) statusEl.textContent = (job.percent || 0) + "%";
        }

        // Restore preview. SVI renders in the filmstrip HERO, so open the filmstrip
        // (the hero must exist) and bridge a RESUMED job's frame stream to it. (A
        // fresh job's preview is still fed by the running _driveSviExtendChain, so we
        // only subscribe for restored jobs to avoid double-driving the animator.)
        if (isSvi) {
            if (SB._openSviFilmstrip) SB._openSviFilmstrip(shotIdx, overlay);
            if (job._restored && SB._subscribeResumePreview) SB._subscribeResumePreview(job);
        } else {
            var previewContainer = overlay.querySelector("#shotVideoPreview");
            if (job.previewUrl && previewContainer && job.previewUrl.indexOf("blob:") !== 0) {
                // A non-blob (e.g. ComfyUI /view) preview URL is still valid after reload.
                previewContainer.style.display = "";
                var isNodePreview = job.previewUrl.indexOf("/view?") >= 0;
                if (isNodePreview) {
                    previewContainer.innerHTML = '<video id="shotVideoPreviewImg" src="' + SB.escapeHtml(job.previewUrl) + '" autoplay loop muted playsinline style="max-width:100%;max-height:100%;object-fit:contain;"></video>';
                } else {
                    previewContainer.innerHTML = '<img id="shotVideoPreviewImg" src="' + SB.escapeHtml(job.previewUrl) + '" alt="Preview" style="max-width:100%;max-height:100%;object-fit:contain;" />';
                }
            }
        }

        // Disable action buttons while generating
        overlay.querySelectorAll(".shot-video-prompt-actions button, .shot-video-generated button, .shot-video-wan button").forEach(function (b) { b.disabled = true; });
    })();

    // Wire 3D Camera controls
    (function wireCamera() {
        var preview  = overlay.querySelector("#cameraPromptPreview");
        var slider   = overlay.querySelector("#cameraLoraStrength");
        var sliderVal = overlay.querySelector("#cameraLoraStrengthVal");
        var statusEl  = overlay.querySelector("#camera3dStatus");
        var viewport  = overlay.querySelector("#camera3dViewport");
        var _camera3dInited = false;

        // Track current prompt from either 3D or slider mode
        var _currentPrompt = "<sks> front view eye-level shot medium shot";

        function updatePromptPreview(prompt) {
            _currentPrompt = prompt;
            if (preview) preview.textContent = prompt;
        }

        // ---- 3D viewport (lazy init on tab open) ----
        function init3DViewport() {
            if (_camera3dInited || !viewport) return;
            _camera3dInited = true;
            SB.CameraControl3D.init(viewport, {
                onChange: function (info) {
                    updatePromptPreview(info.prompt);
                    if (statusEl) statusEl.textContent = info.label;
                    // Sync slider buttons to match
                    _syncSliderButtons(info);
                },
            });
        }

        // Sync the slider buttons to match 3D state
        function _syncSliderButtons(info) {
            var azRow = overlay.querySelector("#cameraAzimuth");
            var elRow = overlay.querySelector("#cameraElevation");
            var distRow = overlay.querySelector("#cameraDistance");
            if (azRow) {
                azRow.querySelectorAll(".cam-btn").forEach(function (b) {
                    b.classList.toggle("active", b.dataset.val === info.azimuth.value);
                });
            }
            if (elRow) {
                elRow.querySelectorAll(".cam-btn").forEach(function (b) {
                    b.classList.toggle("active", b.dataset.val === info.elevation.value);
                });
            }
            if (distRow) {
                distRow.querySelectorAll(".cam-btn").forEach(function (b) {
                    b.classList.toggle("active", b.dataset.val === info.distance.value);
                });
            }
        }

        // ---- Camera sub-tabs (3D / Sliders) ----
        overlay.querySelectorAll(".camera-sub-tab").forEach(function (tab) {
            tab.addEventListener("click", function () {
                overlay.querySelectorAll(".camera-sub-tab").forEach(function (t) { t.classList.remove("active"); });
                tab.classList.add("active");
                var panel3d = overlay.querySelector("#camera3dPanel");
                var panelSliders = overlay.querySelector("#cameraSliderPanel");
                if (tab.dataset.camtab === "3d") {
                    if (panel3d) panel3d.style.display = "";
                    if (panelSliders) panelSliders.style.display = "none";
                    init3DViewport();
                } else {
                    if (panel3d) panel3d.style.display = "none";
                    if (panelSliders) panelSliders.style.display = "";
                }
            });
        });

        // ---- Slider button rows ----
        var azRow   = overlay.querySelector("#cameraAzimuth");
        var elRow   = overlay.querySelector("#cameraElevation");
        var distRow = overlay.querySelector("#cameraDistance");

        function getActive(row) {
            var active = row ? row.querySelector(".cam-btn.active") : null;
            return active ? active.dataset.val : "";
        }
        function updateFromSliders() {
            var az   = getActive(azRow);
            var el   = getActive(elRow);
            var dist = getActive(distRow);
            updatePromptPreview("<sks> " + [az, el, dist].filter(Boolean).join(" "));
        }

        [azRow, elRow, distRow].forEach(function (row) {
            if (!row) return;
            row.addEventListener("click", function (e) {
                var btn = e.target.closest(".cam-btn");
                if (!btn) return;
                row.querySelectorAll(".cam-btn").forEach(function (b) { b.classList.remove("active"); });
                btn.classList.add("active");
                updateFromSliders();
            });
        });

        // ---- LoRA strength slider ----
        if (slider && sliderVal) {
            slider.addEventListener("input", function () {
                sliderVal.textContent = parseFloat(slider.value).toFixed(2);
            });
        }

        // ---- Reset button ----
        var resetBtn = overlay.querySelector('[data-action="reset-camera"]');
        if (resetBtn) {
            resetBtn.addEventListener("click", function () {
                if (_camera3dInited) SB.CameraControl3D.reset();
                // Reset slider buttons
                if (azRow) { azRow.querySelectorAll(".cam-btn").forEach(function (b, i) { b.classList.toggle("active", i === 0); }); }
                if (elRow) { elRow.querySelectorAll(".cam-btn").forEach(function (b, i) { b.classList.toggle("active", i === 1); }); }
                if (distRow) { distRow.querySelectorAll(".cam-btn").forEach(function (b, i) { b.classList.toggle("active", i === 1); }); }
                updatePromptPreview("<sks> front view eye-level shot medium shot");
                if (statusEl) statusEl.textContent = "No camera movement";
            });
        }

        // ---- Generate button ----
        var genBtn = overlay.querySelector('[data-action="run-camera"]');
        if (genBtn && !genBtn.disabled) {
            genBtn.addEventListener("click", function () {
                var strength = slider ? parseFloat(slider.value) : 0.9;
                SB._runCameraAngle(shotIdx, _currentPrompt, strength, overlay);
            });
        }

        // Clean up 3D scene when overlay is removed
        var observer = new MutationObserver(function () {
            if (!overlay.isConnected) {
                if (_camera3dInited) SB.CameraControl3D.destroy();
                observer.disconnect();
            }
        });
        observer.observe(document.body, { childList: true });
    })();

    // Keyboard: Escape to close
    function onKey(e) {
        if (e.key === "Escape") {
            overlay.remove();
            document.querySelectorAll(".card-pol--active").forEach(function (el) { el.classList.remove("card-pol--active"); });
            document.removeEventListener("keydown", onKey);
        }
    }
    document.addEventListener("keydown", onKey);
};


