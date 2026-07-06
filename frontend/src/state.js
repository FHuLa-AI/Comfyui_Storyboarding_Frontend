/**
 * state.js – Global application state and localStorage helpers.
 */
window.SB = window.SB || {};

// ---- Safe localStorage wrapper ----

SB._safeSave = function (key, value) {
    SB.db.set(key, value);
    return true;
};

/**
 * Prune localStorage by removing the oldest gallery images when quota is exceeded.
 * Targets the largest keys first, trims each gallery to max 50 items per entity.
 */
SB._pruneStorage = function () {
    var MAX_PER_ENTITY = 50;
    var pruned = 0;
    var types = ["styles", "characters", "locations", "actions"];

    // Prune per-entity galleries
    types.forEach(function (type) {
        try {
            var key = "bw_gallery_" + type;
            var raw = SB.db.get(key);
            if (!raw) return;
            var obj = JSON.parse(raw);
            for (var entityId in obj) {
                var list = obj[entityId];
                if (Array.isArray(list) && list.length > MAX_PER_ENTITY) {
                    var removed = list.length - MAX_PER_ENTITY;
                    obj[entityId] = list.slice(0, MAX_PER_ENTITY);
                    pruned += removed;
                }
            }
            SB.db.set(key, JSON.stringify(obj));
        } catch (e) {}
    });

    // Prune asset registry
    try {
        var pid = SB.getActiveProjectId();
        if (pid) {
            var assetKey = "bw_assets_" + pid;
            var raw = SB.db.get(assetKey);
            if (raw) {
                var assets = JSON.parse(raw);
                if (Array.isArray(assets) && assets.length > 200) {
                    var removed = assets.length - 200;
                    assets = assets.slice(0, 200);
                    SB.db.set(assetKey, JSON.stringify(assets));
                    pruned += removed;
                }
            }
        }
    } catch (e) {}

    if (pruned > 0) console.log("[storage] Pruned", pruned, "old entries to free space");
};

// ---- localStorage entity CRUD ----

function storageKey(type) { return `bw_entities_${type}`; }

SB.loadEntities = function (type) {
    try {
        const raw = SB.db.get(storageKey(type));
        if (!raw) return [];
        const data = JSON.parse(raw);
        return Array.isArray(data) ? data : [];
    } catch (e) {
        console.error("Failed to load entities", type, e);
        return [];
    }
};

SB.saveEntities = function (type, list) {
    SB._safeSave(storageKey(type), JSON.stringify(list));
};

SB.addEntity = function (type, entity) {
    const list = SB.loadEntities(type);
    list.push(entity);
    SB.saveEntities(type, list);
    return entity;
};

SB.deleteEntity = function (type, id) {
    const list = SB.loadEntities(type).filter(e => e.id !== id);
    SB.saveEntities(type, list);
};

// ---- Storyboard projects ----

SB.loadProjects = function () {
    try { return JSON.parse(SB.db.get("bw_projects")) || []; }
    catch (e) { return []; }
};

SB.saveProjects = function (list) {
    SB._safeSave("bw_projects", JSON.stringify(list));
};

SB.getActiveProjectId = function () {
    return SB.db.get("bw_active_project") || null;
};

SB.setActiveProjectId = function (id) {
    if (id) SB.db.set("bw_active_project", id);
    else SB.db.remove("bw_active_project");
};

SB.createProject = function (name) {
    var projects = SB.loadProjects();
    var project = {
        id: "proj_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
        name: name || "Untitled Project",
        createdAt: Date.now(),
    };
    projects.push(project);
    SB.saveProjects(projects);
    SB.setActiveProjectId(project.id);
    return project;
};

SB.deleteProject = function (id) {
    var projects = SB.loadProjects().filter(function (p) { return p.id !== id; });
    SB.saveProjects(projects);
    SB.db.remove("bw_shots_" + id);
    if (SB.getActiveProjectId() === id) {
        SB.setActiveProjectId(projects.length ? projects[0].id : null);
    }
};

SB.renameProject = function (id, name) {
    var projects = SB.loadProjects();
    var p = projects.find(function (p) { return p.id === id; });
    if (p) { p.name = name; SB.saveProjects(projects); }
};

// ---- Storyboard shots (per-project) ----

SB.loadStoryboardShots = function () {
    var pid = SB.getActiveProjectId();
    if (!pid) return [];
    try { return JSON.parse(SB.db.get("bw_shots_" + pid)) || []; }
    catch (e) { return []; }
};

SB.saveStoryboardShots = function (shots) {
    var pid = SB.getActiveProjectId();
    if (!pid) return;
    SB._safeSave("bw_shots_" + pid, JSON.stringify(shots));
};

// ---- Composition draft (per-project, in-progress shot) ----
// The visual composition builder keeps an in-progress shot as a durable draft
// so an accidental close OR a page refresh doesn't lose it. Stored the same way
// as shots (SB.db / IndexedDB, project-scoped) — no size cap, survives reloads.

SB.loadCompositionDraft = function () {
    var pid = SB.getActiveProjectId();
    if (!pid) return null;
    try { return JSON.parse(SB.db.get("bw_compdraft_" + pid)) || null; }
    catch (e) { return null; }
};

SB.saveCompositionDraft = function (draft) {
    var pid = SB.getActiveProjectId();
    if (!pid) return;
    if (draft == null) { SB.db.remove("bw_compdraft_" + pid); return; }
    SB._safeSave("bw_compdraft_" + pid, JSON.stringify(draft));
};

SB.clearCompositionDraft = function () {
    var pid = SB.getActiveProjectId();
    if (pid) SB.db.remove("bw_compdraft_" + pid);
};

// ---- Scene entity rosters (per-project) ----
// Each scene has a roster of imported entity IDs per type:
// { "classroom_day": { styles: ["id1"], characters: ["id2"], locations: [], actions: [] }, ... }

