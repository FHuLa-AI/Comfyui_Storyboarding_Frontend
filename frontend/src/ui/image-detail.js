/**
 * image-detail.js – Image detail viewer modal with refinement and step tabs.
 */
window.SB = window.SB || {};

// ---- Image detail viewer (modal with refinement, step tabs, side gallery) ----

/**
 * Show the full image detail viewer.
 * Layout:
 *   - Center: tilted step-card fan (steps peek out from behind, active step in front)
 *   - Below image: separate refine buttons per step
 *   - Bottom: horizontal gallery strip (small thumbs, no card frame)
 *
 * @param {Object} item - gallery item { id, url, meta, createdAt, steps?, params? }
 * @param {Array}  galleryItems - the full filtered gallery list
 * @param {number} currentIdx - index of `item` in galleryItems
 */
SB._showImageDetail = function (item, galleryItems, currentIdx) {
    var existing = document.getElementById("imageDetailOverlay");
    if (existing) existing.remove();

    var esc = SB.escapeHtml;

    var overlay = document.createElement("div");
    overlay.id = "imageDetailOverlay";
    overlay.className = "image-detail-overlay";

    // Single close path: removes the overlay AND the keydown listener so a
    // stale listener can never re-open the viewer on arrow keys elsewhere.
    // (onKey is a hoisted function declaration defined below.)
    function closeViewer() {
        overlay.remove();
        document.removeEventListener("keydown", onKey);
    }

    // Close on backdrop click
    overlay.addEventListener("click", function (e) {
        if (e.target === overlay) {
            closeViewer();
            if (SB._activeEntityGen) SB._showMiniPreview();
        }
    });

    // --- Inner wrapper (no card background — the image IS the focus) ---
    var inner = document.createElement("div");
    inner.className = "detail-inner";
    overlay.appendChild(inner);

    // Close button
    var closeBtn = document.createElement("button");
    closeBtn.className = "image-detail-close";
    closeBtn.textContent = "\u00d7";
    closeBtn.addEventListener("click", function () {
        closeViewer();
        if (SB._activeEntityGen) SB._showMiniPreview();
    });
    inner.appendChild(closeBtn);

    // === Main image area: prev/next gallery previews + step fan ===
    var steps = item.steps || {};
    var currentStep = item._viewStep || 1;
    function _stepUrl(v) { return Array.isArray(v) ? v[0] : v || null; }

    var imageRow = document.createElement("div");
    imageRow.className = "detail-image-row";
    inner.appendChild(imageRow);

    // --- Left: previous gallery images (looping carousel) ---
    var leftPreviews = document.createElement("div");
    leftPreviews.className = "detail-side-previews detail-side-previews--left";
    var leftCount = Math.min(2, galleryItems.length - 1);
    for (var li = leftCount; li >= 1; li--) {
        (function (offset) {
            var idx = (currentIdx - offset + galleryItems.length) % galleryItems.length;
            var gi = galleryItems[idx];
            var thumb = document.createElement("div");
            thumb.className = "detail-side-thumb";
            // Further from center = smaller
            if (offset === 2) thumb.classList.add("detail-side-thumb--far");
            thumb.innerHTML = '<img src="' + SB.resolveThumbUrl(gi.url) + '" alt="" loading="lazy" />';
            thumb.addEventListener("click", function () {
                closeViewer();
                SB._showImageDetail(gi, galleryItems, idx);
            });
            leftPreviews.appendChild(thumb);
        })(li);
    }
    imageRow.appendChild(leftPreviews);

    // --- Center: step card fan ---
    var stepData = [
        { num: 1, url: item.url, available: true },
        { num: 2, url: _stepUrl(steps["2"]), available: !!steps["2"] },
        { num: 3, url: _stepUrl(steps["3"]), available: !!steps["3"] },
    ];

    var fan = document.createElement("div");
    fan.className = "detail-step-fan";
    imageRow.appendChild(fan);

    stepData.forEach(function (sd) {
        var isActive = (sd.num === currentStep);
        var diff = sd.num - currentStep;

        // Only render the active card and its immediate neighbours
        if (Math.abs(diff) > 1) return;

        var card = document.createElement("div");
        card.className = "detail-step-card" +
            (isActive ? " detail-step-card--active" : "") +
            (!sd.available ? " detail-step-card--empty" : "") +
            (diff < 0 ? " detail-step-card--left" : "") +
            (diff > 0 ? " detail-step-card--right" : "");

        if (sd.available && sd.url) {
            card.innerHTML = '<img src="' + SB.resolveImageUrl(sd.url) + '" alt="Step ' + sd.num + '" />';
        }

        // Step label badge
        var badge = document.createElement("span");
        badge.className = "detail-step-badge";
        var labels = { 1: "Base", 2: "Refine", 3: "Upscale" };
        badge.textContent = labels[sd.num];
        card.appendChild(badge);

        if (sd.available && !isActive) {
            card.style.cursor = "pointer";
            card.addEventListener("click", function () {
                item._viewStep = sd.num;
                closeViewer();
                SB._showImageDetail(item, galleryItems, currentIdx);
            });
        }
        fan.appendChild(card);
    });

    // --- Right: next gallery images (looping carousel) ---
    var rightPreviews = document.createElement("div");
    rightPreviews.className = "detail-side-previews detail-side-previews--right";
    var rightCount = Math.min(2, galleryItems.length - 1);
    for (var ri = 1; ri <= rightCount; ri++) {
        (function (offset) {
            var idx = (currentIdx + offset) % galleryItems.length;
            var gi = galleryItems[idx];
            var thumb = document.createElement("div");
            thumb.className = "detail-side-thumb";
            if (offset === 2) thumb.classList.add("detail-side-thumb--far");
            thumb.innerHTML = '<img src="' + SB.resolveThumbUrl(gi.url) + '" alt="" loading="lazy" />';
            thumb.addEventListener("click", function () {
                closeViewer();
                SB._showImageDetail(gi, galleryItems, idx);
            });
            rightPreviews.appendChild(thumb);
        })(ri);
    }
    imageRow.appendChild(rightPreviews);

    // === Refine / re-run buttons ===
    var refineBar = document.createElement("div");
    refineBar.className = "detail-refine-bar";

    var hasStep2 = steps["2"] && steps["2"].length;
    var hasStep3 = steps["3"] && steps["3"].length;

    // Step 2 button: "Refine to Step 2" or "Re-run Step 2"
    var btn2 = document.createElement("button");
    btn2.className = "detail-refine-btn" + (hasStep2 ? " detail-refine-btn--rerun" : "");
    btn2.textContent = hasStep2 ? "Re-run Step 2" : "Refine to Step 2";
    btn2.addEventListener("click", function () {
        // Re-run (step already exists) rolls a fresh seed; first refine keeps continuity.
        SB._refineImage(item, galleryItems, currentIdx, overlay, 2, !!hasStep2);
    });
    refineBar.appendChild(btn2);

    // Step 3 button: "Upscale to Step 3" or "Re-run Step 3"
    var btn3 = document.createElement("button");
    btn3.className = "detail-refine-btn" + (hasStep3 ? " detail-refine-btn--rerun" : "");
    btn3.textContent = hasStep3 ? "Re-run Step 3" : "Upscale to Step 3";
    if (!hasStep2) {
        btn3.disabled = true;
        btn3.title = "Refine to step 2 first";
    } else {
        btn3.addEventListener("click", function () {
            // Re-run (step already exists) rolls a fresh seed; first upscale keeps continuity.
            SB._refineImage(item, galleryItems, currentIdx, overlay, 3, !!hasStep3);
        });
    }
    refineBar.appendChild(btn3);

    // Workshop entry (phase B2): fix / split / extract from any gallery
    // image. No callback needed — every verb result registers its lineage
    // in the asset registry, so edits join this image's book automatically.
    var wsBtn = document.createElement("button");
    wsBtn.className = "detail-refine-btn detail-refine-btn--ws";
    wsBtn.innerHTML = SB.craftIcon("wand", 13) + " Workshop";
    wsBtn.title = "Open in the Workshop (change, re-angle, erase, extend, split, extract)";
    wsBtn.addEventListener("click", function () {
        if (!SB.workshop) return;
        var stepNum = item._viewStep || 1;
        var v = (item.steps || {})[String(stepNum)];
        var url = stepNum === 1 ? item.url : ((Array.isArray(v) ? v[0] : v) || item.url);
        SB.workshop.open(url, { label: "gallery" });
    });
    refineBar.appendChild(wsBtn);

    inner.appendChild(refineBar);

    // Inline preview area (for refinement progress)
    var previewArea = document.createElement("div");
    previewArea.className = "detail-preview-area";
    previewArea.id = "detailPreviewArea";
    inner.appendChild(previewArea);

    // === Metadata row (compact) ===
    var meta = item.meta || {};
    var infoParts = [];
    if (meta.style) infoParts.push(esc(meta.style.tag));
    if (meta.character) infoParts.push(esc(meta.character.tag));
    if (meta.action) infoParts.push(esc(meta.action.tag));
    if (meta.location) infoParts.push(esc(meta.location.tag));
    if (item.params && item.params.seed && item.params.seed !== -1) {
        infoParts.push("seed:" + esc(String(item.params.seed)));
    }
    if (infoParts.length) {
        var metaLine = document.createElement("div");
        metaLine.className = "detail-meta-line";
        metaLine.innerHTML = infoParts.map(function (p) { return '<code>' + p + '</code>'; }).join(' ');
        inner.appendChild(metaLine);
    }

    // === "Add to Storyboard" action ===
    (function () {
        var projects = SB.loadProjects();
        if (!projects.length) return;

        var shotBar = document.createElement("div");
        shotBar.className = "detail-shot-bar";

        var projSelect = document.createElement("select");
        projSelect.className = "detail-shot-select";
        var activeId = SB.getActiveProjectId();
        projects.forEach(function (p) {
            var opt = document.createElement("option");
            opt.value = p.id;
            opt.textContent = p.name || "Untitled";
            if (p.id === activeId) opt.selected = true;
            projSelect.appendChild(opt);
        });
        shotBar.appendChild(projSelect);

        var addBtn = document.createElement("button");
        addBtn.className = "detail-apply-shot-btn";
        addBtn.textContent = "Add to Storyboard";
        addBtn.addEventListener("click", function () {
            var targetProjId = projSelect.value;

            var stepNum = item._viewStep || 1;
            var stepUrls = item.steps || {};
            function _resolveStep(v) { return Array.isArray(v) ? v[0] : v || null; }

            // Build media map with all available steps
            var mediaMap = {};
            // Step 1 (Base) always uses item.url
            mediaMap["1"] = { imageUrl: item.url, videoUrl: null, edits: [] };
            // Step 2 & 3 from item.steps
            if (stepUrls["2"]) {
                mediaMap["2"] = { imageUrl: _resolveStep(stepUrls["2"]), videoUrl: null, edits: [] };
            }
            if (stepUrls["3"]) {
                mediaMap["3"] = { imageUrl: _resolveStep(stepUrls["3"]), videoUrl: null, edits: [] };
            }

            // Load shots for the target project
            var targetShots = [];
            try { targetShots = JSON.parse(SB.db.get("bw_shots_" + targetProjId)) || []; }
            catch (e) { targetShots = []; }

            var m = item.meta || {};
            var newShot = {
                id: "shot_" + Date.now().toString(36),
                label: "Shot " + (targetShots.length + 1),
                styleId: m.style ? m.style.id : null,
                characterId: m.character ? m.character.id : null,
                locationId: m.location ? m.location.id : null,
                actionId: m.action ? m.action.id : null,
                notes: "",
                media: mediaMap,
                _viewStep: stepNum,
            };
            if (item.params) newShot.params = Object.assign({}, item.params);

            targetShots.push(newShot);
            SB.db.set("bw_shots_" + targetProjId, JSON.stringify(targetShots));

            // If added to the active project, refresh in-memory state + UI
            if (targetProjId === SB.getActiveProjectId()) {
                SB.state.storyboardShots = targetShots;
                SB.renderStoryboardPreview();
                var newIdx = targetShots.length - 1;
                closeViewer();
                SB.setActiveFeature("storyboard");
                SB._showShotDetail(newIdx);
            } else {
                // Different project — just confirm
                addBtn.textContent = "Added!";
                addBtn.disabled = true;
                setTimeout(function () {
                    addBtn.textContent = "Add to Storyboard";
                    addBtn.disabled = false;
                }, 1500);
            }
        });
        shotBar.appendChild(addBtn);

        inner.appendChild(shotBar);
    })();

    // === Edits bundle strip (clickable → full-size lightbox) ===
    var edits = item.edits || [];
    if (edits.length) {
        var editSection = document.createElement("div");
        editSection.className = "detail-bundle-section";
        var editLabel = document.createElement("div");
        editLabel.className = "detail-bundle-label";
        editLabel.textContent = "Edits (" + edits.length + ")";
        editSection.appendChild(editLabel);

        var editStrip = document.createElement("div");
        editStrip.className = "detail-bundle-strip";
        edits.forEach(function (ed, edIdx) {
            var wrap = document.createElement("div");
            wrap.className = "detail-bundle-thumb detail-bundle-thumb--clickable";
            wrap.title = (ed.type || "edit") + ": " + (ed.prompt || "").slice(0, 60);
            var img = document.createElement("img");
            img.src = SB.resolveImageUrl(ed.url);
            img.alt = ed.type || "edit";
            img.loading = "lazy";
            wrap.appendChild(img);
            var badge = document.createElement("span");
            badge.className = "detail-bundle-badge";
            badge.textContent = ed.type === "camera" ? "cam" : ed.type === "inpaint" ? "paint" : ed.type === "apose" ? "pose" : "edit";
            wrap.appendChild(badge);
            wrap.addEventListener("click", function () {
                SB._showMediaLightbox({
                    type: "image",
                    url: SB.resolveImageUrl(ed.url),
                    label: (ed.type || "edit") + (ed.prompt ? ": " + ed.prompt.slice(0, 80) : ""),
                    items: edits,
                    currentIdx: edIdx,
                    resolveUrl: function (e) { return SB.resolveImageUrl(e.url); },
                    getLabel: function (e) { return (e.type || "edit") + (e.prompt ? ": " + e.prompt.slice(0, 80) : ""); },
                });
            });
            editStrip.appendChild(wrap);
        });
        editSection.appendChild(editStrip);
        inner.appendChild(editSection);
    }

    // === Videos bundle strip (clickable → full-size player) ===
    var videos = item.videos || [];
    if (videos.length) {
        var vidSection = document.createElement("div");
        vidSection.className = "detail-bundle-section";
        var vidLabel = document.createElement("div");
        vidLabel.className = "detail-bundle-label";
        vidLabel.textContent = "Videos (" + videos.length + ")";
        vidSection.appendChild(vidLabel);

        var vidStrip = document.createElement("div");
        vidStrip.className = "detail-bundle-strip";
        videos.forEach(function (v, vIdx) {
            var wrap = document.createElement("div");
            wrap.className = "detail-bundle-thumb detail-bundle-thumb--video detail-bundle-thumb--clickable";
            wrap.title = (v.prompt || "").slice(0, 80);
            var vid = document.createElement("video");
            vid.src = SB.resolveVideoUrl(v.url);
            vid.muted = true;
            vid.preload = "metadata";
            vid.addEventListener("mouseenter", function () { try { vid.play(); } catch (e) {} });
            vid.addEventListener("mouseleave", function () { try { vid.pause(); vid.currentTime = 0; } catch (e) {} });
            wrap.appendChild(vid);
            var badge = document.createElement("span");
            badge.className = "detail-bundle-badge detail-bundle-badge--video";
            badge.textContent = "video";
            wrap.appendChild(badge);
            wrap.addEventListener("click", function (e) {
                e.stopPropagation();
                SB._showMediaLightbox({
                    type: "video",
                    url: SB.resolveVideoUrl(v.url),
                    label: v.prompt ? v.prompt.slice(0, 80) : "Video",
                    items: videos,
                    currentIdx: vIdx,
                    resolveUrl: function (vi) { return SB.resolveVideoUrl(vi.url); },
                    getLabel: function (vi) { return vi.prompt ? vi.prompt.slice(0, 80) : "Video"; },
                });
            });
            vidStrip.appendChild(wrap);
        });
        vidSection.appendChild(vidStrip);
        inner.appendChild(vidSection);
    }

    // === Scene usage section ===
    var sceneUsages = SB.findScenesForGalleryItem(item);
    if (sceneUsages.length) {
        var sceneSection = document.createElement("div");
        sceneSection.className = "detail-bundle-section";
        var sceneLabel = document.createElement("div");
        sceneLabel.className = "detail-bundle-label";
        sceneLabel.textContent = "Used in (" + sceneUsages.length + " shot" + (sceneUsages.length > 1 ? "s" : "") + ")";
        sceneSection.appendChild(sceneLabel);

        var sceneStrip = document.createElement("div");
        sceneStrip.className = "detail-scene-strip";
        sceneUsages.forEach(function (usage) {
            var chip = document.createElement("button");
            chip.className = "detail-scene-chip";
            chip.innerHTML = '<span class="detail-scene-chip-label">' + esc(usage.shotLabel) + '</span>' +
                (usage.sceneLabel ? '<span class="detail-scene-chip-scene">' + esc(usage.sceneLabel) + '</span>' : '') +
                '<span class="detail-scene-chip-type">' + esc(usage.matchType) + '</span>';
            chip.addEventListener("click", function () {
                closeViewer();
                // Switch to storyboard view before opening the shot detail
                SB.setActiveFeature("storyboard");
                SB._showShotDetail(usage.shotIdx);
            });
            sceneStrip.appendChild(chip);
        });
        sceneSection.appendChild(sceneStrip);
        inner.appendChild(sceneSection);
    }

    document.body.appendChild(overlay);

    // Keyboard nav (looping)
    function onKey(e) {
        // Self-remove if the overlay is gone (closed via backdrop/close button),
        // so stale listeners don't re-open the viewer on arrow keys elsewhere.
        if (!overlay.isConnected) { document.removeEventListener("keydown", onKey); return; }
        // Ignore arrow keys while typing in a field.
        var t = e.target;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        if (e.key === "Escape") { closeViewer(); }
        if (e.key === "ArrowLeft" && galleryItems.length > 1) {
            var prevIdx = (currentIdx - 1 + galleryItems.length) % galleryItems.length;
            closeViewer();
            SB._showImageDetail(galleryItems[prevIdx], galleryItems, prevIdx);
        }
        if (e.key === "ArrowRight" && galleryItems.length > 1) {
            var nextIdx = (currentIdx + 1) % galleryItems.length;
            closeViewer();
            SB._showImageDetail(galleryItems[nextIdx], galleryItems, nextIdx);
        }
    }
    document.addEventListener("keydown", onKey);
};

