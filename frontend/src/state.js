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

    // Workflow node IDs (advanced)
    nodeSeed:            "82",
    nodeWidth:           "99",
    nodeHeight:          "99",
    nodeMappingText:     "108",
    nodeBranchingWild:   "93",
    nodeCheckpoint:      "83",
    nodeSaveLatent:      "200",
    nodeLoadLatent:      "201",
    nodeLoadImageStep3:  "202",
    nodeSaveImageStep1:  "110",
    nodeSaveImageStep2:  "109",
    nodeSaveImageStep3:  "79",
    nodeVideoOutput:     "10",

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
    wanLength:             41,
    wanHighSteps:          1,
    wanLowSteps:           3,
    wanCfg:                1,
    wanMotionLatentCount:  1,
    wanSlotsToCut:         1,
    wanFrameRate:          16,
    wanCrf:                19,
    wanHighNoiseUnet:      "DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors",
    wanLowNoiseUnet:       "DasiwaWAN22I2V14BTruevision_boundbiteLowV10.safetensors",

    // Compositions & angles (CSV, used for random path picks)
    compositions: "Full,portrait,negative,iso,diorama",
    angles:       "side,high,dutch,below,pov",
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
};  // end SB._initState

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
    return entity.media;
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
