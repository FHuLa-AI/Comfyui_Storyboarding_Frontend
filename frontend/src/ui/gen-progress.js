/**
 * gen-progress.js — Central, DOM-free projection of job progress onto the UI.
 *
 * Problem this solves: generation flows used to paint progress through closure
 * callbacks that captured DOM elements at start time. Navigation rebuilds the
 * panels via innerHTML, destroying those elements — the job kept running but
 * no mounted UI reflected it ("the job tracker loses track of progress").
 *
 * Design:
 *   - All job state (percent/status/previewUrl) lives on the job object in
 *     SB.jobs. This module subscribes ONCE to the global job events and
 *     resolves target elements AT EVENT TIME (never captured).
 *   - Flows that still pass per-job onProgress/onPreview callbacks are
 *     considered "self-managed" and are skipped here to avoid double-painting
 *     (this enables incremental migration flow by flow).
 *   - syncMini() rebuilds the mini-preview tracking from the job registry when
 *     the single-slot SB._activeEntityGen was clobbered or cleared while jobs
 *     are still running (concurrent generations, competing flows).
 *
 * Loaded after: jobs.js. May be loaded before quick-gen.js — all SB._update*
 * helpers are resolved at event time.
 */
window.SB = window.SB || {};

SB.genProgress = (function () {

    var _wired = false;

    // ---- Helpers ----

    function _selfManaged(job, cbName) {
        return !!(job && job._cbs && job._cbs[cbName]);
    }

    function _isVideoType(type) {
        return type === "video" || type === "transition" ||
               type === "wan_svi" || type === "ltx_chain";
    }

    /** Live shot-card thumb element for a shot index (resolved NOW). */
    function _liveThumb(idx) {
        var panel = document.getElementById("generationPanel");
        if (!panel) return null;
        var card = panel.querySelector('.card-pol[data-shot-idx="' + idx + '"]');
        return card ? card.querySelector(".card-pol-img") : null;
    }

    /** True when the tracked mini-preview job matches this job. */
    function _isTrackedGen(job) {
        return !!(SB._activeEntityGen && SB._activeEntityGen.jobId === job.id);
    }

    // ---- Shot-card painting ----

    function _paintShotProgress(job, info) {
        if (job.shotIdx == null || job.shotIdx < 0) return;
        var el = _liveThumb(job.shotIdx);
        if (!el) return;
        el.style.animation = "sb-pulse 1.5s ease-in-out infinite";
        var pct = (info && info.percent != null) ? info.percent : (job.percent || 0);
        if (el.querySelector("img")) {
            // A preview frame (or the existing shot image) is showing —
            // overlay the percentage without destroying the <img>.
            var pctEl = el.querySelector(".sb-gen-pct-overlay");
            if (!pctEl) {
                pctEl = document.createElement("span");
                pctEl.className = "sb-gen-pct-overlay";
                el.style.position = "relative";
                el.appendChild(pctEl);
            }
            pctEl.textContent = pct + "%";
        } else {
            el.innerHTML = '<div class="img-placeholder">' + pct + '%</div>';
        }
    }

    function _paintShotPreview(job, data) {
        if (job.shotIdx == null || job.shotIdx < 0) return;
        if (!data || !data.url) return;
        var el = _liveThumb(job.shotIdx);
        if (!el) return;
        var img = el.querySelector("img.sb-gen-preview");
        if (!img) {
            el.innerHTML = '<img class="sb-gen-preview" src="" alt="" ' +
                'style="width:100%;height:100%;object-fit:cover;opacity:0.7;" />';
            img = el.querySelector("img.sb-gen-preview");
        }
        img.src = data.url;
        el.style.animation = "sb-pulse 1.5s ease-in-out infinite";
    }

    function _paintShotDone(job) {
        if (job.shotIdx == null || job.shotIdx < 0) return;
        var el = _liveThumb(job.shotIdx);
        if (!el) return;
        el.style.animation = "";
        var pctEl = el.querySelector(".sb-gen-pct-overlay");
        if (pctEl) pctEl.remove();
    }

    // ---- Mini-preview painting ----

    function _paintMiniProgress(job, info) {
        if (!_isTrackedGen(job)) return;
        if (job.meta && job.meta._showcase) return; // showcase owns its preview
        var pct = (info && info.percent != null) ? info.percent : (job.percent || 0);
        SB._activeEntityGen.percent = pct;
        if (SB._updateMiniPreviewProgress) {
            try { SB._updateMiniPreviewProgress(pct, job.status || null); } catch (e) {}
        }
    }

    function _paintMiniPreview(job, data) {
        if (!_isTrackedGen(job)) return;
        if (job.meta && job.meta._showcase) return;
        if (!data || !data.url) return;
        SB._activeEntityGen.previewUrl = data.url;
        if (SB._updateMiniPreviewImage) {
            try { SB._updateMiniPreviewImage(data.url, _isVideoType(job.type)); } catch (e) {}
        }
    }

    // ---- Global wiring (runs once at load) ----

    function _wire() {
        if (_wired || !SB.jobs || !SB.jobs.on) return;
        _wired = true;

        SB.jobs.on("progress", function (job, info) {
            try {
                // Self-managed flows (they passed their own callbacks) paint
                // both their inline surface AND the mini-preview themselves —
                // skip entirely to avoid double-painting / double animator frames.
                if (_selfManaged(job, "onProgress")) return;
                _paintShotProgress(job, info);
                _paintMiniProgress(job, info);
            } catch (e) { /* never break the job pipeline over paint errors */ }
        });

        SB.jobs.on("preview", function (job, data) {
            try {
                if (_selfManaged(job, "onPreview")) return;
                _paintShotPreview(job, data);
                _paintMiniPreview(job, data);
            } catch (e) {}
        });

        SB.jobs.on("complete", function (job) {
            try {
                _paintShotDone(job);
                if (_isTrackedGen(job) && SB._completeMiniPreview) SB._completeMiniPreview();
            } catch (e) {}
        });

        SB.jobs.on("error", function (job) {
            try {
                _paintShotDone(job);
                if (_isTrackedGen(job) && SB._completeMiniPreview) SB._completeMiniPreview();
            } catch (e) {}
        });

        SB.jobs.on("cancel", function (job) {
            try { _paintShotDone(job); } catch (e) {}
        });
    }

    // ---- Mini-preview resilience ----

    /**
     * Ensure the mini-preview tracking reflects reality. Called on every
     * feature switch. If SB._activeEntityGen is stale (its job finished) or
     * missing while jobs are still running, rebuild it from the most recent
     * active job — the single-slot tracker no longer silently loses jobs.
     *
     * @param {string} [featureId] - the feature being navigated to.
     * @returns {object|null} the (possibly rebuilt) gen tracking object
     */
    function syncMini(featureId) {
        if (!SB.jobs) return SB._activeEntityGen || null;

        var gen = SB._activeEntityGen;

        // Drop stale tracking (job finished or vanished)
        if (gen && gen.jobId) {
            var tracked = SB.jobs.getById(gen.jobId);
            if (tracked && !SB.jobs.isInProgress(tracked)) gen = null;
        }

        // Rebuild from the registry when tracking was lost but jobs still run
        if (!gen) {
            var active = SB.jobs.getActive();
            var newest = null;
            for (var i = 0; i < active.length; i++) {
                if (active[i].meta && active[i].meta._showcase) continue; // showcase self-manages
                if (!newest || (active[i].createdAt || 0) > (newest.createdAt || 0)) newest = active[i];
            }
            if (newest) {
                gen = SB.jobs.rebuildGenFromJob(newest);
                SB._activeEntityGen = gen;
            }
        }

        if (!gen) return null;

        // Same visibility rule as before: entity panels draw their own inline
        // preview; everywhere else the floating overlay carries the progress.
        var isEntityPanel = ["styles", "characters", "locations", "actions"]
            .indexOf(featureId) >= 0;
        if (!isEntityPanel && SB._showMiniPreview) {
            try { SB._showMiniPreview(); } catch (e) {}
        }
        return gen;
    }

    _wire();

    return {
        syncMini: syncMini,
        // exposed for tests
        _paintShotProgress: _paintShotProgress,
        _paintShotPreview: _paintShotPreview,
        _paintShotDone: _paintShotDone,
        _isVideoType: _isVideoType,
    };
})();