// ---- Refine: step 2 → step 3 (no step 1 re-run) ----
// Step 1 latent was saved during initial generation. We use the stored
// step1_prompt_id and latent_prefix from the gallery item to feed step 2.

SB._refineImage = async function (item, galleryItems, currentIdx, overlay, targetStep, rerun) {
    if (!item.params) {
        alert("This image doesn't have stored generation params. Only newly generated images can be refined.");
        return;
    }

    // Track active generation so mini-preview overlay works when navigating away
    var genEntityId = (item.meta && item.meta.character && item.meta.character.id)
        || (item.meta && item.meta.style && item.meta.style.id)
        || (item.meta && item.meta.location && item.meta.location.id)
        || "unknown";
    var genType = (item.meta && item.meta.character) ? "characters"
        : (item.meta && item.meta.style) ? "styles"
        : (item.meta && item.meta.location) ? "locations"
        : (item.meta && item.meta.action) ? "actions" : "characters";
    SB._activeEntityGen = { type: genType, entityId: genEntityId, jobId: null, percent: 0, previewUrl: null };

    // UI elements
    var previewArea = document.getElementById("detailPreviewArea");
    var refineBtns = overlay.querySelectorAll(".detail-refine-bar button");
    refineBtns.forEach(function (b) { b.disabled = true; });

    if (!item.steps) item.steps = {};

    // Determine effective target step (handle auto-advance)
    var effectiveTarget = targetStep || (item.steps["2"] ? 3 : 2);

    // Re-run: roll a fresh seed and drop this step's cached output (and any
    // higher, now-stale steps) so _runRefinement actually regenerates it and
    // produces a new variation instead of returning the identical cached result.
    if (rerun) {
        item.params = Object.assign({}, item.params, { seed: SB._randomSeed() });
        for (var _rs = effectiveTarget; _rs <= 3; _rs++) {
            delete item.steps[String(_rs)];
        }
    }

    // Show progress UI
    function showProgress(label) {
        if (previewArea) {
            previewArea.innerHTML =
                '<div class="inline-preview">' +
                    '<div class="inline-preview-header"><span>' + label + '</span>' +
                    '<span class="inline-preview-pct" id="refinePreviewPct">0%</span></div>' +
                    '<div class="inline-preview-bar-track">' +
                        '<div class="inline-preview-bar-fill" id="refinePreviewBar" style="width:0%"></div>' +
                    '</div>' +
                    '<div class="inline-preview-img-wrap">' +
                        '<img id="refinePreviewImg" src="" alt="preview" />' +
                    '</div>' +
                '</div>';
        }
    }
    showProgress("Refining...");

    try {
        var refResult = await SB._runRefinement({
            targetStep: effectiveTarget,
            params: item.params,
            steps: item.steps,
            entityId: genEntityId, entityType: genType,   // resume-save target on refresh
            step2PromptId: item._step2PromptId || null,
            onProgress: function (stepLabel, pct) {
                try {
                    var bar = document.getElementById("refinePreviewBar");
                    var lbl = document.getElementById("refinePreviewPct");
                    if (bar) bar.style.width = pct + "%";
                    if (lbl) lbl.textContent = stepLabel + " " + pct + "%";
                    refineBtns.forEach(function (b) { if (b.isConnected) b.textContent = stepLabel + " " + pct + "%"; });
                } catch (e) {}
            },
            onPreview: function (stepLabel, url) {
                try {
                    var img = document.getElementById("refinePreviewImg");
                    if (img) {
                        if (img.src && img.src.startsWith("blob:")) URL.revokeObjectURL(img.src);
                        img.src = url;
                    }
                } catch (e) {}
            },
            onStepComplete: function (stepNum, outs) {
                item.steps[String(stepNum)] = outs;
            },
        });

        // Persist step2 prompt ID
        if (refResult.step2PromptId) item._step2PromptId = refResult.step2PromptId;

        // Persist step data to the asset registry
        SB.assets.persistSteps(item);

        SB._activeEntityGen = null;
        SB._completeMiniPreview();

        item._viewStep = refResult.finishedStep || effectiveTarget;
        overlay.remove();
        SB._showImageDetail(item, galleryItems, currentIdx);

    } catch (err) {
        console.error("Refinement error:", err);
        SB._activeEntityGen = null;
        SB._completeMiniPreview();
        alert("Refinement error: " + err.message);
        try { refineBtns.forEach(function (b) { if (b.isConnected) b.disabled = false; }); } catch (e) {}
    }
};

