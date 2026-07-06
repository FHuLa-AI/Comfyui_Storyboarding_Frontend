/**
 * editor.js — Timeline editor v1 (phase 3).
 *
 * A new top-level feature: assemble generated clips into a film on a
 * frame-proportional timeline.
 *
 *   Left panel   — clip bin: every generated video in the project, with
 *                  fps/frame metadata (probed by the media service).
 *   Center       — hero player + the timeline strip. Clip width ∝ frames.
 *                  Tap a clip to preview, drag to reorder, × to remove.
 *                  Export = backend concat (ffmpeg) → saved as a new asset.
 *
 * Per the UI philosophy: all interaction state lives in a module map
 * (SB._editor), never in the DOM — re-renders and navigation are free.
 * Timeline order persists per project in SB.db ("bw_timeline_<projectId>").
 */
window.SB = window.SB || {};

// In-memory editor state (survives re-renders; timeline order also persisted)
SB._editor = SB._editor || { selectedId: null, exporting: false, lastExportUrl: null };

(function () {

    function _tlKey() { return "bw_timeline_" + SB.getActiveProjectId(); }

    function _loadOrder() {
        try { return JSON.parse(SB.db.get(_tlKey()) || "[]"); } catch (e) { return []; }
    }
    function _saveOrder(ids) {
        try { SB.db.set(_tlKey(), JSON.stringify(ids)); } catch (e) {}
    }

    function _clips() {
        return SB.assets.query({ type: "video" });
    }

    /** Ordered timeline entries (assets resolved, missing ones dropped). */
    function _timeline() {
        var byId = {};
        _clips().forEach(function (c) { byId[c.id] = c; });
        return _loadOrder().map(function (id) { return byId[id]; }).filter(Boolean);
    }

    function _fmtDur(seconds) {
        if (seconds == null) return "";
        var m = Math.floor(seconds / 60), s = Math.round(seconds % 60);
        return m + ":" + String(s).padStart(2, "0");
    }

    function _clipMeta(clip) {
        var m = clip.media || {};
        return { fps: m.fps || null, frames: m.frames || null, duration: m.duration || null };
    }

    function _videoSrc(url) {
        if (!url) return "";
        if (url.indexOf("/api/") === 0) return SB.getApiBaseUrl() + url;
        return SB.resolveImageUrl ? SB.resolveImageUrl(url) : url;
    }

    function _thumbHtml(clip) {
        var esc = SB.escapeHtml;
        if (clip.parentUrl) {
            return '<img src="' + esc(SB.resolveImageUrl(clip.parentUrl)) + '" alt="" />';
        }
        return '<span class="ed-thumb-fallback">' + SB.craftIcon("video", 16) + '</span>';
    }

    // ---- Render ----

    SB.renderEditorPanel = function () {
        var esc = SB.escapeHtml;
        var clips = _clips();
        var timeline = _timeline();
        var inTimeline = {};
        timeline.forEach(function (c) { inTimeline[c.id] = true; });

        // Backfill metadata for clips that predate the media service
        clips.forEach(function (c) {
            if (!(c.media && c.media.fps) && !c._probing) {
                c._probing = true;
                SB.assets.probeVideo(c.url).then(function (info) {
                    if (info && SB.state.activeFeature === "editor") SB.renderEditorPanel();
                });
            }
        });

        // ── Left: clip bin ──
        var binHtml = clips.length ? clips.map(function (c) {
            var meta = _clipMeta(c);
            var badge = meta.frames
                ? meta.frames + "f · " + (meta.fps || "?") + "fps"
                : "analyzing…";
            return '<div class="ed-bin-clip' + (inTimeline[c.id] ? ' ed-bin-clip--used' : '') +
                '" data-ed-add="' + esc(c.id) + '" title="' +
                (inTimeline[c.id] ? 'Already on the timeline' : 'Tap to add to the timeline') + '">' +
                '<div class="ed-bin-thumb">' + _thumbHtml(c) + '</div>' +
                '<div class="ed-bin-info">' +
                    '<div class="ed-bin-name">' + esc((c.prompt || "clip").slice(0, 34) || "clip") + '</div>' +
                    '<div class="ed-bin-meta">' + badge + (meta.duration ? " · " + _fmtDur(meta.duration) : "") + '</div>' +
                '</div>' +
                (inTimeline[c.id] ? '<span class="ed-bin-check">✓</span>' : '<span class="ed-bin-plus">+</span>') +
            '</div>';
        }).join("") : '<div class="settings-hint" style="padding:1rem;">No video clips yet — generate some on the Board, then assemble them here.</div>';

        SB.$("#controlPanel").innerHTML =
            '<div class="panel-header">' +
                '<div class="panel-title">' + SB.craftIcon("film", 18) + ' Clip Bin</div>' +
                '<div class="panel-subtitle">' + clips.length + ' generated clip' + (clips.length !== 1 ? 's' : '') + '</div>' +
            '</div>' +
            '<div class="panel-body" style="overflow-y:auto;">' + binHtml + '</div>';

        // ── Center: hero + timeline ──
        var totalFrames = 0, totalDur = 0, allProbed = true;
        timeline.forEach(function (c) {
            var m = _clipMeta(c);
            if (m.frames) totalFrames += m.frames; else allProbed = false;
            if (m.duration) totalDur += m.duration;
        });

        var selected = timeline.find(function (c) { return c.id === SB._editor.selectedId; }) ||
                       timeline[0] || null;
        if (selected) SB._editor.selectedId = selected.id;

        var heroUrl = SB._editor.lastExportUrl && SB._editor.showExport
            ? SB._editor.lastExportUrl
            : (selected ? selected.url : null);

        var stripHtml;
        if (!timeline.length) {
            stripHtml = '<div class="ed-strip-empty">Tap clips in the bin to build your film ➜ they line up here, sized by frame count.</div>';
        } else {
            stripHtml = timeline.map(function (c, i) {
                var m = _clipMeta(c);
                // Width ∝ frames (48px per second at 16fps as baseline), clamped
                var w = m.frames ? Math.max(72, Math.min(360, Math.round(m.frames * 3))) : 96;
                var sel = c.id === SB._editor.selectedId && !SB._editor.showExport;
                return '<div class="ed-clip' + (sel ? ' ed-clip--sel' : '') + '" draggable="true" ' +
                    'data-ed-clip="' + esc(c.id) + '" data-ed-idx="' + i + '" style="width:' + w + 'px;">' +
                    '<div class="ed-clip-thumb">' + _thumbHtml(c) + '</div>' +
                    '<div class="ed-clip-label">' + (m.frames ? m.frames + 'f' : '…') + '</div>' +
                    '<button class="ed-clip-x" data-ed-remove="' + esc(c.id) + '" title="Remove from timeline">&times;</button>' +
                '</div>';
            }).join('<div class="ed-clip-gap"></div>');
        }

        SB.$("#generationPanel").innerHTML =
            '<div class="generation-header" style="display:flex;justify-content:space-between;align-items:baseline;gap:1rem;padding:0 .4rem .5rem;">' +
                '<div><div class="generation-title">' + SB.craftIcon("frame", 18) + ' Editor</div>' +
                '<div class="generation-subtitle">' +
                    (timeline.length
                        ? timeline.length + ' clip' + (timeline.length !== 1 ? 's' : '') + ' · ' +
                          (allProbed ? totalFrames + ' frames' : 'analyzing…') +
                          (totalDur ? ' · ' + _fmtDur(totalDur) : '')
                        : 'Assemble your clips into a film') +
                '</div></div>' +
                '<button class="btn btn-primary btn-small" id="edExportBtn"' +
                    (timeline.length && !SB._editor.exporting ? '' : ' disabled') + '>' +
                    (SB._editor.exporting ? 'Exporting…' : SB.icon("download", 13) + ' Export film') +
                '</button>' +
            '</div>' +
            '<div class="ed-hero">' +
                (heroUrl
                    ? '<video id="edHero" controls loop src="' + esc(_videoSrc(heroUrl)) + '"></video>' +
                      '<div class="ed-hero-frame" id="edFrameCounter"></div>'
                    : '<div class="ed-hero-empty">' + SB.craftIcon("video", 34) + '<div>Pick a clip to preview</div></div>') +
            '</div>' +
            '<div class="ed-strip" id="edStrip">' + stripHtml + '</div>';

        _wire();
    };

    // ---- Wiring ----

    function _wire() {
        // Bin: add to timeline
        document.querySelectorAll("[data-ed-add]").forEach(function (el) {
            el.addEventListener("click", function () {
                var id = el.dataset.edAdd;
                var order = _loadOrder();
                if (order.indexOf(id) >= 0) return;
                order.push(id);
                _saveOrder(order);
                SB._editor.selectedId = id;
                SB._editor.showExport = false;
                SB.renderEditorPanel();
            });
        });

        // Timeline: select / remove
        document.querySelectorAll("[data-ed-clip]").forEach(function (el) {
            el.addEventListener("click", function (e) {
                if (e.target.closest("[data-ed-remove]")) return;
                SB._editor.selectedId = el.dataset.edClip;
                SB._editor.showExport = false;
                SB.renderEditorPanel();
            });
        });
        document.querySelectorAll("[data-ed-remove]").forEach(function (btn) {
            btn.addEventListener("click", function (e) {
                e.stopPropagation();
                _saveOrder(_loadOrder().filter(function (id) { return id !== btn.dataset.edRemove; }));
                SB.renderEditorPanel();
            });
        });

        // Drag-reorder within the strip
        var dragId = null;
        document.querySelectorAll("[data-ed-clip]").forEach(function (el) {
            el.addEventListener("dragstart", function () {
                dragId = el.dataset.edClip;
                el.classList.add("ed-clip--dragging");
            });
            el.addEventListener("dragend", function () {
                el.classList.remove("ed-clip--dragging");
                document.querySelectorAll(".ed-clip--over").forEach(function (c) {
                    c.classList.remove("ed-clip--over");
                });
            });
            el.addEventListener("dragover", function (e) {
                e.preventDefault();
                if (el.dataset.edClip !== dragId) el.classList.add("ed-clip--over");
            });
            el.addEventListener("dragleave", function () { el.classList.remove("ed-clip--over"); });
            el.addEventListener("drop", function (e) {
                e.preventDefault();
                var targetId = el.dataset.edClip;
                if (!dragId || dragId === targetId) return;
                var order = _loadOrder();
                var from = order.indexOf(dragId), to = order.indexOf(targetId);
                if (from < 0 || to < 0) return;
                order.splice(from, 1);
                order.splice(to, 0, dragId);
                _saveOrder(order);
                SB.renderEditorPanel();
            });
        });

        // Frame counter on the hero player (frame-accurate via probed fps)
        var hero = document.getElementById("edHero");
        if (hero) {
            hero.addEventListener("timeupdate", function () {
                var counter = document.getElementById("edFrameCounter");
                if (!counter) return;
                var sel = _timeline().find(function (c) { return c.id === SB._editor.selectedId; });
                var fps = (sel && sel.media && sel.media.fps) || null;
                counter.textContent = fps
                    ? "frame " + Math.round(hero.currentTime * fps) + " · " + hero.currentTime.toFixed(2) + "s"
                    : hero.currentTime.toFixed(2) + "s";
            });
        }

        // Export
        var exportBtn = document.getElementById("edExportBtn");
        if (exportBtn) {
            exportBtn.addEventListener("click", async function () {
                var timeline = _timeline();
                if (!timeline.length || SB._editor.exporting) return;
                SB._editor.exporting = true;
                SB.renderEditorPanel();
                try {
                    var res = await fetch(SB.getApiBaseUrl() + "/api/media/concat", {
                        method: "POST",
                        headers: SB.comfyHeaders(),
                        body: JSON.stringify({
                            video_urls: timeline.map(function (c) { return c.url; }),
                        }),
                    });
                    var data = await res.json();
                    if (!res.ok) throw new Error(data.error || "Export failed");
                    SB._editor.lastExportUrl = data.url;
                    SB._editor.showExport = true;
                    SB.assets.add({
                        url: data.url, type: "video", sourceEntity: null,
                        prompt: "Film export (" + timeline.length + " clips)",
                        media: { fps: data.fps || null, frames: data.frames || null,
                                 duration: data.duration || null },
                    });
                    SB.toast("Film exported ✓ (" + (data.frames || "?") + " frames)");
                } catch (e) {
                    alert(e.message);
                } finally {
                    SB._editor.exporting = false;
                    SB.renderEditorPanel();
                }
            });
        }
    }
})();
