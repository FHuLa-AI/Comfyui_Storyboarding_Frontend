/**
 * feature-workflows.js — Per-feature workflow slots with a visual node binder.
 *
 * Every generation feature (image arches, video engines, editing, tools) shows
 * a slot chip in its settings section. Drop a ComfyUI API-format export onto
 * it (or tap to pick a file) and a visual graph of the workflow opens: the
 * feature's required roles are listed as chips, most are pre-bound by smart
 * suggestion, and the rest are bound by tapping a role then tapping a node.
 *
 * Design language: visual-first ("Nintendo-class"), no free-text node IDs.
 * The role spec comes from GET /api/feature-workflows/spec (generated on the
 * backend from PARAM_MAP + STAGE_ROOTS, so it can't drift).
 *
 * Status model: "default" (built-in workflow) → "ready" (imported + bound,
 * validated; runtime switching lands in the next phase).
 *
 * Loaded after: custom-workflows.js (reuses SB.customWorkflows._literalFields).
 */
window.SB = window.SB || {};

SB.featureWorkflows = (function () {

    var _spec = null;        // stage → slot spec
    var _summaries = {};     // stage → binding summary
    var _fileInput = null;   // shared hidden file input
    var _pendingStage = null;

    function _api() { return SB.getApiBaseUrl(); }

    // ---- Node categories (colors + icons for the visual graph) ----

    var CATEGORIES = [
        { key: "save",   test: /Save|VideoCombine|ShowText/i,                        color: "#f59e0b", icon: "save" },
        { key: "loader", test: /Loader|Checkpoint|UNET|CLIPLoader|VAELoader|LoRA|Lora/i, color: "#60a5fa", icon: "package" },
        { key: "text",   test: /TextEncode|Text Multiline|Concatenate|Wildcard/i,    color: "#a78bfa", icon: "type" },
        { key: "sample", test: /Sampler|Guider|Noise|Scheduler|Cfg|Guidance/i,       color: "#fb923c", icon: "sparkles" },
        { key: "media",  test: /LoadImage|LoadVideo|Image|Video|Resize|Upscale/i,    color: "#34d399", icon: "image" },
        { key: "latent", test: /Latent|VAE|Encode|Decode/i,                          color: "#2dd4bf", icon: "layers" },
    ];

    function _categoryOf(classType) {
        for (var i = 0; i < CATEGORIES.length; i++) {
            if (CATEGORIES[i].test.test(classType)) return CATEGORIES[i];
        }
        return { key: "other", color: "#9ca3af", icon: "circle" };
    }

    // ---- Graph auto-layout (pure — unit tested) ----

    /**
     * Compute a left-to-right layered layout for an API-format graph.
     * Depth = longest path from any source node; nodes stack within columns
     * ordered by the average y of their parents (fewer wire crossings).
     *
     * @returns { nodes: [{id, classType, title, depth, x, y, w, h, category}],
     *            edges: [{from, to}], width, height }
     */
    function _layoutGraph(graph) {
        var NODE_W = 168, NODE_H = 40, GAP_X = 56, GAP_Y = 16;
        var ids = Object.keys(graph);
        var parents = {}, children = {};
        ids.forEach(function (id) { parents[id] = []; children[id] = []; });

        var edges = [];
        ids.forEach(function (id) {
            var inputs = (graph[id] && graph[id].inputs) || {};
            for (var f in inputs) {
                var v = inputs[f];
                if (Array.isArray(v) && v.length >= 1 && graph[String(v[0])]) {
                    var src = String(v[0]);
                    parents[id].push(src);
                    children[src].push(id);
                    edges.push({ from: src, to: id });
                }
            }
        });

        // Longest-path depth via memoized DFS (cycle-guarded)
        var depth = {};
        function _depth(id, seen) {
            if (depth[id] != null) return depth[id];
            if (seen[id]) return 0; // cycle guard
            seen[id] = true;
            var d = 0;
            parents[id].forEach(function (p) {
                var pd = _depth(p, seen) + 1;
                if (pd > d) d = pd;
            });
            seen[id] = false;
            depth[id] = d;
            return d;
        }
        ids.forEach(function (id) { _depth(id, {}); });

        // Column buckets
        var cols = {};
        var maxDepth = 0;
        ids.forEach(function (id) {
            var d = depth[id];
            if (d > maxDepth) maxDepth = d;
            (cols[d] = cols[d] || []).push(id);
        });

        // Order within columns by average parent y (two passes)
        var y = {};
        for (var d0 = 0; d0 <= maxDepth; d0++) {
            (cols[d0] || []).forEach(function (id, i) { y[id] = i; });
        }
        for (var pass = 0; pass < 2; pass++) {
            for (var d1 = 1; d1 <= maxDepth; d1++) {
                var col = cols[d1] || [];
                col.sort(function (a, b) {
                    function bary(id) {
                        var ps = parents[id];
                        if (!ps.length) return y[id];
                        var s = 0;
                        ps.forEach(function (p) { s += y[p]; });
                        return s / ps.length;
                    }
                    return bary(a) - bary(b);
                });
                col.forEach(function (id, i) { y[id] = i; });
            }
        }

        var maxRows = 1;
        for (var d2 = 0; d2 <= maxDepth; d2++) {
            maxRows = Math.max(maxRows, (cols[d2] || []).length);
        }

        var nodes = ids.map(function (id) {
            var node = graph[id];
            var ct = node.class_type || "?";
            return {
                id: id,
                classType: ct,
                title: (node._meta && node._meta.title) || "",
                depth: depth[id],
                x: depth[id] * (NODE_W + GAP_X),
                y: y[id] * (NODE_H + GAP_Y),
                w: NODE_W,
                h: NODE_H,
                category: _categoryOf(ct),
            };
        });

        return {
            nodes: nodes,
            edges: edges,
            width: (maxDepth + 1) * (NODE_W + GAP_X) - GAP_X,
            height: maxRows * (NODE_H + GAP_Y) - GAP_Y,
        };
    }

    // ---- Binding suggestions (pure — unit tested) ----

    // Field-name aliases per role key (exact field-name match tried first)
    var ROLE_ALIASES = {
        seed:               ["seed", "noise_seed", "value"],
        positive_prompt:    ["text", "prompt"],
        negative_prompt:    ["text", "prompt"],
        checkpoint:         ["ckpt_name", "unet_name"],
        sampler:            ["sampler_name"],
        cfg:                ["cfg", "guidance", "float"],
        steps:              ["steps"],
        width:              ["width", "value1"],
        height:             ["height", "value2"],
        output_prefix:      ["filename_prefix"],
        save_latent_prefix: ["filename_prefix"],
        latent_filename:    ["latent"],
        source_image:       ["image"],
        start_image:        ["image"],
        input_image:        ["image"],
        mask_image:         ["image"],
        input_video:        ["video"],
        edit_instruction:   ["prompt", "text"],
        camera_prompt:      ["prompt", "text"],
        keywords:           ["text"],
        mapping_styles:     ["text"],
        path:               ["path"],
        length:             ["value", "length"],
        frame_rate:         ["value", "frame_rate", "fps"],
    };

    // Class-type hints to disambiguate alias matches
    var ROLE_CLASS_HINTS = {
        seed:            /Seed|Noise|Sampler|Int/i,
        positive_prompt: /TextEncode/i,
        negative_prompt: /TextEncode/i,
        source_image:    /LoadImage/i,
        start_image:     /LoadImage/i,
        input_image:     /LoadImage/i,
        mask_image:      /LoadImage/i,
        input_video:     /LoadVideo/i,
        output_prefix:   /Save/i,
        save_latent_prefix: /SaveLatent/i,
        latent_filename: /LoadLatent/i,
        checkpoint:      /Loader/i,
        sampler:         /SamplerSelect|KSampler/i,
        mapping_styles:  /Text/i,
        path:            /Wildcard/i,
    };

    var OUTPUT_CLASS = /SaveImage|VideoCombine|SaveVideo|ShowText/i;

    function _literalFields(node) {
        return SB.customWorkflows && SB.customWorkflows._literalFields
            ? SB.customWorkflows._literalFields(node)
            : Object.keys((node && node.inputs) || {}).filter(function (f) {
                return !Array.isArray(node.inputs[f]);
            });
    }

    /**
     * Suggest bindings + outputs for a slot spec against a graph.
     * Strategy per role: (1) the built-in node_id/field still exists (workflow
     * derived from the bundled one), (2) unique field-name match, (3) alias
     * match narrowed by class hints.
     * @returns { bindings: {key: [{node_id, field}]}, outputs: {root: nodeId} }
     */
    function _suggestBindings(slotSpec, graph) {
        var bindings = {};

        (slotSpec.params || []).forEach(function (p) {
            var key = p.key;

            // 1. Built-in binding carries over
            var carried = [];
            (p.builtin || []).forEach(function (t) {
                var node = graph[String(t.node_id)];
                if (node && node.inputs && !Array.isArray(node.inputs[t.field]) &&
                    t.field in node.inputs) {
                    carried.push({ node_id: String(t.node_id), field: t.field });
                }
            });
            if (carried.length === (p.builtin || []).length && carried.length) {
                bindings[key] = carried;
                return;
            }

            // 2/3. Alias search
            var aliases = [key].concat(ROLE_ALIASES[key] || []);
            var hint = ROLE_CLASS_HINTS[key] || null;
            var candidates = [];
            Object.keys(graph).forEach(function (nid) {
                var node = graph[nid];
                var fields = _literalFields(node);
                for (var a = 0; a < aliases.length; a++) {
                    if (fields.indexOf(aliases[a]) >= 0) {
                        candidates.push({
                            node_id: nid, field: aliases[a],
                            exact: aliases[a] === key,
                            hinted: hint ? hint.test(node.class_type || "") : false,
                        });
                        break;
                    }
                }
            });
            // Prefer exact field-name matches, then class-hinted ones
            var exact = candidates.filter(function (c) { return c.exact; });
            var hinted = candidates.filter(function (c) { return c.hinted; });
            var pick = null;
            if (exact.length === 1) pick = exact[0];
            else if (hinted.length === 1) pick = hinted[0];
            else if (exact.length && hinted.length) {
                var both = candidates.filter(function (c) { return c.exact && c.hinted; });
                if (both.length === 1) pick = both[0];
            }
            if (pick) bindings[key] = [{ node_id: pick.node_id, field: pick.field }];
        });

        // Outputs: built-in root carries over, else unique save-like node
        var outputs = {};
        var saveNodes = Object.keys(graph).filter(function (nid) {
            return OUTPUT_CLASS.test(graph[nid].class_type || "");
        });
        (slotSpec.outputs || []).forEach(function (o) {
            if (graph[o.root]) outputs[o.root] = o.root;
            else if (saveNodes.length === 1) outputs[o.root] = saveNodes[0];
        });

        return { bindings: bindings, outputs: outputs };
    }

    /** Validation mirror of the backend (for live UI state). */
    function _missingRequired(slotSpec, bindings, outputs) {
        var missing = [];
        if (!slotSpec.builder) {
            (slotSpec.params || []).forEach(function (p) {
                if (p.required && !(bindings[p.key] && bindings[p.key].length)) {
                    missing.push(p.key);
                }
            });
        }
        (slotSpec.outputs || []).forEach(function (o) {
            if (!outputs[o.root]) missing.push("output:" + o.root);
        });
        return missing;
    }

    // ---- API ----

    var _loadError = null;   // human-readable reason the spec isn't available

    async function _loadData() {
        try {
            var res = await Promise.all([
                fetch(_api() + "/api/feature-workflows/spec"),
                fetch(_api() + "/api/feature-workflows"),
            ]);
            if (!res[0].ok) {
                // A running-but-outdated backend answers 404 here.
                _loadError = res[0].status === 404
                    ? "The StoryBoard backend is running an older version — restart it to enable workflow slots."
                    : "Backend error " + res[0].status + " loading workflow slots.";
                _spec = null;
                return false;
            }
            var specData = await res[0].json();
            var sumData = res[1].ok ? await res[1].json() : {};
            if (!specData.slots || !specData.slots.length) {
                _loadError = "The backend returned no workflow slots.";
                _spec = null;
                return false;
            }
            _spec = {};
            specData.slots.forEach(function (s) { _spec[s.stage] = s; });
            _summaries = sumData.bindings || {};
            _loadError = null;
            return true;
        } catch (e) {
            console.warn("[feature-wf] load failed:", e);
            _loadError = "Can't reach the StoryBoard backend — is it running?";
            _spec = null;          // stays null so the next interaction retries
            _summaries = _summaries || {};
            return false;
        }
    }

    // ---- Settings integration: workflow badge on each feature card ----
    //
    // The badge renders SYNCHRONOUSLY at the left edge of the feature header
    // (no fetch dependency — the slot map is static), using the custom
    // "workflow" craft icon. Tapping it opens a friendly slot popover; slot
    // details/states fill in from the backend.

    // settings node id → slots (static mirror of the backend SLOT_META groups)
    var GROUP_SLOTS = {
        "arch-illustrious": ["image_first", "image_second", "image_third"],
        "arch-flux":        ["image_first_flux", "image_second_flux"],
        "arch-anima":       ["image_first_anima", "image_second_anima"],
        "arch-z-image":     ["image_first_zimage", "image_second_zimage"],
        "arch-krea2":       ["image_first_krea2", "image_second_krea2"],
        "ollama":           ["video_prompt"],
        "video":            ["video_single", "video_transition", "ltx_chain", "vid2vid"],
        "wan-svi":          ["wan_svi_segment", "wan_svi_chain_segment"],
        "showcase":         ["showcase_first", "showcase_second"],
        "editing":          ["edit_inpaint", "edit_instruct", "edit_camera", "edit_outpaint"],
        "custom-workflows": ["sam_segment", "bg_remove",
                             "preprocess_pose", "preprocess_depth",
                             "preprocess_lineart", "preprocess_canny"],
    };

    // Instant labels (spec refines them after fetch)
    var SLOT_LABELS = {
        image_first: "First pass", image_second: "Refine pass", image_third: "Upscale pass",
        image_first_flux: "First pass", image_second_flux: "Refine pass",
        image_first_anima: "First pass", image_second_anima: "Refine pass",
        image_first_zimage: "First pass", image_second_zimage: "Refine pass",
        image_first_krea2: "First pass", image_second_krea2: "Refine pass",
        video_prompt: "Prompt AI", video_single: "Single clip",
        video_transition: "Transition", ltx_chain: "LTX chain",
        wan_svi_segment: "SVI segment", wan_svi_chain_segment: "SVI chain segment",
        showcase_first: "Pass 1 (low-res)", showcase_second: "Pass 2 (upscale)",
        edit_inpaint: "Inpaint", edit_instruct: "Instruct",
        edit_camera: "Camera", edit_outpaint: "Outpaint",
        sam_segment: "SAM segment", bg_remove: "BG remove",
        preprocess_pose: "Pose extract", preprocess_depth: "Depth extract",
        preprocess_lineart: "Lineart extract", preprocess_canny: "Canny extract",
        vid2vid: "Vid2vid",
    };

    function hasSlots(groupId) {
        return !!GROUP_SLOTS[groupId];
    }

    /** Badge HTML — embedded by settings.js at the LEFT edge of the header. */
    function badgeHtml(groupId) {
        if (!hasSlots(groupId)) return "";
        return '<button type="button" class="settings-node-wf" data-fwf-badge="' +
            SB.escapeHtml(groupId) + '" title="Workflows for this feature — tap to view, drop a ComfyUI export to import">' +
            SB.craftIcon("workflow", 15) +
            '<span class="settings-node-wf-dot" data-fwf-dot="' + SB.escapeHtml(groupId) + '"></span>' +
        '</button>';
    }

    function _groupReady(groupId) {
        return (GROUP_SLOTS[groupId] || []).some(function (st) {
            return _summaries[st] && _summaries[st].status === "ready";
        });
    }

    function _paintBadgeDots() {
        document.querySelectorAll("[data-fwf-dot]").forEach(function (dot) {
            dot.classList.toggle("settings-node-wf-dot--ready", _groupReady(dot.dataset.fwfDot));
        });
    }

    function _closePopover() {
        var p = document.getElementById("fwfSlotPopover");
        if (p) p.remove();
    }

    /** Friendly slot popover anchored to a feature's workflow badge. */
    function _openSlotPopover(groupId, anchorEl) {
        var esc = SB.escapeHtml;
        _closePopover();

        var pop = document.createElement("div");
        pop.id = "fwfSlotPopover";
        pop.className = "fwf-pop";
        document.body.appendChild(pop);

        function render() {
            pop.innerHTML =
                '<div class="fwf-pop-head">' + SB.craftIcon("workflow", 14) + ' Workflows' +
                    '<span class="fwf-pop-hint">tap to open · drop a ComfyUI export (API) on a row</span></div>' +
                (_loadError && !_spec
                    ? '<div class="fwf-pop-warn">' + esc(_loadError) + '</div>'
                    : '') +
                (GROUP_SLOTS[groupId] || []).map(function (stage) {
                    var spec = (_spec || {})[stage];
                    var sum = _summaries[stage];
                    var ready = sum && sum.status === "ready";
                    var label = (spec && spec.label) || SLOT_LABELS[stage] || stage;
                    return '<div class="fwf-pop-row' + (ready ? ' fwf-pop-row--ready' : '') +
                        '" data-fwf-slot="' + esc(stage) + '">' +
                        '<span class="fwf-pop-state">' + (ready ? '✓' : SB.craftIcon("workflow", 13)) + '</span>' +
                        '<span class="fwf-pop-label">' + esc(label) +
                            '<span class="fwf-pop-sub">' + (ready ? esc((sum && sum.name) || "Your workflow") : 'Built-in') + '</span>' +
                        '</span>' +
                        (ready ? '<button type="button" class="fwf-pop-x" data-fwf-revert="' + esc(stage) + '" title="Revert to built-in">&times;</button>' : '') +
                    '</div>';
                }).join("");

            // Position next to the badge (below, clamped to viewport)
            var r = anchorEl.getBoundingClientRect();
            pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 300)) + "px";
            pop.style.top = Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 8) + "px";

            pop.querySelectorAll("[data-fwf-slot]").forEach(function (row) {
                var stage = row.dataset.fwfSlot;
                row.addEventListener("click", function (e) {
                    if (e.target.closest("[data-fwf-revert]")) return;
                    _closePopover();
                    var sum = _summaries[stage];
                    if (sum && sum.status === "ready") _editExisting(stage);
                    else _pickFile(stage);
                });
                row.addEventListener("dragover", function (e) {
                    e.preventDefault();
                    row.classList.add("fwf-pop-row--drop");
                });
                row.addEventListener("dragleave", function () {
                    row.classList.remove("fwf-pop-row--drop");
                });
                row.addEventListener("drop", function (e) {
                    e.preventDefault();
                    _closePopover();
                    var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                    if (file) _readFile(stage, file);
                });
            });

            pop.querySelectorAll("[data-fwf-revert]").forEach(function (x) {
                x.addEventListener("click", async function (e) {
                    e.stopPropagation();
                    var stage = x.dataset.fwfRevert;
                    if (!confirm("Revert to the built-in workflow?")) return;
                    try {
                        await fetch(_api() + "/api/feature-workflows/" + encodeURIComponent(stage),
                            { method: "DELETE" });
                        delete _summaries[stage];
                        _paintBadgeDots();
                        render();
                        SB.toast("Reverted to built-in");
                    } catch (err) { alert(err.message); }
                });
            });
        }

        render();
        // Refresh once live data lands (first open may race the fetch)
        if (!_spec) _loadData().then(function () { render(); _paintBadgeDots(); });

        setTimeout(function () {
            document.addEventListener("click", function dismiss(e) {
                if (!pop.contains(e.target) && !anchorEl.contains(e.target)) {
                    _closePopover();
                    document.removeEventListener("click", dismiss);
                }
            });
        }, 0);
    }

    function _wireBadges() {
        document.querySelectorAll("[data-fwf-badge]").forEach(function (badge) {
            var group = badge.dataset.fwfBadge;

            badge.addEventListener("click", function (e) {
                e.stopPropagation(); // don't toggle the settings card
                _openSlotPopover(group, badge);
            });

            // Drop straight onto the badge: single-slot groups import directly,
            // multi-slot groups open the popover so the user picks the slot.
            badge.addEventListener("dragover", function (e) {
                e.preventDefault();
                e.stopPropagation();
                badge.classList.add("settings-node-wf--drop");
            });
            badge.addEventListener("dragleave", function () {
                badge.classList.remove("settings-node-wf--drop");
            });
            badge.addEventListener("drop", function (e) {
                e.preventDefault();
                e.stopPropagation();
                badge.classList.remove("settings-node-wf--drop");
                var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                if (!file) return;
                var slots = GROUP_SLOTS[group] || [];
                if (slots.length === 1) _readFile(slots[0], file);
                else _openSlotPopover(group, badge);
            });
        });
    }

    function _pickFile(stage) {
        if (!_fileInput) {
            _fileInput = document.createElement("input");
            _fileInput.type = "file";
            _fileInput.accept = ".json,application/json";
            _fileInput.style.display = "none";
            document.body.appendChild(_fileInput);
            _fileInput.addEventListener("change", function () {
                var f = _fileInput.files && _fileInput.files[0];
                if (f && _pendingStage) _readFile(_pendingStage, f);
                _fileInput.value = "";
            });
        }
        _pendingStage = stage;
        _fileInput.click();
    }

    function _readFile(stage, file) {
        var reader = new FileReader();
        reader.onload = function () {
            try {
                var graph = JSON.parse(reader.result);
                if (graph.nodes && graph.links) {
                    alert("This is a UI-format export. In ComfyUI use File > Export (API) instead.");
                    return;
                }
                openBinder(stage, graph, file.name.replace(/\.json$/i, ""));
            } catch (e) {
                alert("Could not parse workflow JSON: " + e.message);
            }
        };
        reader.readAsText(file);
    }

    async function _editExisting(stage) {
        try {
            var res = await fetch(_api() + "/api/feature-workflows/" + encodeURIComponent(stage));
            var rec = await res.json();
            if (!res.ok) throw new Error(rec.error || "Load failed");
            openBinder(stage, rec.graph, rec.name || stage, rec.bindings, rec.outputs);
        } catch (e) { alert(e.message); }
    }

    async function wireSettings() {
        _wireBadges();           // badges are already in the DOM (synchronous)
        await _loadData();       // then fill in live state
        _paintBadgeDots();
    }

    // ---- Visual binder overlay ----

    async function openBinder(stage, graph, name, existingBindings, existingOutputs) {
        var esc = SB.escapeHtml;
        var slotSpec = (_spec || {})[stage];
        if (!slotSpec) {
            // Spec not loaded yet (or first fetch failed) — retry once now.
            await _loadData();
            slotSpec = (_spec || {})[stage];
        }
        if (!slotSpec) {
            alert(_loadError ||
                ("Couldn't load workflow info for '" + stage + "' from the backend."));
            return;
        }

        // State
        var suggestion = _suggestBindings(slotSpec, graph);
        var bindings = existingBindings || suggestion.bindings;
        var outputs = existingOutputs || suggestion.outputs;
        var activeRole = null;   // currently-assigning role key ("output:<root>" for outputs)

        var layout = _layoutGraph(graph);

        var old = document.getElementById("fwfBinderOverlay");
        if (old) old.remove();
        var overlay = document.createElement("div");
        overlay.id = "fwfBinderOverlay";
        overlay.className = "fwf-binder-overlay";
        document.body.appendChild(overlay);

        function boundTo(key) {
            var t = bindings[key];
            return (t && t.length) ? t.map(function (x) { return x.node_id + "." + x.field; }).join(", ") : null;
        }

        function draw() {
            var missing = _missingRequired(slotSpec, bindings, outputs);
            var allGood = missing.length === 0;

            // Role chips
            var required = (slotSpec.params || []).filter(function (p) { return p.required; });
            var optional = (slotSpec.params || []).filter(function (p) { return !p.required; });

            function roleChip(p) {
                var bound = boundTo(p.key);
                var isActive = activeRole === p.key;
                return '<button type="button" class="fwf-role' +
                    (bound ? ' fwf-role--bound' : (p.required ? ' fwf-role--needed' : '')) +
                    (isActive ? ' fwf-role--active' : '') +
                    '" data-fwf-role="' + esc(p.key) + '">' +
                    '<span class="fwf-role-dot"></span>' + esc(p.key.replace(/_/g, " ")) +
                    (bound ? '<span class="fwf-role-target">' + esc(bound) + '</span>' : '') +
                '</button>';
            }

            function outChip(o) {
                var key = "output:" + o.root;
                var nid = outputs[o.root];
                var isActive = activeRole === key;
                return '<button type="button" class="fwf-role' +
                    (nid ? ' fwf-role--bound' : ' fwf-role--needed') +
                    (isActive ? ' fwf-role--active' : '') +
                    '" data-fwf-role="' + esc(key) + '">' +
                    '<span class="fwf-role-dot"></span>result' +
                    ((slotSpec.outputs || []).length > 1 ? ' (' + esc(o.root) + ')' : '') +
                    (nid ? '<span class="fwf-role-target">node ' + esc(nid) + '</span>' : '') +
                '</button>';
            }

            // Candidate highlight set for the active role
            var candidates = {};
            if (activeRole) {
                if (activeRole.indexOf("output:") === 0) {
                    layout.nodes.forEach(function (n) {
                        if (OUTPUT_CLASS.test(n.classType)) candidates[n.id] = true;
                    });
                } else {
                    var aliases = [activeRole].concat(ROLE_ALIASES[activeRole] || []);
                    layout.nodes.forEach(function (n) {
                        var fields = _literalFields(graph[n.id]);
                        for (var a = 0; a < aliases.length; a++) {
                            if (fields.indexOf(aliases[a]) >= 0) { candidates[n.id] = true; return; }
                        }
                    });
                }
            }

            // Bound badge map: nodeId → [role,...]
            var nodeRoles = {};
            Object.keys(bindings).forEach(function (k) {
                (bindings[k] || []).forEach(function (t) {
                    (nodeRoles[t.node_id] = nodeRoles[t.node_id] || []).push(k);
                });
            });
            Object.keys(outputs).forEach(function (root) {
                var nid = outputs[root];
                if (nid) (nodeRoles[nid] = nodeRoles[nid] || []).push("result");
            });

            // SVG graph
            var PAD = 24;
            var svgParts = [];
            layout.edges.forEach(function (e) {
                var a = layout.nodes.find(function (n) { return n.id === e.from; });
                var b = layout.nodes.find(function (n) { return n.id === e.to; });
                if (!a || !b) return;
                var x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
                var mx = (x1 + x2) / 2;
                svgParts.push('<path class="fwf-wire" d="M' + x1 + ' ' + y1 +
                    ' C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2 + '"/>');
            });
            layout.nodes.forEach(function (n) {
                var hl = candidates[n.id];
                var dim = activeRole && !hl;
                var roles = nodeRoles[n.id] || [];
                svgParts.push(
                    '<g class="fwf-node' + (hl ? ' fwf-node--candidate' : '') + (dim ? ' fwf-node--dim' : '') +
                        '" data-fwf-node="' + esc(n.id) + '" transform="translate(' + n.x + ',' + n.y + ')">' +
                    '<rect rx="9" width="' + n.w + '" height="' + n.h + '" style="stroke:' + n.category.color + ';"/>' +
                    '<circle cx="14" cy="' + (n.h / 2) + '" r="4.5" fill="' + n.category.color + '"/>' +
                    '<text x="26" y="' + (n.h / 2 - 2) + '" class="fwf-node-title">' + esc((n.title || n.classType).slice(0, 20)) + '</text>' +
                    '<text x="26" y="' + (n.h / 2 + 11) + '" class="fwf-node-sub">#' + esc(n.id) + ' ' + esc(n.classType.slice(0, 22)) + '</text>' +
                    (roles.length
                        ? '<g transform="translate(' + (n.w - 12) + ',6)"><circle r="7" class="fwf-node-badge"/><text y="3" text-anchor="middle" class="fwf-node-badge-n">' + roles.length + '</text></g>'
                        : '') +
                    '</g>');
            });

            overlay.innerHTML =
                '<div class="fwf-binder">' +
                    '<div class="fwf-binder-head">' +
                        '<div>' +
                            '<div class="fwf-binder-title">' + SB.icon("git-branch", 16) + ' ' + esc(slotSpec.label) + ' — ' + esc(name || "workflow") + '</div>' +
                            '<div class="fwf-binder-sub">' +
                                (activeRole
                                    ? 'Tap a highlighted node to connect <b>' + esc(activeRole.replace("output:", "result ").replace(/_/g, " ")) + '</b>'
                                    : (allGood ? 'All set — save to bind this workflow.' : 'Tap an amber chip, then tap the node it lives on.')) +
                            '</div>' +
                        '</div>' +
                        '<button type="button" class="btn btn-ghost training-close-btn" id="fwfBinderClose">&times;</button>' +
                    '</div>' +
                    '<div class="fwf-binder-roles">' +
                        (slotSpec.outputs || []).map(outChip).join("") +
                        required.map(roleChip).join("") +
                        (optional.length
                            ? '<details class="fwf-optional"><summary>+ ' + optional.length + ' optional</summary>' +
                              optional.map(roleChip).join("") + '</details>'
                            : '') +
                    '</div>' +
                    '<div class="fwf-binder-canvas" id="fwfCanvas">' +
                        '<svg viewBox="' + (-PAD) + ' ' + (-PAD) + ' ' + (layout.width + PAD * 2) + ' ' + (layout.height + PAD * 2) + '" preserveAspectRatio="xMidYMid meet">' +
                            svgParts.join("") +
                        '</svg>' +
                    '</div>' +
                    '<div class="fwf-binder-foot">' +
                        '<span class="settings-hint" id="fwfBinderStatus">' +
                            (allGood ? '✓ ready to save'
                                     : missing.length + ' connection' + (missing.length !== 1 ? 's' : '') + ' left') +
                        '</span>' +
                        '<button type="button" class="btn btn-primary" id="fwfBinderSave"' + (allGood ? '' : ' disabled') + '>' +
                            SB.icon("save", 14) + ' Save workflow</button>' +
                    '</div>' +
                '</div>';

            // ── Wire ──
            overlay.querySelector("#fwfBinderClose").addEventListener("click", function () { overlay.remove(); });

            overlay.querySelectorAll("[data-fwf-role]").forEach(function (chip) {
                chip.addEventListener("click", function () {
                    var key = chip.dataset.fwfRole;
                    activeRole = (activeRole === key) ? null : key;
                    draw();
                });
            });

            overlay.querySelectorAll("[data-fwf-node]").forEach(function (g) {
                g.addEventListener("click", function () {
                    var nid = g.dataset.fwfNode;
                    if (!activeRole) return;
                    if (activeRole.indexOf("output:") === 0) {
                        outputs[activeRole.slice(7)] = nid;
                        activeRole = null;
                        draw();
                        return;
                    }
                    _assignToNode(activeRole, nid, g);
                });
            });

            overlay.querySelector("#fwfBinderSave").addEventListener("click", async function () {
                var btn = this;
                btn.disabled = true;
                try {
                    var res = await fetch(_api() + "/api/feature-workflows/" + encodeURIComponent(stage), {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ name: name, graph: graph, bindings: bindings, outputs: outputs }),
                    });
                    var data = await res.json();
                    if (!res.ok) {
                        var msg = data.error || "Save failed";
                        if (data.details) msg += ":\n• " + data.details.join("\n• ");
                        throw new Error(msg);
                    }
                    _summaries[stage] = { stage: stage, name: name, status: "ready" };
                    _paintBadgeDots();
                    overlay.remove();
                    SB.toast('"' + slotSpec.label + '" workflow saved ✓');
                } catch (e) {
                    alert(e.message);
                    btn.disabled = false;
                }
            });
        }

        /** Bind a role to a node — instant when unambiguous, tap-list otherwise. */
        function _assignToNode(role, nid, nodeEl) {
            var node = graph[nid];
            var fields = _literalFields(node);
            var aliases = [role].concat(ROLE_ALIASES[role] || []);
            var matched = fields.filter(function (f) { return aliases.indexOf(f) >= 0; });

            function commit(field) {
                bindings[role] = [{ node_id: nid, field: field }];
                activeRole = null;
                draw();
            }

            if (matched.length === 1) { commit(matched[0]); return; }
            if (!fields.length) { SB.toast("That node has no editable values"); return; }

            // Ambiguous — tap-list popover of the node's literal fields
            var pop = document.createElement("div");
            pop.className = "fwf-field-pop";
            pop.innerHTML = '<div class="fwf-field-pop-title">Which value?</div>' +
                fields.map(function (f) {
                    return '<button type="button" class="fwf-field-opt' +
                        (matched.indexOf(f) >= 0 ? ' fwf-field-opt--hint' : '') +
                        '" data-f="' + SB.escapeHtml(f) + '">' + SB.escapeHtml(f) +
                        ' <span class="fwf-field-val">' + SB.escapeHtml(String(node.inputs[f]).slice(0, 24)) + '</span></button>';
                }).join("");
            overlay.querySelector(".fwf-binder").appendChild(pop);
            var rect = nodeEl.getBoundingClientRect();
            var host = overlay.querySelector(".fwf-binder").getBoundingClientRect();
            pop.style.left = Math.min(rect.left - host.left + 20, host.width - 240) + "px";
            pop.style.top = Math.min(rect.top - host.top + 30, host.height - 40 - fields.length * 34) + "px";
            pop.querySelectorAll("[data-f]").forEach(function (b) {
                b.addEventListener("click", function () { pop.remove(); commit(b.dataset.f); });
            });
            setTimeout(function () {
                document.addEventListener("click", function dismiss(e) {
                    if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener("click", dismiss); }
                }, { once: false });
            }, 0);
        }

        draw();
    }

    return {
        hasSlots: hasSlots,
        badgeHtml: badgeHtml,
        wireSettings: wireSettings,
        openBinder: openBinder,
        // exposed for tests
        _layoutGraph: _layoutGraph,
        _suggestBindings: _suggestBindings,
        _missingRequired: _missingRequired,
        _categoryOf: _categoryOf,
    };
})();