SB.loadSceneRosters = function () {
    var pid = SB.getActiveProjectId();
    if (!pid) return {};
    try { return JSON.parse(SB.db.get("bw_scene_rosters_" + pid)) || {}; }
    catch (e) { return {}; }
};

SB.saveSceneRosters = function (rosters) {
    var pid = SB.getActiveProjectId();
    if (!pid) return;
    SB._safeSave("bw_scene_rosters_" + pid, JSON.stringify(rosters));
};

SB.getSceneRoster = function (sceneLabel) {
    if (!sceneLabel) return null;
    var rosters = SB.loadSceneRosters();
    return rosters[sceneLabel] || null;
};

SB.setSceneRoster = function (sceneLabel, roster) {
    if (!sceneLabel) return;
    var rosters = SB.loadSceneRosters();
    rosters[sceneLabel] = roster;
    SB.saveSceneRosters(rosters);
};

/** Import an entity into a scene's roster. Creates the roster if needed. */
SB.importEntityToScene = function (sceneLabel, type, entityId) {
    if (!sceneLabel) return;
    var rosters = SB.loadSceneRosters();
    if (!rosters[sceneLabel]) rosters[sceneLabel] = { styles: [], characters: [], locations: [], actions: [] };
    var list = rosters[sceneLabel][type] || [];
    if (list.indexOf(entityId) < 0) list.push(entityId);
    rosters[sceneLabel][type] = list;
    SB.saveSceneRosters(rosters);
};

/** Remove an entity from a scene's roster. */
SB.removeEntityFromScene = function (sceneLabel, type, entityId) {
    if (!sceneLabel) return;
    var rosters = SB.loadSceneRosters();
    if (!rosters[sceneLabel]) return;
    var list = rosters[sceneLabel][type] || [];
    var idx = list.indexOf(entityId);
    if (idx >= 0) list.splice(idx, 1);
    rosters[sceneLabel][type] = list;
    SB.saveSceneRosters(rosters);
};

/**
 * Per-scene style — every shot in a scene inherits ONE style, chosen in the
 * scene section of the side panel (the composition builder no longer asks).
 * Stored on the scene roster as `styleId`; older rosters without it fall
 * back to their first imported style.
 */
SB.getSceneStyle = function (sceneLabel) {
    var roster = SB.getSceneRoster(sceneLabel);
    if (!roster) return null;
    if (roster.styleId) return roster.styleId;
    return (roster.styles && roster.styles[0]) || null;
};

SB.setSceneStyle = function (sceneLabel, styleId) {
    if (!sceneLabel) return;
    var rosters = SB.loadSceneRosters();
    var roster = rosters[sceneLabel] ||
        { styles: [], characters: [], locations: [], actions: [] };
    roster.styleId = styleId || null;
    // Keep the imported list consistent so the scene picker shows the pick.
    if (styleId && (roster.styles || []).indexOf(styleId) < 0) {
        roster.styles = (roster.styles || []).concat([styleId]);
    }
    rosters[sceneLabel] = roster;
    SB.saveSceneRosters(rosters);
};

/** Get the list of known scene labels for the current project. */
SB.getSceneLabels = function () {
    // Collect from rosters and from existing shots
    var labels = {};
    var rosters = SB.loadSceneRosters();
    Object.keys(rosters).forEach(function (k) { if (k) labels[k] = true; });
    var shots = SB.state.storyboardShots || [];
    shots.forEach(function (s) { if (s.sceneLabel) labels[s.sceneLabel] = true; });
    return Object.keys(labels).sort();
};

// ---- Gallery persistence ----

SB.galleryStorageKey = function (type) { return `bw_gallery_${type}`; };

SB.loadGallery = function (type, entityId) {
    try {
        const raw = SB.db.get(SB.galleryStorageKey(type));
        if (!raw) return [];
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== "object") return [];
        const list = obj[entityId] || [];
        return Array.isArray(list) ? list : [];
    } catch (e) {
        console.warn("Failed to load gallery", type, entityId, e);
        return [];
    }
};

SB.saveGallery = function (type, entityId, list) {
    let obj = {};
    try {
        const raw = SB.db.get(SB.galleryStorageKey(type));
        if (raw) obj = JSON.parse(raw) || {};
    } catch (e) { console.warn("Failed to parse existing gallery state", e); }
    obj[entityId] = list;
    SB._safeSave(SB.galleryStorageKey(type), JSON.stringify(obj));
};

// Legacy gallery write functions removed — all writes go through SB.assets now.
// Gallery reads now go through SB.assets.queryAsBooks() in gallery.js.
// SB.loadGallery / SB.saveGallery / SB.galleryStorageKey kept above for
// backward-compat migration reads in assets.js _ensureMigrated().

/**
 * Find all shots/scenes that use any image from a gallery item "book"
 * (base URL, step URLs, or edit URLs).
 * Returns an array of { shotIdx, shotLabel, sceneLabel, matchUrl, matchType }.
 */
