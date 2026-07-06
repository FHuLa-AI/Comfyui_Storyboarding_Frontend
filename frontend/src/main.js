/**
 * main.js – Application entry point.
 * Bottom dock navigation + theme toggle + app shell wiring.
 */
window.SB = window.SB || {};

// ---- Navigation structure (dock items) ----

SB.NAV = [
    { id: "storyboard", label: "Board",      icon: "film" },
    { id: "editor",     label: "Editor",     icon: "frame" },
    { id: "sep1",       type: "sep" },
    { id: "styles",     label: "Styles",     icon: "palette" },
    { id: "characters", label: "Characters", icon: "person" },
    { id: "locations",  label: "Locations",  icon: "pin" },
    { id: "actions",    label: "Poses",      icon: "pose" },
    { id: "sep2",       type: "sep" },
    { id: "settings",   label: "Settings",   icon: "gear" },
];

// ---- Render bottom dock ----

SB.renderNav = function () {
    var dock = document.getElementById("bottomDock");
    if (!dock) return;
    var active = SB.state.activeFeature;
    var html = '';

    SB.NAV.forEach(function (item) {
        if (item.type === "sep") {
            html += '<div class="dock-sep"></div>';
            return;
        }
        var isActive = item.id === active;
        html += '<button class="dock-btn' + (isActive ? ' active' : '') + '" data-nav-id="' + item.id + '" title="' + item.label + '">' +
            '<span class="dock-icon">' + SB.craftIcon(item.icon, 20) + '</span>' +
            '<span>' + item.label + '</span>' +
        '</button>';
    });

    dock.innerHTML = html;

    // Wire clicks
    dock.querySelectorAll("[data-nav-id]").forEach(function (btn) {
        btn.addEventListener("click", function () {
            SB.setActiveFeature(btn.dataset.navId);
        });
    });
};

// ---- Update active highlight ----

SB.updateActiveSideTabs = function () {
    document.querySelectorAll(".dock-btn[data-nav-id]").forEach(function (btn) {
        btn.classList.toggle("active", btn.dataset.navId === SB.state.activeFeature);
    });
};

// ---- Feature routing ----

SB.setActiveFeature = function (featureId) {
    SB.state.activeFeature = featureId;
    try { SB.db.set("bw_active_feature", featureId); } catch (e) {}

    SB.updateActiveSideTabs();
    SB.renderNav();
    SB.renderFeaturePanels(featureId);
};

SB.renderFeaturePanels = function (featureId) {
    // Hide A-Pose panel when leaving characters view
    if (featureId !== "characters") {
        var ap = SB.$("#charRefPanel");
        if (ap) { ap.classList.remove("char-ref-panel--visible"); ap.innerHTML = ""; }
    }

    // Keep the mini-preview in sync with the job registry. This also rebuilds
    // the tracking from active jobs when SB._activeEntityGen was clobbered
    // (concurrent generations) so navigation never loses a running job.
    if (SB.genProgress) {
        SB.genProgress.syncMini(featureId);
    } else if (SB._activeEntityGen &&
               ["styles", "characters", "locations", "actions"].indexOf(featureId) < 0) {
        SB._showMiniPreview();
    }
    // Showcase runs keep a preview visible everywhere (inline on its panel,
    // floating mini-preview otherwise) — sync after the feature switch renders.
    if (SB.showcaseUI && SB.showcaseUI.syncMiniPreview) {
        setTimeout(function () { SB.showcaseUI.syncMiniPreview(); }, 0);
    }

    switch (featureId) {
        case "styles":     SB.renderEntityEditor("styles", "Styles", "Visual styles with wildcards and LoRAs"); SB.renderEntityPreview("styles", "Style Wildcards"); break;
        case "characters": SB.renderEntityEditor("characters", "Characters", "Characters with prompts and LoRAs"); SB.renderEntityPreview("characters", "Character Wildcards"); break;
        case "locations":  SB.renderEntityEditor("locations", "Locations", "Locations and environments"); SB.renderEntityPreview("locations", "Location Wildcards"); break;
        case "actions":    SB.renderEntityEditor("actions", "Poses", "Poses and actions with LoRAs"); SB.renderEntityPreview("actions", "Pose Wildcards"); break;
        case "storyboard": SB.renderStoryboardEditor(); SB.renderStoryboardPreview(); break;
        case "editor":     SB.renderEditorPanel(); break;
        case "settings":   SB.renderSettingsPanel(); break;
        default:           SB.renderStoryboardEditor(); SB.renderStoryboardPreview(); break;
    }
};

// ---- Theme toggle ----

SB._initTheme = function () {
    // Theme is already set by the inline script in index.html (avoids flash).
    // This just wires the toggle button.
    var btn = document.getElementById("themeToggle");
    var icon = document.getElementById("themeIcon");
    if (!btn) return;

    function updateIcon() {
        var current = document.documentElement.getAttribute("data-theme");
        if (!current) {
            // System preference is controlling
            var dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
            icon.textContent = dark ? "☀" : "☾";
        } else {
            icon.textContent = current === "dark" ? "☀" : "☾";
        }
    }

    btn.addEventListener("click", function () {
        var current = document.documentElement.getAttribute("data-theme");
        var isDark;

        if (!current) {
            isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        } else {
            isDark = current === "dark";
        }

        var next = isDark ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", next);
        localStorage.setItem("sb_theme", next);
        updateIcon();
    });

    updateIcon();

    // Listen for system theme changes
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
        var saved = localStorage.getItem("sb_theme");
        if (!saved) updateIcon();
    });
};

// ---- Toast helper ----

SB.toast = function (msg, duration) {
    duration = duration || 2200;
    var container = document.getElementById("toastContainer");
    if (!container) return;
    var el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(function () {
        el.style.opacity = "0";
        el.style.transition = "opacity .3s";
        setTimeout(function () { el.remove(); }, 300);
    }, duration);
};

// ---- Boot ----

document.addEventListener("DOMContentLoaded", function () {
    SB.db.init().then(function () {
        // Bootstrap state from IndexedDB
        SB._initState();

        // Re-attach tracking for any jobs that were in flight before a refresh.
        // Must run after SB.db.init() (cache warm) and SB._initState() (state ready).
        if (SB.jobs && SB.jobs.restore) SB.jobs.restore();

        // Reconnect the showcase view to an in-flight pass (so a refresh mid-pass-2
        // resumes the live preview, not just the pass-1 review). Must run after
        // SB.jobs.restore() so the job is already re-tracked.
        if (SB.showcaseUI && SB.showcaseUI.resumeActive) SB.showcaseUI.resumeActive();

        // Resume any multi-step reference-sheet sessions interrupted by a refresh.
        if (SB._resumeRefSheets) SB._resumeRefSheets();

        // Resume any per-cell Ref/Views jobs that were in flight before a refresh.
        if (SB._resumeViewJobs) SB._resumeViewJobs();

        // Render navigation dock
        SB.renderNav();
        SB.setActiveFeature(SB.state.activeFeature);

        // Wire topbar buttons
        SB._initTheme();
        SB.wireConnectionButton();

        // Wire gear icon in topbar (redundant path — also in dock)
        var settingsBtn = document.getElementById("settingsBtn");
        if (settingsBtn) {
            settingsBtn.addEventListener("click", function () {
                if (SB.state.activeFeature === "settings") {
                    SB.setActiveFeature("storyboard");
                } else {
                    SB.setActiveFeature("settings");
                }
            });
        }

        // Auto-test connection on startup
        SB.testConnection().then(function (ok) { SB.setStatus(ok); });
    });
});