// ---- Media lightbox (full-screen image/video viewer with prev/next) ----

/**
 * Show a full-screen lightbox for an image or video with prev/next navigation.
 *
 * @param {Object} opts
 * @param {string}  opts.type       - "image" or "video"
 * @param {string}  opts.url        - Resolved URL of the current item
 * @param {string}  [opts.label]    - Caption text
 * @param {Array}   opts.items      - Full array of items for prev/next navigation
 * @param {number}  opts.currentIdx - Index of current item in items array
 * @param {Function} opts.resolveUrl - function(item) → resolved URL string
 * @param {Function} [opts.getLabel] - function(item) → label string
 */
SB._showMediaLightbox = function (opts) {
    var existing = document.getElementById("mediaLightboxOverlay");
    if (existing) existing.remove();

    var items = opts.items || [];
    var idx = opts.currentIdx || 0;
    var type = opts.type || "image";
    var resolveUrl = opts.resolveUrl || function (i) { return i.url; };
    var getLabel = opts.getLabel || function () { return ""; };

    var overlay = document.createElement("div");
    overlay.id = "mediaLightboxOverlay";
    overlay.className = "media-lightbox-overlay";

    // Close on backdrop click
    overlay.addEventListener("click", function (e) {
        if (e.target === overlay) overlay.remove();
    });

    var container = document.createElement("div");
    container.className = "media-lightbox-container";
    overlay.appendChild(container);

    // Close button
    var closeBtn = document.createElement("button");
    closeBtn.className = "media-lightbox-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", function () { overlay.remove(); });
    container.appendChild(closeBtn);

    // Left arrow
    if (idx > 0) {
        var leftArr = document.createElement("button");
        leftArr.className = "media-lightbox-arrow media-lightbox-arrow--left";
        leftArr.innerHTML = "&#8249;";
        leftArr.addEventListener("click", function (e) {
            e.stopPropagation();
            overlay.remove();
            SB._showMediaLightbox(Object.assign({}, opts, {
                currentIdx: idx - 1,
                url: resolveUrl(items[idx - 1]),
                label: getLabel(items[idx - 1]),
                type: items[idx - 1].url && items[idx - 1].url.match(/\.(mp4|webm|mov)/i) ? "video" : type,
            }));
        });
        container.appendChild(leftArr);
    }

    // Right arrow
    if (idx < items.length - 1) {
        var rightArr = document.createElement("button");
        rightArr.className = "media-lightbox-arrow media-lightbox-arrow--right";
        rightArr.innerHTML = "&#8250;";
        rightArr.addEventListener("click", function (e) {
            e.stopPropagation();
            overlay.remove();
            SB._showMediaLightbox(Object.assign({}, opts, {
                currentIdx: idx + 1,
                url: resolveUrl(items[idx + 1]),
                label: getLabel(items[idx + 1]),
                type: items[idx + 1].url && items[idx + 1].url.match(/\.(mp4|webm|mov)/i) ? "video" : type,
            }));
        });
        container.appendChild(rightArr);
    }

    // Media element
    var mediaWrap = document.createElement("div");
    mediaWrap.className = "media-lightbox-media";

    var url = opts.url || resolveUrl(items[idx]);

    if (type === "video") {
        var vid = document.createElement("video");
        vid.src = url;
        vid.controls = true;
        vid.autoplay = true;
        vid.loop = true;
        vid.className = "media-lightbox-video";
        mediaWrap.appendChild(vid);
    } else {
        var img = document.createElement("img");
        img.src = url;
        img.alt = "Full size";
        img.className = "media-lightbox-img";
        mediaWrap.appendChild(img);
    }
    container.appendChild(mediaWrap);

    // Label / caption
    var label = opts.label || getLabel(items[idx]);
    if (label) {
        var cap = document.createElement("div");
        cap.className = "media-lightbox-caption";
        cap.textContent = label;
        container.appendChild(cap);
    }

    // Counter
    if (items.length > 1) {
        var counter = document.createElement("div");
        counter.className = "media-lightbox-counter";
        counter.textContent = (idx + 1) + " / " + items.length;
        container.appendChild(counter);
    }

    document.body.appendChild(overlay);

    // Keyboard nav
    function onKey(e) {
        if (!overlay.isConnected) { document.removeEventListener("keydown", onKey); return; }
        if (e.key === "Escape") { overlay.remove(); document.removeEventListener("keydown", onKey); }
        if (e.key === "ArrowLeft" && idx > 0) {
            e.stopPropagation();
            overlay.remove(); document.removeEventListener("keydown", onKey);
            SB._showMediaLightbox(Object.assign({}, opts, {
                currentIdx: idx - 1,
                url: resolveUrl(items[idx - 1]),
                label: getLabel(items[idx - 1]),
            }));
        }
        if (e.key === "ArrowRight" && idx < items.length - 1) {
            e.stopPropagation();
            overlay.remove(); document.removeEventListener("keydown", onKey);
            SB._showMediaLightbox(Object.assign({}, opts, {
                currentIdx: idx + 1,
                url: resolveUrl(items[idx + 1]),
                label: getLabel(items[idx + 1]),
            }));
        }
    }
    document.addEventListener("keydown", onKey);
};

// ---- Build quick-image params ----