SB.findScenesForGalleryItem = function (item) {
    if (!item) return [];
    var shots = SB.state.storyboardShots || [];
    // Collect all URLs belonging to this book
    var bookUrls = {};
    bookUrls[item.url] = "base";
    if (item.steps) {
        Object.keys(item.steps).forEach(function (s) {
            var su = item.steps[s];
            var url = Array.isArray(su) ? su[0] : su;
            if (url) bookUrls[url] = "step " + s;
        });
    }
    if (item.edits) {
        item.edits.forEach(function (ed) {
            if (ed.url) bookUrls[ed.url] = ed.type || "edit";
        });
    }
    var results = [];
    shots.forEach(function (shot, idx) {
        var matchUrl = null;
        var matchType = null;

        // Search through shot.media map
        var media = shot.media || {};
        Object.keys(media).forEach(function (step) {
            if (matchUrl) return;
            var entry = media[step];
            if (!entry) return;
            if (entry.imageUrl && bookUrls[entry.imageUrl]) {
                matchUrl = entry.imageUrl;
                matchType = bookUrls[entry.imageUrl];
            }
            if (!matchUrl && entry.edits) {
                entry.edits.forEach(function (ed) {
                    if (!matchUrl && ed.url && bookUrls[ed.url]) {
                        matchUrl = ed.url;
                        matchType = bookUrls[ed.url];
                    }
                });
            }
        });

        if (matchUrl) {
            results.push({
                shotIdx: idx,
                shotLabel: shot.label || ("Shot " + (idx + 1)),
                sceneLabel: shot.sceneLabel || null,
                matchUrl: matchUrl,
                matchType: matchType,
            });
        }
    });
    return results;
};

// ---- Application state ----

// Called after SB.db.init() to bootstrap state from IndexedDB cache
SB._initState = function () {
    // Ensure at least one project exists and migrate legacy shots
    var projects = SB.loadProjects();
    if (!projects.length) {
        var p = SB.createProject("My Storyboard");
        // Migrate any legacy shots from the old flat key
        try {
            var legacy = JSON.parse(SB.db.get("bw_storyboard_shots"));
            if (Array.isArray(legacy) && legacy.length) {
                SB.db.set("bw_shots_" + p.id, JSON.stringify(legacy));
                SB.db.remove("bw_storyboard_shots");
            }
        } catch (e) { /* no legacy data */ }
    }
    if (!SB.getActiveProjectId()) {
        SB.setActiveProjectId(SB.loadProjects()[0].id);
    }

    // Seed test data into empty entity types (first launch or after db reset)
    if (typeof SB._seedTestData === "function") {
        SB._seedTestData();
    }

    // Migrate shots and entities to new media map structure
    SB._migrateToMediaMap();

    // Migrate entities to per-arch render-profile structure (idempotent)
    SB._migrateEntitiesToArchProfiles();

    // Runtime-state bootstrap — split into its own function (2026-07-04) so
    // the settings API below is defined at LOAD time. It used to sit
    // accidentally inside this function's body (the missing `};` here), which
    // made SETTINGS_DEFAULTS/loadSettings exist only after boot.
    SB._initRuntimeState();
};  // end SB._initState

// ---- Settings persistence ----

SB.SETTINGS_DEFAULTS = {
    // Connection
    comfyUrl:       "http://127.0.0.1:8188",
    apiBaseUrl:     "http://127.0.0.1:9000",

    // Image generation defaults
    imgSeed:        -1,
    imgWidth:       768,
    imgHeight:      1360,
    imgCheckpoint:  "",

    // Image step 3 (upscale) parameters
    imgUpscaleFactor: 2,
    imgUpscaleSteps:  3,

    // Ollama prompt generation
    ollamaUrl:          "http://127.0.0.1:11434",
    ollamaModel:        "huihui_ai/qwen3-vl-abliterated:8b",
    ollamaSeed:         0,
    ollamaTemperature:  0.8,

    // Video generation defaults (LTX 2.3)
    vidSeed:        -1,
    vidWidth:       1080,
    vidHeight:      1920,
    vidLength:      300,
    vidCfg:         1.0,
    vidFrameRate:   30,
    vidLtxModel:    "DasiwaLTX23Lightspeed_treasurechestV1.safetensors",
    // LTX video-prompt LLM system prompt. Blank = the video_prompt workflow's
    // built-in node-6 prompt.
    ltxSystemPrompt: "",

    // Legacy image-workflow node-ID settings retired 2026-07-04 (BW
    // retirement): bundled node IDs live in backend/app/param_maps.py.
    // Only the edit OUTPUT node IDs below survive (shot-edit.js reads them
    // to pick outputs from ComfyUI history).

    // Edit defaults (inpainting & instruct)
    editSeed:           -1,
    editSteps:          30,
    editCfg:            7.0,
    editDenoise:        0.85,
    editInpaintCheckpoint: "",
    editFluxModel:      "flux1-dev-fp8.safetensors",
    editQwenModel:      "Qwen2.5-VL-7B-Instruct",
    editNegativePrompt: "worst quality, blurry, distorted, watermark",

    // Workflow node IDs for edit workflows
    nodeEditInpaintOutput:  "9",
    nodeEditInstructOutput: "11",

    // A-Pose generation
    aPosePrompt: "Convert this character into a neutral A-pose standing position, arms slightly away from body, facing forward, plain white background, full body, character reference sheet style",

    // Latent preview method sent to ComfyUI per-prompt (latent2rgb, taesd, auto, none)
    previewMethod:  "latent2rgb",

    // Wan SVI chain defaults
    wanSeed:               -1,
    wanMegapixels:         0.5,
    wanLength:             81,
    wanHighSteps:          4,
    wanLowSteps:           4,
    wanCfg:                1,
    wanMotionLatentCount:  1,
    wanSlotsToCut:         1,
    wanFrameRate:          16,
    wanCrf:                19,
    wanHighNoiseUnet:      "DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors",
    wanLowNoiseUnet:       "DasiwaWAN22I2V14BTruevision_boundbiteLowV10.safetensors",
    // WAN SVI enhance-LLM system prompt. Blank = the built-in beat-structured
    // default (SB.WAN_SYSTEM_PROMPT_DEFAULT).
    wanSystemPrompt:       "",

    // Compositions & angles (CSV, used for random path picks)
    compositions: "Full,portrait,negative,iso,diorama",
    angles:       "side,high,dutch,below,pov",

    // Character showcase — default negative prompt (overridable per run)
    showcaseNegativePrompt: "deformed, contortion, cripple, broken, grotesque, weird, horror, conjoined, twins, talking, chattering",

    // Showcase LLM system prompt. The vision model sees the multi-view contact
    // sheet and returns ONLY the dynamic slots as JSON; the app drops them into
    // the fixed showcase structure with the right gender. {poss}=his/her,
    // {obj}=him/her tokens keep gender consistent.
    showcaseSystemPrompt: [
        "You are a prompt engineer for a character \"showcase\" video generator.",
        "You are shown a contact sheet of ONE character from multiple angles.",
        "Output ONLY a compact JSON object (no markdown fences, no commentary) with these keys:",
        "{",
        "  \"attire\": \"the character's outfit as a vivid noun phrase, e.g. 'ornate dark plate armor with a tattered cloak'\",",
        "  \"leadAction\": \"one cinematic signature action as a present-tense verb phrase with NO leading pronoun, e.g. 'raises {poss} sword overhead, the steel gleaming'\",",
        "  \"actions\": [\"4 to 6 distinct dynamic poses or signature effects fitting this character, present-tense verb phrases, NO leading pronoun\"],",
        "  \"environment\": \"the setting/background as a phrase completing 'The environment is ___', e.g. 'in a dark temple ruin' or 'on a battlefield at dusk'\"",
        "}",
        "Rules:",
        "- Base attire, weapons, abilities and effects on what you SEE in the image (colours, gear, magic, props).",
        "- Use {poss} for his/her and {obj} for him/her; never write he, she, his, her, him directly.",
        "- Each action must be visually distinct and show motion or VFX (spells, strikes, spins, dodges, gestures).",
        "- Keep phrases concise. Output valid JSON only.",
    ].join("\n"),
};

