/**
 * assets.js — Unified asset registry for all generated media.
 *
 * Replaces fragmented per-entity gallery storage with a single project-scoped
 * asset store. Each asset has a type, source entity refs, and Ren'Py metadata.
 *
 * Usage:
 *   SB.assets.add({ url, type, shotIdx, renderMode, ... });
 *   SB.assets.query({ type: "image", renderMode: "sprite" });
 *   SB.assets.getByUrl(url);
 *   SB.assets.renpyManifest();  // → ready-to-export asset list
 */
window.SB = window.SB || {};

SB.assets = (function () {

    var _migrated = {};  // projectId → true if migration done

    // ---- Storage keys ----

    function _key(projectId) {
        return "bw_assets_" + (projectId || SB.getActiveProjectId());
    }

    // ---- Core CRUD ----

    function _load(projectId) {
        _ensureMigrated(projectId);
        try {
            var raw = SB.db.get(_key(projectId));
            return raw ? JSON.parse(raw) : [];
        } catch (e) { return []; }
    }

    function _save(list, projectId) {
        try {
            SB.db.set(_key(projectId || SB.getActiveProjectId()), JSON.stringify(list));
        } catch (e) { console.warn("[assets] save error:", e); }
    }

    /**
     * Add an asset to the registry.
     *
     * @param {object} asset
     *   url:          string (ComfyUI /view URL)
     *   type:         "image" | "video" | "edit" | "apose" | "sprite" | "bg"
     *   shotIdx:      number | null
     *   shotId:       string | null (shot.id)
     *   renderMode:   "scene" | "sprite" | "bg" | null
     *   sourceEntity: { style?, character?, location?, action? } — each { id, name, tag } or null
     *   params:       object | null (generation params for reproducibility)
     *   prompt:       string | null (the prompt/instruction used)
     *   expression:   string | null (character expression for Ren'Py)
     *   sceneLabel:   string | null (Ren'Py scene label)
     *   parentUrl:    string | null (original image URL for edits)
     *
     * @returns {object} the saved asset (with id + createdAt)
     */
    function add(asset) {
        var list = _load();
        console.log("[assets.add] url:", asset.url, "| existing count:", list.length, "| key:", _key());
        // Dedup: don't add if same URL already exists
        var existing = list.find(function (a) { return a.url === asset.url; });
        if (existing) {
            // Merge new metadata onto existing
            Object.assign(existing, asset, { id: existing.id, createdAt: existing.createdAt });
            _save(list);
            console.log("[assets.add] merged into existing, total:", list.length);
            return existing;
        }

        var entry = Object.assign({
            id: "asset_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
            createdAt: Date.now(),
        }, asset);

        list.unshift(entry);
        _save(list);
        console.log("[assets.add] NEW entry saved, total:", list.length);

        // Videos: probe fps/frames/duration in the background (clip metadata
        // for the timeline editor). Fire-and-forget — failure is non-fatal.
        if (entry.type === "video" && !(entry.media && entry.media.fps)) {
            probeVideo(entry.url);
        }

        return entry;
    }

    /**
     * Fetch fps/frames/duration/dimensions for a video asset from the backend
     * media service and store them on the asset (asset.media). Idempotent.
     */
    async function probeVideo(videoUrl) {
        try {
            var apiBase = SB.getApiBaseUrl();
            if (!apiBase || !videoUrl) return null;
            var res = await fetch(apiBase + "/api/media/probe", {
                method: "POST",
                headers: SB.comfyHeaders ? SB.comfyHeaders() : { "Content-Type": "application/json" },
                body: JSON.stringify({ video_url: videoUrl }),
            });
            if (!res.ok) return null;
            var info = await res.json();
            if (!info || !info.fps) return null;

            var list = _load();
            var idx = list.findIndex(function (a) { return a.url === videoUrl; });
            if (idx >= 0) {
                list[idx].media = Object.assign({}, list[idx].media, {
                    fps: info.fps,
                    frames: info.frames,
                    duration: info.duration,
                    width: info.width,
                    height: info.height,
                });
                _save(list);
            }
            return info;
        } catch (e) {
            console.warn("[assets] probe failed:", e);
            return null;
        }
    }

    /**
     * Add an edit (instruct/inpaint/camera result) linked to a parent asset.
     */
    function addEdit(parentUrl, editUrl, editType, prompt) {
        // Find parent asset to inherit its entity refs
        var parent = getByUrl(parentUrl);
        var sourceEntity = parent ? parent.sourceEntity : null;

        return add({
            url: editUrl,
            type: "edit",
            parentUrl: parentUrl,
            sourceEntity: sourceEntity,
            prompt: prompt || "",
            meta: { editType: editType || "instruct" },
        });
    }

    /**
     * Add a video linked to a shot/image.
     */
    function addVideo(shotImageUrl, videoUrl, prompt) {
        var parent = getByUrl(shotImageUrl);
        return add({
            url: videoUrl,
            type: "video",
            parentUrl: shotImageUrl,
            sourceEntity: parent ? parent.sourceEntity : null,
            prompt: prompt || "",
        });
    }

    /**
     * Query assets with optional filters.
     *
     * @param {object} filters — { type?, renderMode?, entityId?, shotIdx?, sceneLabel? }
     * @returns {array} matching assets (newest first)
     */
    function query(filters) {
        var list = _load();
        if (!filters) return list;
        return list.filter(function (a) {
            if (filters.type && a.type !== filters.type) return false;
            if (filters.renderMode && a.renderMode !== filters.renderMode) return false;
            if (filters.sceneLabel && a.sceneLabel !== filters.sceneLabel) return false;
            if (filters.shotIdx != null && a.shotIdx !== filters.shotIdx) return false;
            if (filters.entityId) {
                var se = a.sourceEntity || {};
                var match = false;
                ["style", "character", "location", "action"].forEach(function (k) {
                    if (se[k] && se[k].id === filters.entityId) match = true;
                });
                if (!match) return false;
            }
            return true;
        });
    }

    /**
     * Find asset by URL.
     */
    function getByUrl(url) {
        if (!url) return null;
        var list = _load();
        return list.find(function (a) { return a.url === url; }) || null;
    }

    /**
     * Get asset by ID.
     */
    function getById(id) {
        if (!id) return null;
        var list = _load();
        return list.find(function (a) { return a.id === id; }) || null;
    }

    /**
     * Get all edits for a given parent image URL.
     */
    function getEditsFor(parentUrl) {
        return query({ type: "edit" }).filter(function (a) { return a.parentUrl === parentUrl; });
    }

    /**
     * Get all videos for a given parent image URL.
     */
    function getVideosFor(parentUrl) {
        return query({ type: "video" }).filter(function (a) { return a.parentUrl === parentUrl; });
    }

    /**
     * Build a Ren'Py-ready asset manifest for the current project.
     * Groups assets by type and provides clean filenames.
     */
    function renpyManifest() {
        var all = _load();
        var characters = SB.loadEntities("characters");
        var locations = SB.loadEntities("locations");

        function findTag(list, id) {
            var e = list.find(function (x) { return x.id === id; });
            return e ? (e.tag || "").replace(/\s+/g, "_").toLowerCase() : "unknown";
        }

        var manifest = { sprites: [], backgrounds: [], scenes: [], edits: [], videos: [] };

        all.forEach(function (a, idx) {
            var padIdx = String(idx + 1).padStart(3, "0");
            var se = a.sourceEntity || {};
            var charTag = se.character ? findTag(characters, se.character.id) : "";
            var locTag = se.location ? findTag(locations, se.location.id) : "";
            var expr = a.expression || "default";

            if (a.type === "apose" || a.renderMode === "sprite") {
                manifest.sprites.push({
                    asset: a,
                    renpyImage: charTag + " " + expr,
                    filename: "characters/" + charTag + "_" + expr + "_" + padIdx + ".png",
                });
            } else if (a.renderMode === "bg") {
                manifest.backgrounds.push({
                    asset: a,
                    renpyImage: "bg " + (locTag || a.sceneLabel || "scene"),
                    filename: "bg/" + (locTag || "scene") + "_" + padIdx + ".png",
                });
            } else if (a.type === "video") {
                manifest.videos.push({ asset: a, filename: "video/clip_" + padIdx + ".mp4" });
            } else if (a.type === "edit") {
                manifest.edits.push({ asset: a, filename: "edits/edit_" + padIdx + ".png" });
            } else {
                // Full scene / CG
                manifest.scenes.push({
                    asset: a,
                    renpyImage: "cg scene_" + padIdx,
                    filename: "cg/scene_" + padIdx + ".png",
                });
            }
        });

        return manifest;
    }

    // ---- Migration from old per-entity galleries ----

    function _ensureMigrated(projectId) {
        var pid = projectId || SB.getActiveProjectId();
        if (_migrated[pid]) return;
        _migrated[pid] = true;

        // Check if assets already exist
        try {
            var existing = SB.db.get(_key(pid));
            if (existing) return; // Already has assets, skip migration
        } catch (e) {}

        // Import from old gallery format
        var imported = [];
        var types = ["styles", "characters", "locations", "actions"];
        types.forEach(function (type) {
            try {
                var galleryKey = "bw_gallery_" + type;
                var raw = SB.db.get(galleryKey);
                if (!raw) return;
                var obj = JSON.parse(raw);
                for (var entityId in obj) {
                    var items = obj[entityId];
                    if (!Array.isArray(items)) continue;
                    items.forEach(function (item) {
                        if (!item.url) return;
                        // Build sourceEntity from item.meta
                        var se = {};
                        if (item.meta) {
                            ["style", "character", "location", "action"].forEach(function (k) {
                                if (item.meta[k]) se[k] = item.meta[k];
                            });
                        }

                        imported.push({
                            id: item.id || ("migrated_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6)),
                            url: item.url,
                            type: "image",
                            sourceEntity: se,
                            params: item.params || null,
                            createdAt: item.createdAt || Date.now(),
                        });

                        // Migrate nested edits
                        if (item.edits && item.edits.length) {
                            item.edits.forEach(function (ed) {
                                imported.push({
                                    id: "migrated_edit_" + Math.random().toString(36).slice(2, 8),
                                    url: ed.url,
                                    type: "edit",
                                    parentUrl: item.url,
                                    sourceEntity: se,
                                    prompt: ed.prompt || "",
                                    meta: { editType: ed.type || "instruct" },
                                    createdAt: ed.createdAt || Date.now(),
                                });
                            });
                        }

                        // Migrate nested videos
                        if (item.videos && item.videos.length) {
                            item.videos.forEach(function (v) {
                                imported.push({
                                    id: "migrated_video_" + Math.random().toString(36).slice(2, 8),
                                    url: v.url,
                                    type: "video",
                                    parentUrl: item.url,
                                    sourceEntity: se,
                                    prompt: v.prompt || "",
                                    createdAt: v.createdAt || Date.now(),
                                });
                            });
                        }
                    });
                }
            } catch (e) { console.warn("[assets] migration error for", type, e); }
        });

        if (imported.length) {
            // Dedup by URL
            var seen = {};
            imported = imported.filter(function (a) {
                if (seen[a.url]) return false;
                seen[a.url] = true;
                return true;
            });
            _save(imported, pid);
            console.log("[assets] Migrated", imported.length, "assets from legacy galleries");
        }
    }

    // ---- Book-grouped query for gallery/image-detail views ----

    /**
     * Query assets for an entity and return them grouped as "books" —
     * the nested format that gallery.js and image-detail.js expect.
     *
     * A "book" is a base image (step 1) with its refinements (steps 2/3),
     * edits, and videos nested inside. This bridges the flat asset registry
     * with the gallery UI so that shots and entity generations are always
     * in sync — both write to assets, both read from here.
     *
     * @param {string} entityId - Entity to query for
     * @returns {Array} gallery-item-shaped objects:
     *   { id, url, createdAt, meta, params, steps: { "2": url, "3": url },
     *     edits: [{ url, type, prompt, createdAt }],
     *     videos: [{ url, prompt, createdAt }] }
     */
    function queryAsBooks(entityId) {
        var all = _load();
        console.log("[assets.queryAsBooks] entityId:", entityId, "| total assets:", all.length);

        // 1. Filter to assets that reference this entity
        var relevant = all.filter(function (a) {
            var se = a.sourceEntity || {};
            var match = false;
            ["style", "character", "location", "action"].forEach(function (k) {
                if (se[k] && se[k].id === entityId) match = true;
            });
            return match;
        });
        console.log("[assets.queryAsBooks] relevant:", relevant.length);

        // 2. Separate into base images, step refinements, edits, videos
        var bases = [];       // step 1 / no-step images
        var stepMap = {};     // promptId → { "2": url, "3": url }
        var editsByParent = {};   // parentUrl → [edit entries]
        var videosByParent = {};  // parentUrl → [video entries]

        relevant.forEach(function (a) {
            if (a.type === "edit") {
                var pUrl = a.parentUrl || "_orphan";
                if (!editsByParent[pUrl]) editsByParent[pUrl] = [];
                editsByParent[pUrl].push({
                    url: a.url,
                    type: (a.meta && a.meta.editType) || "instruct",
                    prompt: a.prompt || "",
                    createdAt: a.createdAt,
                });
            } else if (a.type === "video") {
                var vPUrl = a.parentUrl || "_orphan";
                if (!videosByParent[vPUrl]) videosByParent[vPUrl] = [];
                videosByParent[vPUrl].push({
                    url: a.url,
                    prompt: a.prompt || "",
                    createdAt: a.createdAt,
                });
            } else if (a.type === "apose" && a.parentUrl) {
                // A-Pose generated from a source image — nest under it like an
                // edit. Aposes without a parentUrl (older ones) fall through to
                // the base-image branch and remain standalone books.
                var apPUrl = a.parentUrl;
                if (!editsByParent[apPUrl]) editsByParent[apPUrl] = [];
                editsByParent[apPUrl].push({
                    url: a.url,
                    type: "apose",
                    prompt: a.prompt || "",
                    createdAt: a.createdAt,
                });
            } else if (a.type === "image" || a.type === "apose") {
                var step = (a.params && a.params._step) || 1;
                var promptId = (a.params && a.params._step1_prompt_id) || null;
                if (step === 1 || !promptId) {
                    // Base image (step 1 or no step info)
                    bases.push(a);
                } else {
                    // Step 2 or 3 refinement — group by prompt ID
                    if (!stepMap[promptId]) stepMap[promptId] = {};
                    stepMap[promptId][String(step)] = a.url;
                }
            }
        });

        // Helper: index every URL a book owns (base + each step) so edits/videos
        // made on a refined (step 2/3) image still resolve back to the book.
        var urlToBook = {};
        function _indexBook(book) {
            if (book.url) urlToBook[book.url] = book;
            Object.keys(book.steps || {}).forEach(function (s) {
                var u = Array.isArray(book.steps[s]) ? book.steps[s][0] : book.steps[s];
                if (u) urlToBook[u] = book;
            });
        }

        // 3. Build book entries from base images
        var books = bases.map(function (base) {
            var promptId = (base.params && base.params._step1_prompt_id) || null;
            var steps = {};
            if (promptId && stepMap[promptId]) {
                steps = stepMap[promptId];
                delete stepMap[promptId]; // consumed
            }

            var book = {
                id: base.id,
                url: base.url,
                createdAt: base.createdAt,
                meta: base.sourceEntity || null,
                params: base.params || null,
                steps: steps,
                edits: [],
                videos: [],
            };
            _indexBook(book);
            return book;
        });

        // 4. Any un-consumed step entries (orphaned refinements) become their own books
        Object.keys(stepMap).forEach(function (pid) {
            var stepUrls = stepMap[pid];
            // Use the lowest available step URL as base
            var baseUrl = stepUrls["2"] || stepUrls["3"];
            if (baseUrl) {
                var book = {
                    id: "orphan_" + pid,
                    url: baseUrl,
                    createdAt: Date.now(),
                    meta: null,
                    params: null,
                    steps: stepUrls,
                    edits: [],
                    videos: [],
                };
                _indexBook(book);
                books.push(book);
            }
        });

        // 5. Attach edits/videos to their parent book by parent URL — matching
        //    the base image OR any of its refined steps. Derivatives whose parent
        //    image isn't among this entity's books (e.g. parent never synced to
        //    the registry) surface as their own standalone book so they stay
        //    visible instead of silently disappearing from the gallery.
        function _attach(byParent, key) {
            Object.keys(byParent).forEach(function (pUrl) {
                var items = byParent[pUrl];
                var book = urlToBook[pUrl];
                if (book) {
                    book[key] = book[key].concat(items);
                    return;
                }
                if (!pUrl || pUrl === "_orphan") return;
                var standalone = {
                    id: "deriv_" + key + "_" + ((items[0] && items[0].createdAt) || Date.now()),
                    url: pUrl,
                    createdAt: (items[0] && items[0].createdAt) || Date.now(),
                    meta: null,
                    params: null,
                    steps: {},
                    edits: [],
                    videos: [],
                };
                standalone[key] = items;
                urlToBook[pUrl] = standalone; // so a sibling video/edit reuses it
                books.push(standalone);
            });
        }
        _attach(editsByParent, "edits");
        _attach(videosByParent, "videos");

        return books;
    }

    /**
     * Persist step refinement data for a gallery item back to the asset registry.
     * Called after image-detail.js refinement completes.
     *
     * @param {Object} item - gallery book item with .url, .steps, .params, .meta
     */
    function persistSteps(item) {
        if (!item || !item.url) return;
        var steps = item.steps || {};
        var params = item.params || {};

        // Ensure step 2/3 URLs are in the asset registry
        ["2", "3"].forEach(function (s) {
            var stepUrl = steps[s];
            if (Array.isArray(stepUrl)) stepUrl = stepUrl[0];
            if (!stepUrl) return;

            add({
                url: stepUrl,
                type: "image",
                sourceEntity: item.meta || null,
                params: Object.assign({}, params, { _step: parseInt(s, 10) }),
            });
        });

        // Persist step2 prompt ID on the base asset
        if (item._step2PromptId) {
            var base = getByUrl(item.url);
            if (base && base.params) {
                base.params._step2_prompt_id = item._step2PromptId;
                // Re-save
                var list = _load();
                var idx = list.findIndex(function (a) { return a.url === item.url; });
                if (idx >= 0) {
                    list[idx] = base;
                    _save(list);
                }
            }
        }
    }

    // ---- Public API ----

    return {
        add: add,
        addEdit: addEdit,
        addVideo: addVideo,
        probeVideo: probeVideo,
        query: query,
        queryAsBooks: queryAsBooks,
        persistSteps: persistSteps,
        getByUrl: getByUrl,
        getById: getById,
        getEditsFor: getEditsFor,
        getVideosFor: getVideosFor,
        renpyManifest: renpyManifest,
    };
})();
