/**
 * gallery.js – URL helper, gallery state, gallery rendering and filtering.
 */
window.SB = window.SB || {};

// ---- URL helper ----

SB.resolveImageUrl = function (url) {
    if (url && url.startsWith("/view")) {
        // Proxy through backend to avoid CORS issues with ComfyUI
        var api = (SB.getApiBaseUrl() || "http://127.0.0.1:9000").replace(/\/+$/, "");
        return api + "/api/comfyui" + url;
    }
    return url;
};

/**
 * Return a low-resolution thumbnail URL for picker cards.
 * Uses the /api/comfyui/thumb endpoint which resizes to ~200px and caches.
 */
SB.resolveThumbUrl = function (url) {
    if (url && url.startsWith("/view")) {
        var api = (SB.getApiBaseUrl() || "http://127.0.0.1:9000").replace(/\/+$/, "");
        return api + "/api/comfyui/thumb" + url.slice(5); // strip "/view", keep "?filename=..."
    }
    return url;
};

// ---- Gallery state ----
SB._galleryFilter = "all"; // "all" | "styles" | "characters" | "locations" | "actions"
SB._galleryStepFilter = "all"; // "all" | "1" | "2" | "3"

// ---- Gallery rendering with filters ----

SB.renderEntityGallery = function (type, entityId) {
    var galleryEl = document.getElementById("wildcardGallery");
    if (!galleryEl) return;

    // Read from the unified asset registry (grouped into books)
    var allItems = SB.assets.queryAsBooks(entityId);

    // Ancestor context filter: when viewing a child entity through a parent
    // hierarchy (nav path), only show images generated with that parent context.
    var navPath = (SB._entityNavPath && SB._entityNavPath[type]) || [];
    if (navPath.length && allItems.length) {
        allItems = allItems.filter(function (item) {
            if (!item.meta || !item.meta._resolvedChains) return true;
            var chain = item.meta._resolvedChains[type];
            if (!chain || !chain.length) return true;
            var chainIds = chain.map(function (ref) { return ref && ref.id; });
            return navPath.every(function (ancestorId) {
                return chainIds.indexOf(ancestorId) >= 0;
            });
        });
    }

    // Filter by entity type
    var filter = SB._galleryFilter;
    var items = allItems;
    if (filter !== "all" && allItems.length) {
        items = allItems.filter(function (item) {
            if (!item.meta) return true;
            var m = item.meta[filter === "styles" ? "style" : filter.replace(/s$/, "")];
            var activeId = SB.state.activeEntity[filter];
            if (!activeId || !m) return true;
            return m.id === activeId;
        });
    }

    // Step filtering: steps 2/3 are stored inside item.steps, not as separate entries
    var stepFilter = SB._galleryStepFilter;

    // Count items per step for badge display
    var stepCounts = { "1": 0, "2": 0, "3": 0 };
    allItems.forEach(function (item) {
        stepCounts["1"]++;
        if (item.steps && item.steps["2"]) stepCounts["2"]++;
        if (item.steps && item.steps["3"]) stepCounts["3"]++;
    });
    var hasMultipleSteps = stepCounts["2"] > 0 || stepCounts["3"] > 0;

    // When filtering by step 2 or 3, only show items that have that step
    if (stepFilter === "2" || stepFilter === "3") {
        items = items.filter(function (item) {
            return item.steps && item.steps[stepFilter];
        });
    }

    // Build filter bar
    var filterTypes = ["all", "styles", "characters", "locations", "actions"];
    var filterHtml = '<div class="gallery-filters">' +
        filterTypes.map(function (f) {
            var label = f === "all" ? "All" : f.charAt(0).toUpperCase() + f.slice(1);
            var cls = f === filter ? "gallery-filter-btn active" : "gallery-filter-btn";
            return '<button class="' + cls + '" data-gallery-filter="' + f + '">' + label + '</button>';
        }).join("");

    // Step filter buttons (only show if there are images from multiple steps)
    if (hasMultipleSteps) {
        filterHtml += '<span class="gallery-filter-sep"></span>';
        ["all", "1", "2", "3"].forEach(function (s) {
            var label = s === "all" ? "All steps" : "S" + s;
            var count = s === "all" ? allItems.length : stepCounts[s];
            var cls = s === stepFilter ? "gallery-filter-btn gallery-step-btn active" : "gallery-filter-btn gallery-step-btn";
            if (s !== "all" && count === 0) cls += " gallery-filter-btn--empty";
            filterHtml += '<button class="' + cls + '" data-gallery-step="' + s + '">' + label +
                (count > 0 ? '<span class="gallery-filter-count">' + count + '</span>' : '') + '</button>';
        });
    }

    filterHtml += '</div>';

    if (!allItems.length) {
        galleryEl.innerHTML = filterHtml +
            '<div class="gallery-empty">No images yet. Use "Quick image" to generate a test render.</div>';
        wireFilterButtons(galleryEl, type, entityId);
        return;
    }

    var thumbsHtml = items.map(function (item, idx) {
        // Determine which URL to show based on step filter
        var displayUrl = item.url; // default: step 1
        var displayStep = "1";
        function _stepUrl(s) { var v = s; return Array.isArray(v) ? v[0] : v; }
        if (stepFilter === "2" && item.steps && item.steps["2"]) {
            displayUrl = _stepUrl(item.steps["2"]); displayStep = "2";
        } else if (stepFilter === "3" && item.steps && item.steps["3"]) {
            displayUrl = _stepUrl(item.steps["3"]); displayStep = "3";
        }
        // Badge: show highest available step
        var maxStep = (item.steps && item.steps["3"]) ? "3" : (item.steps && item.steps["2"]) ? "2" : "";
        var stepBadge = maxStep ? '<span class="thumb-step-badge">S' + (stepFilter !== "all" ? displayStep : maxStep) + '</span>' : '';
        // Book indicators: edit count, video count, scene usage
        var editCount = (item.edits && item.edits.length) || 0;
        var videoCount = (item.videos && item.videos.length) || 0;
        var derivCount = editCount + videoCount;
        var bookBadge = derivCount > 0
            ? '<span class="thumb-book-badge" title="' + editCount + ' edit(s), ' + videoCount + ' video(s)">' + derivCount + '</span>'
            : '';
        return '<div class="thumb' + (derivCount > 0 ? ' thumb--book' : '') + '" data-gallery-idx="' + idx + '" draggable="true">' +
            '<img src="' + SB.resolveThumbUrl(displayUrl) + '" alt="preview" loading="lazy" draggable="false">' +
            stepBadge + bookBadge +
            '</div>';
    }).join("");

    var countText = items.length === allItems.length
        ? "Recent images (" + allItems.length + ")"
        : "Showing " + items.length + " of " + allItems.length;

    galleryEl.innerHTML = filterHtml +
        '<div class="gallery-title">' + countText + '</div>' +
        '<div class="thumb-grid">' + thumbsHtml + '</div>';

    wireFilterButtons(galleryEl, type, entityId);

    // Click → detail card
    galleryEl.querySelectorAll(".thumb").forEach(function (thumb) {
        thumb.addEventListener("click", function () {
            var idx = parseInt(thumb.dataset.galleryIdx, 10);
            var item = items[idx];
            if (item) SB._showImageDetail(item, items, idx);
        });
        // Draggable onto character-views / ref-sheet cells (carries the book URL).
        thumb.addEventListener("dragstart", function (ev) {
            var idx = parseInt(thumb.dataset.galleryIdx, 10);
            var item = items[idx];
            if (item && item.url) {
                ev.dataTransfer.setData("application/x-sb-book", item.url);
                ev.dataTransfer.setData("text/plain", item.url);
                ev.dataTransfer.effectAllowed = "copy";
            }
        });
    });

    function wireFilterButtons(el, t, eid) {
        el.querySelectorAll("[data-gallery-filter]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                SB._galleryFilter = btn.dataset.galleryFilter;
                SB.renderEntityGallery(t, eid);
            });
        });
        el.querySelectorAll("[data-gallery-step]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                SB._galleryStepFilter = btn.dataset.galleryStep;
                SB.renderEntityGallery(t, eid);
            });
        });
    }
};