SB.loadSettings = function () {
    try {
        var raw = SB.db.get("bw_settings");
        if (!raw) return Object.assign({}, SB.SETTINGS_DEFAULTS);
        var saved = JSON.parse(raw);
        // Merge with defaults so new keys get picked up
        return Object.assign({}, SB.SETTINGS_DEFAULTS, saved);
    } catch (e) {
        return Object.assign({}, SB.SETTINGS_DEFAULTS);
    }
};

SB.saveSettings = function (settings) {
    SB._safeSave("bw_settings", JSON.stringify(settings));
};

SB.getSetting = function (key) {
    var s = SB.loadSettings();
    return s[key] !== undefined ? s[key] : SB.SETTINGS_DEFAULTS[key];
};

// ---- Runtime state bootstrap (second half of SB._initState) ----

SB._initRuntimeState = function () {
    // Initialize runtime state from persisted data
    SB.state = {
        activeFeature: (function () {
            try { return SB.db.get("bw_active_feature") || "storyboard"; } catch (e) { return "storyboard"; }
        })(),
        activeEntity: (function () {
            try {
                var saved = JSON.parse(SB.db.get("bw_active_entities"));
                if (saved && typeof saved === "object") return Object.assign({ styles: null, characters: null, locations: null, actions: null }, saved);
            } catch (e) {}
            return { styles: null, characters: null, locations: null, actions: null };
        })(),
        storyboardShots: SB.loadStoryboardShots(),
    };

    // Diagnostic: log shot data shape on startup
    (function () {
        var shots = SB.state.storyboardShots;
        console.log("[startup] loaded", shots.length, "shots");
        shots.slice(0, 3).forEach(function (s, i) {
            console.log("[startup] shot", i, "| media:", JSON.stringify(s.media),
                "| imageUrl:", s.imageUrl, "| _bestImage:", SB._bestImage ? SB._bestImage(s) : "helper not loaded yet");
        });
    })();

    // Persist active entity selection
    SB._saveActiveEntities = function () {
        try { SB.db.set("bw_active_entities", JSON.stringify(SB.state.activeEntity)); } catch (e) {}
    };
    // Proxy to auto-save when activeEntity changes
    var _ae = SB.state.activeEntity;
    SB.state.activeEntity = new Proxy(_ae, {
        set: function (target, prop, value) {
            target[prop] = value;
            SB._saveActiveEntities();
            return true;
        }
    });
};  // end SB._initRuntimeState

// Per-entity step results (in-memory only)
SB.lastStepOutputs  = {};
SB.lastStepSelected = {};

SB.entityKey = function (type, id) { return `${type}:${id}`; };

// ---- Media map helpers ----

/**
 * Ensure a shot has a valid media map. Returns the media object.
 */
SB._ensureMedia = function (shot) {
    if (!shot.media) shot.media = {};
    return shot.media;
};

/**
 * Resolve a shot by STABLE ID with an index fallback. Job-tracking invariant
 * (GLOBAL_INSTRUCTIONS): async completion handlers must never re-dereference
 * `storyboardShots[idx]` — the storyboard can be reordered while a job runs,
 * so the recorded index may point at a different shot by completion time.
 * Pass the id captured at job START; the index only serves legacy records.
 */
SB.shotById = function (shotId, fallbackIdx) {
    var shots = (SB.state && SB.state.storyboardShots) || [];
    var byId = shotId ? shots.find(function (s) { return s && s.id === shotId; }) : null;
    if (byId) return byId;
    return (fallbackIdx != null && fallbackIdx >= 0) ? (shots[fallbackIdx] || null) : null;
};

/**
 * The shot's CURRENT index (same invariant as shotById): completion handlers
 * that must pass an index onward recompute it from the captured shot object,
 * falling back to the recorded index for exotic cases (list replaced).
 */
SB._effShotIdx = function (shot, fallbackIdx) {
    var i = ((SB.state && SB.state.storyboardShots) || []).indexOf(shot);
    return i >= 0 ? i : fallbackIdx;
};

/**
 * Get or create a media entry for a specific step.
 * @param {Object} shot
 * @param {number} step - 1, 2, or 3
 * @returns {{ imageUrl, videoUrl, edits }}
 */
SB._mediaStep = function (shot, step) {
    var media = SB._ensureMedia(shot);
    var key = String(step);
    if (!media[key]) media[key] = { imageUrl: null, videoUrl: null, edits: [] };
    return media[key];
};

/**
 * Get the image URL for the step the user is currently viewing.
 */
SB._currentStepImage = function (shot) {
    if (!shot) return null;
    var step = shot._viewStep || 1;
    var media = shot.media || {};
    var entry = media[String(step)];
    if (entry && entry.imageUrl) return entry.imageUrl;
    // Fallback to step 1
    var base = media["1"];
    return base ? base.imageUrl : null;
};

/**
 * Get the video URL for the step the user is currently viewing.
 */
SB._currentStepVideo = function (shot) {
    if (!shot) return null;
    var step = shot._viewStep || 1;
    var media = shot.media || {};
    var entry = media[String(step)];
    return entry ? entry.videoUrl : null;
};

/**
 * Ensure an entity has a valid media object. Returns the media object.
 */
SB._ensureEntityMedia = function (entity) {
    if (!entity.media) entity.media = { aposes: [], refViews: {}, refSheetUrl: null, activeAPoseIdx: 0 };
    if (!entity.media.aposes) entity.media.aposes = [];
    if (!entity.media.refViews) entity.media.refViews = {};
    SB._migrateSheets(entity.media);
    return entity.media;
};

/**
 * Ensure the per-kind sheet collections exist, wrapping any legacy single-sheet
 * fields (refSheetUrl / charViewsSheetUrl / charViewsSourceUrl + the flat
 * refViews map) into the first entry of the new collection. Non-destructive:
 * the legacy fields are left in place as a fallback.
 *
 * Shape:
 *   media.refSheets       = [{ id, source, sheetUrl, views:{key:{...}}, createdAt }]
 *   media.activeRefSheetIdx
 *   media.charViewsSheets = [{ id, source, sheetUrl, views:{...}, createdAt }]
 *   media.activeCharViewsIdx
 */
SB._migrateSheets = function (media) {
    if (!media) return;

    if (!media.refSheets) {
        media.refSheets = [];
        if (typeof media.activeRefSheetIdx !== "number") media.activeRefSheetIdx = 0;
        var rViews = {};
        Object.keys(media.refViews || {}).forEach(function (k) {
            var v = media.refViews[k];
            if (v && (v.kind === "refsheet" || !v.kind)) rViews[k] = v;
        });
        if (media.refSheetUrl || Object.keys(rViews).length) {
            media.refSheets.push({
                id: "rs_" + Date.now(),
                source: null,            // legacy source was the active A-Pose; null = fall back to A-Pose
                sheetUrl: media.refSheetUrl || null,
                views: rViews,
                createdAt: Date.now(),
            });
        }
    }

    if (!media.charViewsSheets) {
        media.charViewsSheets = [];
        if (typeof media.activeCharViewsIdx !== "number") media.activeCharViewsIdx = 0;
        var cViews = {};
        Object.keys(media.refViews || {}).forEach(function (k) {
            var v = media.refViews[k];
            if (v && v.kind === "charviews") cViews[k] = v;
        });
        if (media.charViewsSheetUrl || media.charViewsSourceUrl || Object.keys(cViews).length) {
            media.charViewsSheets.push({
                id: "cv_" + Date.now(),
                source: media.charViewsSourceUrl || null,
                sheetUrl: media.charViewsSheetUrl || null,
                views: cViews,
                createdAt: Date.now(),
            });
        }
    }
};

/** Keys used to address each sheet collection by kind.
 * Ref Sheet and Multiview are two VIEWS of the SAME sheet — they share one
 * sheet list, selected index, source, and view cells. Each view keeps its own
 * composite image (sheet.sheetUrl for the multiview contact sheet; refSheetUrl
 * for the reference grid). */
SB._sheetCollKey = function (kind) {
    return { list: "charViewsSheets", idx: "activeCharViewsIdx" };
};

/** The active sheet object for a kind, or null if the collection is empty. */
SB._activeSheet = function (entity, kind) {
    if (!entity) return null;
    var media = SB._ensureEntityMedia(entity);
    var ck = SB._sheetCollKey(kind);
    var list = media[ck.list] || [];
    if (!list.length) return null;
    var idx = media[ck.idx] || 0;
    if (idx >= list.length) idx = 0;
    return list[idx];
};

/**
 * Ensure there is an active sheet of `kind`, creating an empty one (with the
 * given source) and making it active when the collection is empty.
 * Returns the active sheet object.
 */
SB._ensureActiveSheet = function (entity, kind, source) {
    var media = SB._ensureEntityMedia(entity);
    var ck = SB._sheetCollKey(kind);
    var existing = SB._activeSheet(entity, kind);
    if (existing) return existing;
    var sheet = {
        id: (kind === "charviews" ? "cv_" : "rs_") + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
        source: source || null,
        sheetUrl: null,
        views: {},
        createdAt: Date.now(),
    };
    media[ck.list].push(sheet);
    media[ck.idx] = media[ck.list].length - 1;
    return sheet;
};

/** Append a new empty sheet of `kind` with `source` and make it active. */
SB._addSheet = function (entity, kind, source) {
    var media = SB._ensureEntityMedia(entity);
    var ck = SB._sheetCollKey(kind);
    var sheet = {
        id: (kind === "charviews" ? "cv_" : "rs_") + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
        source: source || null,
        sheetUrl: null,
        views: {},
        createdAt: Date.now(),
    };
    media[ck.list].push(sheet);
    media[ck.idx] = media[ck.list].length - 1;
    return sheet;
};

/**
 * Get the active A-Pose URL for an entity, or null.
 */
SB._activeAPoseUrl = function (entity) {
    if (!entity || !entity.media || !entity.media.aposes || !entity.media.aposes.length) return null;
    var idx = entity.media.activeAPoseIdx || 0;
    if (idx >= entity.media.aposes.length) idx = 0;
    return entity.media.aposes[idx].url || null;
};

// ---- One-time migration from flat shot/entity fields to media map ----

SB._migrateToMediaMap = function () {
    var pid = SB.getActiveProjectId();
    if (!pid) { console.log("[migration] no active project, skip"); return; }

    // Check if migration already done for this project
    var migKey = "bw_media_migrated_" + pid;
    if (SB.db.get(migKey)) { console.log("[migration] already done for", pid); return; }

    console.log("[migration] RUNNING for project", pid);
    var changed = false;

    // ---- Migrate shots ----
    var shots = SB.loadStoryboardShots();
    console.log("[migration] shots to check:", shots.length);
    shots.forEach(function (shot, idx) {
        // Skip if already migrated (has media map)
        if (shot.media && shot.media["1"]) { console.log("[migration] shot", idx, "already has media"); return; }

        var media = {};

        // Step 1 — base image
        if (shot.imageUrl) {
            media["1"] = {
                imageUrl: shot.imageUrl,
                videoUrl: null,
                edits: [],
            };
        }

        // Step 2 — refine
        var oldSteps = shot.steps || {};
        if (oldSteps["2"]) {
            var s2 = oldSteps["2"];
            var s2url = Array.isArray(s2) ? s2[0] : s2;
            if (s2url) {
                media["2"] = { imageUrl: s2url, videoUrl: null, edits: [] };
            }
        }

        // Step 3 — upscale
        if (oldSteps["3"]) {
            var s3 = oldSteps["3"];
            var s3url = Array.isArray(s3) ? s3[0] : s3;
            if (s3url) {
                media["3"] = { imageUrl: s3url, videoUrl: null, edits: [] };
            }
        }

        // Place videoUrl on the best available step
        if (shot.videoUrl) {
            var bestStep = media["3"] ? "3" : media["2"] ? "2" : "1";
            if (media[bestStep]) {
                media[bestStep].videoUrl = shot.videoUrl;
            }
        }

        // Migrate pending edits into step 1 edits
        if (shot._pendingEdits && shot._pendingEdits.length && media["1"]) {
            media["1"].edits = shot._pendingEdits.map(function (ed) {
                return { url: ed.url, type: ed.type || "instruct", prompt: ed.prompt || "", ts: ed.createdAt || Date.now() };
            });
        }

        shot.media = media;

        // Clean up old fields
        delete shot.imageUrl;
        delete shot.steps;
        delete shot.videoUrl;
        delete shot._baseImageUrl;
        delete shot._pendingEdits;

        changed = true;
    });

    if (changed) {
        SB.saveStoryboardShots(shots);
        console.log("[migration] saved migrated shots. Sample:", JSON.stringify(shots[0] && shots[0].media));
    }

    // ---- Migrate entities ----
    var entityTypes = ["characters"];  // only characters have A-Pose/ref sheets
    entityTypes.forEach(function (type) {
        var entities = SB.loadEntities(type);
        var entityChanged = false;
        entities.forEach(function (entity) {
            if (entity.media && entity.media.aposes) return; // already migrated

            var media = { aposes: [], refViews: {}, refSheetUrl: null, activeAPoseIdx: 0 };

            if (entity._aPoseUrl) {
                media.aposes.push({
                    url: entity._aPoseUrl,
                    sourceUrl: entity._aPoseSourceUrl || null,
                    prompt: entity.aPosePrompt || "",
                    createdAt: Date.now(),
                });
            }

            if (entity._refSheetDataUrl) {
                media.refSheetUrl = entity._refSheetDataUrl;
            }

            entity.media = media;

            // Clean up old fields
            delete entity._aPoseUrl;
            delete entity._aPoseSourceUrl;
            delete entity._refSheetDataUrl;

            entityChanged = true;
        });
        if (entityChanged) {
            SB.saveEntities(type, entities);
        }
    });

    // Mark migration as done
    SB.db.set(migKey, "1");
    if (changed) console.log("[migration] Migrated shots + entities to media map structure");
};

// ---- Per-arch render profiles ----
//
// Image LoRAs and prompt phrasing (desc1/desc2) are specific to the base-model
// architecture: an SDXL/illustrious character LoRA can't load on Flux, and tag
// style prompts ("silver hair, blue eyes") are wrong for natural-language Flux /
// Z-Image models. So each entity carries one render PROFILE per arch, plus an
// optional arch-neutral `canonical` field (the shared facts — used as a prompt
// fallback and as a reference when authoring/LLM-drafting each dialect).
//
// Profile shape:
//   { id, arch, label, desc1, desc2, imageLoras:[{path,strength,trigger}],
//     negativeAdd, default }

/** Canonical base architecture used when wrapping legacy flat entity data. */
SB.DEFAULT_ARCH = "illustrious";

/** Display labels for the supported base-model architectures. */
SB.ARCH_LABELS = {
    illustrious: "Illustrious / SDXL",
    flux:        "Flux",
    anima:       "Anima",
    "z-image":   "Z-Image",
    krea2:       "Krea 2",
};

// ---- Per-arch generation settings ----
// Each base-model arch carries its own generation defaults (its own settings
// panel). Stored as flat keys `arch_<arch>_<field>` so the generic settings
// save/load handles them. A blank value falls back to the arch's default below,
// and (for checkpoint/sampler/negative) ultimately to the workflow's baked-in
// value at generation time.

SB.ARCH_SETTING_FIELDS = ["checkpoint", "width", "height", "steps", "cfg", "sampler", "negative"];

// Defaults mirror each arch's workflow-baked values so "leave default" keeps the
// prior behavior. For Flux, `cfg` maps to FluxGuidance (≈3.5). Z-Image uses a
// BasicGuider (no CFG), so its cfg value is unused.
// Dimensions are a ~1MP PORTRAIT base (so the orientation toggle has a long axis
// to swap — a square base makes portrait/landscape identical). All sides are
// divisible by 16 (Flux/Lumina2/Z-Image requirement) and stay within Z-Image's
// 768–1280 band. cfg defaults mirror each workflow's baked value; Z-Image uses a
// BasicGuider (no CFG).
SB.ARCH_SETTING_DEFAULTS = {
    illustrious: { checkpoint: "", width: 832, height: 1216, steps: 30, cfg: 7,   sampler: "dpmpp_2m", negative: "worst_quality, bad_quality, poorly_detailed, extra_fingers, malformed_hands, deformed_feet" },
    flux:        { checkpoint: "", width: 896, height: 1152, steps: 20, cfg: 3.5, sampler: "euler",    negative: "" },
    anima:       { checkpoint: "", width: 896, height: 1152, steps: 30, cfg: 4.5, sampler: "euler",    negative: "" },
    "z-image":   { checkpoint: "", width: 896, height: 1152, steps: 8,  cfg: 1,   sampler: "euler",    negative: "" },
    // Krea 2 Turbo: 12-step distilled, CFG 1.0, euler/beta. Supports 1K–2K;
    // base stays ~1MP portrait like the others (orientation swaps the axes).
    krea2:       { checkpoint: "", width: 896, height: 1152, steps: 12, cfg: 1,   sampler: "euler",    negative: "" },
};

// System prompts that tell the LLM which dialect to draft in, per arch. Used by
// the "Draft from canonical" button in the profile editor. The entity's
// arch-neutral `canonical` traits are the user input; output replaces desc1.
SB.ARCH_DRAFT_PROMPTS = {
    illustrious: "You write image-generation prompts for an SDXL / Illustrious anime model that uses Danbooru-style tags. Convert the given character or scene description into a comma-separated list of concise lowercase booru tags. Output ONLY the tags, comma-separated — no sentences, no preamble, no quotes.",
    flux: "You write image-generation prompts for a Flux text-to-image model, which prefers natural language. Rewrite the given description as a single vivid, coherent natural-language prompt (one short paragraph). Output ONLY the prompt text — no tags, no preamble, no quotes.",
    anima: "You write image-generation prompts for the Anima (Lumina2) model, which works best with a HYBRID of natural language AND booru tags. Begin with one concise natural-language sentence describing the subject, then append a comma-separated list of descriptive booru-style tags. Output ONLY the prompt (sentence followed by tags) — no preamble, no quotes.",
    "z-image": "You write image-generation prompts for the Z-Image model, which prefers rich natural language. Rewrite the given description as a detailed, coherent natural-language prompt. Output ONLY the prompt text — no tags, no preamble, no quotes.",
    krea2: "You write image-generation prompts for the Krea 2 model, which excels at rich natural language with strong aesthetic and stylistic direction. Rewrite the given description as a vivid, coherent natural-language prompt, including lighting, mood, and composition cues. Output ONLY the prompt text — no tags, no preamble, no quotes.",
};

SB._archSettingKey = function (arch, field) { return "arch_" + arch + "_" + field; };

/**
 * Read a per-arch generation setting from a settings object, falling back to the
 * arch's default when unset/blank. Returns undefined for unknown arch/field.
 */
SB.archSetting = function (settings, arch, field) {
    settings = settings || {};
    var k = SB._archSettingKey(arch, field);
    var v = settings[k];
    if (v !== undefined && v !== null && v !== "") return v;
    var d = SB.ARCH_SETTING_DEFAULTS[arch];
    return d ? d[field] : undefined;
};

SB._profileUid = function () {
    return "prof_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
};

/**
 * Normalize a single image-LoRA item to { path, strength, trigger }.
 * Trigger words travel with the LoRA (they're arch/LoRA-specific), so the field
 * lives on the LoRA, defaulting to "" for legacy items.
 */
SB._normalizeImageLora = function (l) {
    l = l || {};
    return {
        path:     l.path || "",
        strength: (l.strength != null && l.strength !== undefined) ? l.strength : "",
        trigger:  l.trigger || "",
    };
};

/**
 * Build a render profile for `arch` from a bundle of {desc1, desc2, imageLoras,
 * negativeAdd}. `isDefault` marks the profile used as the soft prompt fallback.
 */
SB.makeArchProfile = function (arch, bundle, isDefault) {
    bundle = bundle || {};
    var loras = Array.isArray(bundle.imageLoras) ? bundle.imageLoras : [];
    return {
        id: SB._profileUid(),
        arch: arch,
        label: SB.ARCH_LABELS[arch] || arch,
        desc1: bundle.desc1 || "",
        desc2: bundle.desc2 || "",
        imageLoras: loras.map(SB._normalizeImageLora),
        negativeAdd: bundle.negativeAdd || "",
        default: !!isDefault,
    };
};

/**
 * Idempotently migrate one entity to the per-arch render-profile schema.
 *   - Wraps legacy flat desc1/desc2/imageLoras into one default `illustrious`
 *     profile when the entity has no profiles yet.
 *   - Ensures an arch-neutral `canonical` string exists.
 *   - Leaves legacy desc1/desc2/imageLoras in place (read-through until prompt /
 *     LoRA resolution is switched to profiles in a later increment).
 * Returns true if the entity object was mutated.
 */
SB.migrateEntityToArchProfiles = function (entity) {
    if (!entity || typeof entity !== "object") return false;
    var changed = false;

    if (typeof entity.canonical !== "string") {
        entity.canonical = "";
        changed = true;
    }

    // Retire the legacy `variants` array — children (parentId/childTags) is the
    // mechanism now. Dropped here so stored entities shed it on load.
    if (entity.variants !== undefined) {
        delete entity.variants;
        changed = true;
    }

    if (!Array.isArray(entity.profiles) || entity.profiles.length === 0) {
        entity.profiles = [SB.makeArchProfile(SB.DEFAULT_ARCH, {
            desc1: entity.desc1,
            desc2: entity.desc2,
            imageLoras: entity.imageLoras,
        }, true)];
        changed = true;
    }

    return changed;
};

/** Driver: migrate every stored entity (all types) to per-arch profiles. */
SB._migrateEntitiesToArchProfiles = function () {
    var types = ["styles", "characters", "locations", "actions"];
    types.forEach(function (type) {
        var entities = SB.loadEntities(type);
        var changed = false;
        entities.forEach(function (e) {
            if (SB.migrateEntityToArchProfiles(e)) changed = true;
        });
        if (changed) {
            SB.saveEntities(type, entities);
            console.log("[migration] arch-profiles: migrated", type);
        }
    });
};

/**
 * Bridge for the legacy single-model entity editor: keep the entity's DEFAULT
 * render profile in sync with the flat desc1/desc2/imageLoras that form edits,
 * so generation (which reads profiles) reflects edits made in the legacy form.
 * Ensures profiles exist first, and only touches the default profile — any
 * other-arch profiles (authored in the per-arch editor) are left intact. For
 * styles, the single default profile's arch tracks the style's selected base
 * model (modelArch). Retired once the per-arch profile editor replaces the flat
 * fields.
 */
SB._syncDefaultProfileFromFlat = function (entity, type) {
    if (!entity || typeof entity !== "object") return;
    SB.migrateEntityToArchProfiles(entity);
    var profiles = entity.profiles || [];
    var prof = null;
    for (var i = 0; i < profiles.length; i++) {
        if (profiles[i] && profiles[i].default) { prof = profiles[i]; break; }
    }
    if (!prof) prof = profiles[0];
    if (!prof) return;

    if (type === "styles" && entity.modelArch) {
        prof.arch = entity.modelArch;
        prof.label = SB.ARCH_LABELS[entity.modelArch] || entity.modelArch;
    }
    prof.desc1 = entity.desc1 || "";
    prof.desc2 = entity.desc2 || "";
    prof.imageLoras = (Array.isArray(entity.imageLoras) ? entity.imageLoras : []).map(SB._normalizeImageLora);
};

/**
 * Normalize a list of render-profile inputs (from the per-arch editor) into
 * stored profiles: each gets an id, ARCH_LABELS label, normalized imageLoras,
 * and string desc fields; exactly one profile is flagged default (the first
 * flagged, else the first). Arch-less entries are dropped. Always returns at
 * least one profile (an empty default illustrious profile when input is empty).
 */
SB.normalizeProfiles = function (input) {
    var list = Array.isArray(input) ? input : [];
    var out = [];
    list.forEach(function (p) {
        if (!p || !p.arch) return;
        out.push({
            id: p.id || SB._profileUid(),
            arch: p.arch,
            label: SB.ARCH_LABELS[p.arch] || p.arch,
            desc1: p.desc1 || "",
            desc2: p.desc2 || "",
            imageLoras: (Array.isArray(p.imageLoras) ? p.imageLoras : []).map(SB._normalizeImageLora),
            negativeAdd: p.negativeAdd || "",
            default: !!p.default,
        });
    });
    if (!out.length) return [SB.makeArchProfile(SB.DEFAULT_ARCH, {}, true)];

    var defIdx = -1;
    for (var i = 0; i < out.length; i++) { if (out[i].default) { defIdx = i; break; } }
    if (defIdx < 0) defIdx = 0;
    out.forEach(function (p, i) { p.default = (i === defIdx); });
    return out;
};

/**
 * Mirror the entity's default render profile into the flat desc1/desc2/
 * imageLoras fields, for legacy read-through and anything still reading flat
 * fields. Inverse of _syncDefaultProfileFromFlat; used after the per-arch
 * editor (profiles are the source of truth there).
 */
SB._syncFlatFromDefaultProfile = function (entity) {
    if (!entity || !Array.isArray(entity.profiles) || !entity.profiles.length) return;
    var def = null;
    for (var i = 0; i < entity.profiles.length; i++) {
        if (entity.profiles[i] && entity.profiles[i].default) { def = entity.profiles[i]; break; }
    }
    if (!def) def = entity.profiles[0];
    entity.desc1 = def.desc1 || "";
    entity.desc2 = def.desc2 || "";
    entity.imageLoras = (Array.isArray(def.imageLoras) ? def.imageLoras : []).map(SB._normalizeImageLora);
};

/** List the distinct base-model archs an entity has render profiles for. */
SB.entityProfileArchs = function (entity) {
    var out = [], seen = {};
    var profiles = (entity && Array.isArray(entity.profiles)) ? entity.profiles : [];
    profiles.forEach(function (p) {
        if (p && p.arch && !seen[p.arch]) { seen[p.arch] = true; out.push(p.arch); }
    });
    return out;
};

/** True if the entity has a render profile for `arch`. */
SB.entityReadyForArch = function (entity, arch) {
    return SB.entityProfileArchs(entity).indexOf(arch) >= 0;
};

/**
 * The entity's primary base-model arch: its default profile's arch, else the
 * first profile's arch, else the global default. Used to drive quick-gen arch
 * from the target entity.
 */
SB.entityPrimaryArch = function (entity) {
    var profiles = (entity && Array.isArray(entity.profiles)) ? entity.profiles : [];
    for (var i = 0; i < profiles.length; i++) {
        if (profiles[i] && profiles[i].default && profiles[i].arch) return profiles[i].arch;
    }
    for (var j = 0; j < profiles.length; j++) {
        if (profiles[j] && profiles[j].arch) return profiles[j].arch;
    }
    return SB.DEFAULT_ARCH;
};
