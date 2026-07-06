/**
 * custom-workflows.js — Import your own ComfyUI workflows ("app mode" style).
 *
 * Users export any workflow from ComfyUI in API format, import the JSON here,
 * and bind named inputs (text / number / seed / boolean / image / video) to
 * (node, field) targets plus output nodes (image / video / text). Bound
 * workflows can then be run from a generated form, tracked through the shared
 * jobs system like every built-in generation.
 *
 * Rendering follows the gen-progress architecture: NO DOM references are
 * captured in job callbacks — progress elements are resolved by ID at event
 * time, so running jobs survive navigation and panel re-renders.
 *
 * Loaded after: jobs.js, gen-progress.js. Before: settings.js (which embeds
 * the settings section via SB.customWorkflows.settingsBody()).
 */
window.SB = window.SB || {};

SB.customWorkflows = (function () {

    var _list = [];          // cached definitions from the backend
    var _templates = null;   // cached bundled templates

    var INPUT_TYPES = ["text", "number", "seed", "boolean", "image", "video"];
    var OUTPUT_KINDS = ["image", "video", "text"];

    // ---- Output extraction (shared with jobs.js for type:"custom") ----

    /**
     * Collect declared outputs from a /api/history response for a custom job.
     * Mirrors backend custom_workflows.extract_outputs().
     */
    SB._extractCustomOutputs = function (histData, promptId, outputBindings) {
        var result = { images: [], videos: [], texts: [] };
        var raw = (histData && histData.raw) || {};
        var entry = raw[promptId] || {};
        var outputs = entry.outputs || {};

        function viewUrl(e) {
            if (!e || !e.filename) return null;
            return "/view?filename=" + encodeURIComponent(e.filename) +
                "&subfolder=" + encodeURIComponent(e.subfolder || "") +
                "&type=" + encodeURIComponent(e.type || "output");
        }

        (outputBindings || []).forEach(function (out) {
            var nodeOut = outputs[String(out.node_id)] || {};
            if (out.kind === "image") {
                (nodeOut.images || []).forEach(function (im) {
                    var u = viewUrl(im);
                    if (u) result.images.push(u);
                });
            } else if (out.kind === "video") {
                var keys = ["gifs", "videos", "images"];
                for (var k = 0; k < keys.length; k++) {
                    var arr = nodeOut[keys[k]] || [];
                    if (!arr.length) continue;
                    arr.forEach(function (v) {
                        var u = viewUrl(v);
                        if (u) result.videos.push(u);
                    });
                    break;
                }
            } else if (out.kind === "text") {
                var t = nodeOut.text != null ? nodeOut.text : nodeOut.string;
                if (Array.isArray(t)) t.forEach(function (s) { result.texts.push(String(s)); });
                else if (typeof t === "string") result.texts.push(t);
            }
        });
        return result;
    };

    // ---- API ----

    function _api() { return SB.getApiBaseUrl(); }

    async function refresh() {
        try {
            var res = await fetch(_api() + "/api/custom-workflows");
            var data = await res.json();
            _list = data.workflows || [];
        } catch (e) {
            console.warn("[custom-wf] list failed:", e);
            _list = [];
        }
        return _list;
    }

    async function loadTemplates() {
        if (_templates) return _templates;
        try {
            var res = await fetch(_api() + "/api/custom-workflows/templates");
            var data = await res.json();
            _templates = data.templates || [];
        } catch (e) {
            _templates = [];
        }
        return _templates;
    }

    async function save(defn) {
        var res = await fetch(_api() + "/api/custom-workflows", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(defn),
        });
        var data = await res.json();
        if (!res.ok) {
            var msg = data.error || "Save failed";
            if (data.details) msg += ":\n• " + data.details.join("\n• ");
            throw new Error(msg);
        }
        return data;
    }

    async function remove(wfId) {
        var res = await fetch(_api() + "/api/custom-workflows/" + encodeURIComponent(wfId),
            { method: "DELETE" });
        if (!res.ok) throw new Error("Delete failed");
    }

    // ---- Graph helpers ----

    /** Bindable (literal, non-link) input fields of a node. */
    function _literalFields(node) {
        var fields = [];
        var inputs = (node && node.inputs) || {};
        for (var f in inputs) {
            if (!Array.isArray(inputs[f])) fields.push(f);
        }
        return fields;
    }

    function _nodeLabel(nid, node) {
        var title = (node._meta && node._meta.title) || "";
        return nid + " — " + node.class_type + (title ? " (" + title + ")" : "");
    }

    function _nodeOptions(graph, selected) {
        var esc = SB.escapeHtml;
        return Object.keys(graph).sort(function (a, b) {
            return (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0);
        }).map(function (nid) {
            return '<option value="' + esc(nid) + '"' + (nid === String(selected) ? ' selected' : '') + '>' +
                esc(_nodeLabel(nid, graph[nid])) + '</option>';
        }).join("");
    }

    function _fieldOptions(graph, nid, selected) {
        var esc = SB.escapeHtml;
        var node = graph[String(nid)];
        if (!node) return "";
        return _literalFields(node).map(function (f) {
            return '<option value="' + esc(f) + '"' + (f === selected ? ' selected' : '') + '>' +
                esc(f) + '</option>';
        }).join("");
    }

    // ---- Settings section ----

    function settingsBody() {
        return '<div class="settings-hint" style="margin-bottom:0.4rem;">' +
                'Import any ComfyUI workflow (File &gt; Export (API)) and expose its inputs/outputs — like ComfyUI app mode.' +
            '</div>' +
            '<div id="cwfList" class="cwf-list"><div class="settings-hint">Loading…</div></div>' +
            '<div class="settings-row settings-row--inline" style="flex-wrap:wrap;gap:0.4rem;margin-top:0.5rem;">' +
                '<button type="button" class="btn btn-primary btn-small" id="cwfImportBtn">' + SB.icon("upload", 13) + ' Import workflow JSON</button>' +
                '<button type="button" class="btn btn-ghost btn-small" id="cwfTemplatesBtn">' + SB.icon("sparkles", 13) + ' Add from template</button>' +
                '<input type="file" id="cwfFileInput" accept=".json,application/json" style="display:none;" />' +
            '</div>';
    }

    function _renderList() {
        var esc = SB.escapeHtml;
        var box = document.getElementById("cwfList");
        if (!box) return;
        if (!_list.length) {
            box.innerHTML = '<div class="settings-hint">No custom workflows yet. Import one or start from a template.</div>';
            return;
        }
        box.innerHTML = _list.map(function (wf) {
            return '<div class="cwf-item" data-wf-id="' + esc(wf.id) + '" style="display:flex;align-items:center;gap:.5rem;padding:.35rem .2rem;border-bottom:1px solid rgba(128,128,128,.15);">' +
                '<div style="flex:1;min-width:0;">' +
                    '<div style="font-weight:600;font-size:.85rem;">' + esc(wf.name) + '</div>' +
                    '<div class="settings-hint" style="margin:0;">' + esc(wf.category || "other") + ' · ' +
                        (wf.inputs || []).length + ' input' + ((wf.inputs || []).length !== 1 ? 's' : '') + ' · ' +
                        (wf.outputs || []).length + ' output' + ((wf.outputs || []).length !== 1 ? 's' : '') + '</div>' +
                '</div>' +
                '<button type="button" class="btn btn-primary btn-small" data-cwf-run="' + esc(wf.id) + '">Run</button>' +
                '<button type="button" class="btn btn-ghost btn-small" data-cwf-edit="' + esc(wf.id) + '">Edit</button>' +
                '<button type="button" class="btn btn-ghost btn-small" data-cwf-del="' + esc(wf.id) + '" title="Delete">&times;</button>' +
            '</div>';
        }).join("");

        box.querySelectorAll("[data-cwf-run]").forEach(function (b) {
            b.addEventListener("click", function () {
                var wf = _list.find(function (w) { return w.id === b.dataset.cwfRun; });
                if (wf) openRunner(wf);
            });
        });
        box.querySelectorAll("[data-cwf-edit]").forEach(function (b) {
            b.addEventListener("click", function () {
                var wf = _list.find(function (w) { return w.id === b.dataset.cwfEdit; });
                if (wf) openEditor(JSON.parse(JSON.stringify(wf)));
            });
        });
        box.querySelectorAll("[data-cwf-del]").forEach(function (b) {
            b.addEventListener("click", async function () {
                var wf = _list.find(function (w) { return w.id === b.dataset.cwfDel; });
                if (!wf) return;
                if (!confirm('Delete workflow "' + wf.name + '"?')) return;
                try {
                    await remove(wf.id);
                    await refresh();
                    _renderList();
                } catch (e) { alert(e.message); }
            });
        });
    }

    function wireSettings() {
        var importBtn = document.getElementById("cwfImportBtn");
        var fileInput = document.getElementById("cwfFileInput");
        var tplBtn = document.getElementById("cwfTemplatesBtn");
        if (!importBtn || !fileInput) return;

        importBtn.addEventListener("click", function () { fileInput.click(); });

        fileInput.addEventListener("change", function () {
            var file = fileInput.files && fileInput.files[0];
            if (!file) return;
            var reader = new FileReader();
            reader.onload = function () {
                try {
                    var graph = JSON.parse(reader.result);
                    // UI-format exports have {nodes:[], links:[]}; API format is {id: {class_type,...}}
                    if (graph.nodes && graph.links) {
                        alert("This looks like a UI-format export. In ComfyUI use File > Export (API) instead.");
                        return;
                    }
                    openEditor({
                        name: file.name.replace(/\.json$/i, ""),
                        description: "",
                        category: "other",
                        graph: graph,
                        inputs: [],
                        outputs: [],
                    });
                } catch (e) {
                    alert("Could not parse workflow JSON: " + e.message);
                }
                fileInput.value = "";
            };
            reader.readAsText(file);
        });

        if (tplBtn) tplBtn.addEventListener("click", openTemplatePicker);

        refresh().then(_renderList);
    }

    // ---- Generic modal helper ----

    function _modal(title, bodyHtml, footHtml) {
        var old = document.getElementById("cwfModalOverlay");
        if (old) old.remove();
        var esc = SB.escapeHtml;
        var overlay = document.createElement("div");
        overlay.id = "cwfModalOverlay";
        overlay.className = "training-modal-overlay";
        overlay.innerHTML =
            '<div class="training-modal" style="width:720px;">' +
                '<div class="training-modal-header">' +
                    '<h3>' + esc(title) + '</h3>' +
                    '<button type="button" class="btn btn-ghost training-close-btn" id="cwfModalClose">&times;</button>' +
                '</div>' +
                '<div class="training-modal-body" id="cwfModalBody">' + bodyHtml + '</div>' +
                (footHtml ? '<div class="training-modal-footer" style="display:flex;gap:.5rem;justify-content:flex-end;">' + footHtml + '</div>' : '') +
            '</div>';
        document.body.appendChild(overlay);
        overlay.querySelector("#cwfModalClose").addEventListener("click", function () { overlay.remove(); });
        overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.remove(); });
        return overlay;
    }

    // ---- Template picker ----

    async function openTemplatePicker() {
        var esc = SB.escapeHtml;
        var overlay = _modal("Workflow templates", '<div class="settings-hint">Loading…</div>');
        var templates = await loadTemplates();
        var body = overlay.querySelector("#cwfModalBody");
        if (!body) return;
        if (!templates.length) {
            body.innerHTML = '<div class="settings-hint">No templates found (workflows/templates/).</div>';
            return;
        }
        body.innerHTML = templates.map(function (t, i) {
            return '<div style="display:flex;gap:.6rem;align-items:flex-start;padding:.4rem 0;border-bottom:1px solid rgba(128,128,128,.15);">' +
                '<div style="flex:1;">' +
                    '<div style="font-weight:600;">' + esc(t.name) + '</div>' +
                    '<div class="settings-hint" style="margin:0;">' + esc(t.description || "") + '</div>' +
                '</div>' +
                '<button type="button" class="btn btn-primary btn-small" data-tpl-idx="' + i + '">Add</button>' +
            '</div>';
        }).join("");
        body.querySelectorAll("[data-tpl-idx]").forEach(function (b) {
            b.addEventListener("click", async function () {
                var t = templates[parseInt(b.dataset.tplIdx, 10)];
                var defn = JSON.parse(JSON.stringify(t));
                delete defn._template_file;
                delete defn.id; // always import as a new copy
                try {
                    await save(defn);
                    await refresh();
                    _renderList();
                    overlay.remove();
                    SB.toast('Added "' + t.name + '"');
                } catch (e) { alert(e.message); }
            });
        });
    }

    // ---- Binding editor ----

    function openEditor(defn) {
        var esc = SB.escapeHtml;
        var overlay = _modal(
            defn.id ? "Edit workflow bindings" : "Import workflow — bind inputs & outputs",
            "",
            '<button type="button" class="btn btn-ghost btn-small" id="cwfEditCancel">Cancel</button>' +
            '<button type="button" class="btn btn-primary btn-small" id="cwfEditSave">' + SB.icon("save", 13) + ' Save workflow</button>'
        );

        function draw() {
            var body = overlay.querySelector("#cwfModalBody");
            var inputRows = (defn.inputs || []).map(function (b, i) {
                return '<div class="cwf-bind-row" data-idx="' + i + '" style="display:grid;grid-template-columns:1fr 1fr 90px 1.4fr 1fr 28px;gap:.35rem;align-items:center;margin-bottom:.3rem;">' +
                    '<input class="training-input" data-f="key" value="' + esc(b.key || "") + '" placeholder="key" />' +
                    '<input class="training-input" data-f="label" value="' + esc(b.label || "") + '" placeholder="Label" />' +
                    '<select class="training-input" data-f="type">' + INPUT_TYPES.map(function (t) {
                        return '<option value="' + t + '"' + (t === b.type ? ' selected' : '') + '>' + t + '</option>';
                    }).join("") + '</select>' +
                    '<select class="training-input" data-f="node_id">' + _nodeOptions(defn.graph, b.node_id) + '</select>' +
                    '<select class="training-input" data-f="field">' + _fieldOptions(defn.graph, b.node_id, b.field) + '</select>' +
                    '<button type="button" class="btn btn-ghost btn-small" data-del-input="' + i + '" title="Remove">&times;</button>' +
                '</div>';
            }).join("");

            var outputRows = (defn.outputs || []).map(function (o, i) {
                return '<div class="cwf-out-row" data-idx="' + i + '" style="display:grid;grid-template-columns:2fr 1fr 28px;gap:.35rem;align-items:center;margin-bottom:.3rem;">' +
                    '<select class="training-input" data-f="node_id">' + _nodeOptions(defn.graph, o.node_id) + '</select>' +
                    '<select class="training-input" data-f="kind">' + OUTPUT_KINDS.map(function (k) {
                        return '<option value="' + k + '"' + (k === o.kind ? ' selected' : '') + '>' + k + '</option>';
                    }).join("") + '</select>' +
                    '<button type="button" class="btn btn-ghost btn-small" data-del-output="' + i + '" title="Remove">&times;</button>' +
                '</div>';
            }).join("");

            body.innerHTML =
                '<div class="training-field"><label>Name</label>' +
                    '<input class="training-input" id="cwfName" value="' + esc(defn.name || "") + '" /></div>' +
                '<div class="training-field"><label>Description</label>' +
                    '<input class="training-input" id="cwfDesc" value="' + esc(defn.description || "") + '" /></div>' +
                '<div class="training-field"><label>Category</label>' +
                    '<select class="training-input" id="cwfCat">' +
                        ["image", "video", "edit", "preprocess", "other"].map(function (c) {
                            return '<option value="' + c + '"' + (c === defn.category ? ' selected' : '') + '>' + c + '</option>';
                        }).join("") +
                    '</select></div>' +
                '<div class="training-field"><label>Inputs — exposed parameters (like ComfyUI app mode)</label>' +
                    '<div class="settings-hint" style="margin:0 0 .3rem;">key · label · type · node · field</div>' +
                    inputRows +
                    '<button type="button" class="btn btn-ghost btn-small" id="cwfAddInput" style="align-self:flex-start;">+ Add input</button>' +
                '</div>' +
                '<div class="training-field"><label>Outputs — nodes whose results are collected</label>' +
                    outputRows +
                    '<button type="button" class="btn btn-ghost btn-small" id="cwfAddOutput" style="align-self:flex-start;">+ Add output</button>' +
                '</div>' +
                '<div class="settings-hint">' + Object.keys(defn.graph).length + ' nodes in graph</div>';

            // ── Wire ──
            function syncScalar() {
                defn.name = body.querySelector("#cwfName").value;
                defn.description = body.querySelector("#cwfDesc").value;
                defn.category = body.querySelector("#cwfCat").value;
            }
            body.querySelectorAll("#cwfName,#cwfDesc,#cwfCat").forEach(function (el) {
                el.addEventListener("change", syncScalar);
            });

            body.querySelectorAll(".cwf-bind-row").forEach(function (row) {
                var idx = parseInt(row.dataset.idx, 10);
                row.querySelectorAll("[data-f]").forEach(function (el) {
                    el.addEventListener("change", function () {
                        syncScalar();
                        defn.inputs[idx][el.dataset.f] = el.value;
                        if (el.dataset.f === "node_id") {
                            // Node changed — refresh the field dropdown
                            defn.inputs[idx].field = _literalFields(defn.graph[el.value])[0] || "";
                            draw();
                        }
                    });
                });
            });
            body.querySelectorAll("[data-del-input]").forEach(function (b) {
                b.addEventListener("click", function () {
                    syncScalar();
                    defn.inputs.splice(parseInt(b.dataset.delInput, 10), 1);
                    draw();
                });
            });
            body.querySelectorAll(".cwf-out-row").forEach(function (row) {
                var idx = parseInt(row.dataset.idx, 10);
                row.querySelectorAll("[data-f]").forEach(function (el) {
                    el.addEventListener("change", function () {
                        syncScalar();
                        defn.outputs[idx][el.dataset.f] = el.value;
                    });
                });
            });
            body.querySelectorAll("[data-del-output]").forEach(function (b) {
                b.addEventListener("click", function () {
                    syncScalar();
                    defn.outputs.splice(parseInt(b.dataset.delOutput, 10), 1);
                    draw();
                });
            });
            body.querySelector("#cwfAddInput").addEventListener("click", function () {
                syncScalar();
                var firstNode = Object.keys(defn.graph)[0];
                defn.inputs = defn.inputs || [];
                defn.inputs.push({
                    key: "input_" + (defn.inputs.length + 1), label: "", type: "text",
                    node_id: firstNode, field: _literalFields(defn.graph[firstNode])[0] || "",
                    default: null,
                });
                draw();
            });
            body.querySelector("#cwfAddOutput").addEventListener("click", function () {
                syncScalar();
                // Best guess: prefer SaveImage / VHS_VideoCombine nodes
                var guess = Object.keys(defn.graph).find(function (nid) {
                    return /SaveImage|VideoCombine|SaveVideo|ShowText/i.test(defn.graph[nid].class_type);
                }) || Object.keys(defn.graph)[0];
                defn.outputs = defn.outputs || [];
                defn.outputs.push({ node_id: guess, kind: "image" });
                draw();
            });
        }

        draw();

        overlay.querySelector("#cwfEditCancel").addEventListener("click", function () { overlay.remove(); });
        overlay.querySelector("#cwfEditSave").addEventListener("click", async function () {
            var body = overlay.querySelector("#cwfModalBody");
            defn.name = body.querySelector("#cwfName").value;
            defn.description = body.querySelector("#cwfDesc").value;
            defn.category = body.querySelector("#cwfCat").value;
            try {
                await save(defn);
                await refresh();
                _renderList();
                overlay.remove();
                SB.toast('Saved "' + defn.name + '"');
            } catch (e) { alert(e.message); }
        });
    }

    // ---- Runner ----

    function openRunner(wf) {
        var esc = SB.escapeHtml;
        var fields = (wf.inputs || []).map(function (b) {
            var label = b.label || b.key;
            if (b.type === "image" || b.type === "video") {
                return '<div class="training-field"><label>' + esc(label) + ' (' + b.type + ')</label>' +
                    '<input class="training-input" type="file" data-run-key="' + esc(b.key) + '" data-run-type="' + b.type + '" ' +
                        'accept="' + (b.type === "video" ? "video/*" : "image/*") + '" />' +
                    '<input class="training-input" type="text" data-run-url="' + esc(b.key) + '" placeholder="…or paste a URL / ComfyUI filename" style="margin-top:.25rem;" />' +
                '</div>';
            }
            if (b.type === "seed") {
                return '<div class="training-field"><label>' + esc(label) + '</label>' +
                    '<input class="training-input" type="number" data-run-key="' + esc(b.key) + '" data-run-type="seed" value="' +
                        (b.default != null ? esc(String(b.default)) : "-1") + '" />' +
                    '<div class="settings-hint" style="margin:0;">-1 = random (resolved per run)</div>' +
                '</div>';
            }
            if (b.type === "boolean") {
                return '<div class="training-field"><label style="flex-direction:row;display:flex;gap:.4rem;align-items:center;">' +
                    '<input type="checkbox" data-run-key="' + esc(b.key) + '" data-run-type="boolean"' + (b.default ? ' checked' : '') + ' /> ' + esc(label) +
                '</label></div>';
            }
            if (b.type === "number") {
                return '<div class="training-field"><label>' + esc(label) + '</label>' +
                    '<input class="training-input" type="number" step="any" data-run-key="' + esc(b.key) + '" data-run-type="number" value="' +
                        (b.default != null ? esc(String(b.default)) : "") + '" /></div>';
            }
            return '<div class="training-field"><label>' + esc(label) + '</label>' +
                '<textarea class="training-input" rows="2" data-run-key="' + esc(b.key) + '" data-run-type="text">' +
                    (b.default != null ? esc(String(b.default)) : "") + '</textarea></div>';
        }).join("");

        var overlay = _modal(
            "Run: " + wf.name,
            fields +
            '<div id="cwfRunStatus" style="display:none;">' +
                '<div class="inline-preview-bar-track"><div class="inline-preview-bar-fill" id="cwfRunBar" style="width:0%"></div></div>' +
                '<div class="settings-hint" id="cwfRunLabel" style="margin-top:.25rem;">Queued…</div>' +
            '</div>' +
            '<div id="cwfRunResults"></div>',
            '<button type="button" class="btn btn-primary" id="cwfRunBtn">' + SB.icon("sparkles", 14) + ' Run</button>'
        );

        overlay.querySelector("#cwfRunBtn").addEventListener("click", async function () {
            var btn = this;
            var body = overlay.querySelector("#cwfModalBody");

            // Collect values
            var values = {};
            var pending = [];
            body.querySelectorAll("[data-run-key]").forEach(function (el) {
                var key = el.dataset.runKey;
                var t = el.dataset.runType;
                if (t === "image" || t === "video") {
                    var file = el.files && el.files[0];
                    if (file) {
                        pending.push(new Promise(function (resolve) {
                            var r = new FileReader();
                            r.onload = function () { values[key] = r.result; resolve(); };
                            r.readAsDataURL(file);
                        }));
                    } else {
                        var urlEl = body.querySelector('[data-run-url="' + key + '"]');
                        if (urlEl && urlEl.value.trim()) values[key] = urlEl.value.trim();
                    }
                } else if (t === "boolean") {
                    values[key] = el.checked;
                } else if (t === "seed") {
                    // Resolve -1 explicitly on the client so the exact seed is
                    // known/reproducible (backend also guards).
                    var sv = parseInt(el.value, 10);
                    values[key] = (isNaN(sv) || sv < 0) ? SB._randomSeed() : sv;
                } else if (t === "number") {
                    if (el.value.trim() !== "") values[key] = Number(el.value);
                } else {
                    if (el.value.trim() !== "") values[key] = el.value;
                }
            });
            await Promise.all(pending);

            btn.disabled = true;
            var statusBox = body.querySelector("#cwfRunStatus");
            if (statusBox) statusBox.style.display = "";

            try {
                var res = await fetch(_api() + "/api/custom-workflows/" + encodeURIComponent(wf.id) + "/run", {
                    method: "POST",
                    headers: SB.comfyHeaders(),
                    body: JSON.stringify({ values: values }),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || "Run failed (HTTP " + res.status + ")");

                SB._startGenTracking(wf.name, { source: "custom" });
                SB.jobs.start({
                    type: "custom",
                    comfyUrl: SB.getComfyUrl(),
                    clientId: data.client_id,
                    promptId: data.prompt_id,
                    meta: {
                        customOutputs: data.outputs || wf.outputs || [],
                        customName: wf.name,
                        seedNodes: data.seed_nodes || [],
                    },
                    // NO DOM captured — the runner modal is painted via the
                    // module-level listeners below, resolved by ID at event time.
                    onComplete: function (job, result) {
                        SB._endGenTracking();
                        _saveRunResults(wf, result);
                        _paintRunResults(result);
                        var b = document.getElementById("cwfRunBtn");
                        if (b) b.disabled = false;
                    },
                    onError: function (job) {
                        SB._endGenTracking();
                        var lbl = document.getElementById("cwfRunLabel");
                        if (lbl) lbl.textContent = "Error: " + (job.error || "failed");
                        var b = document.getElementById("cwfRunBtn");
                        if (b) b.disabled = false;
                    },
                });
            } catch (e) {
                alert(e.message);
                btn.disabled = false;
                if (statusBox) statusBox.style.display = "none";
            }
        });
    }

    function _saveRunResults(wf, result) {
        var c = result.custom || {};
        (c.images || []).forEach(function (url) {
            SB.assets.add({ url: url, type: "image", sourceEntity: null,
                prompt: wf.name, params: { _customWorkflow: wf.name } });
        });
        (c.videos || []).forEach(function (url) {
            SB.assets.add({ url: url, type: "video", sourceEntity: null,
                prompt: wf.name, params: { _customWorkflow: wf.name } });
        });
    }

    function _paintRunResults(result) {
        var box = document.getElementById("cwfRunResults");
        if (!box) return; // modal closed — results are already saved to assets
        var c = result.custom || {};
        var html = "";
        (c.images || []).forEach(function (url) {
            html += '<img src="' + SB.escapeHtml(SB.resolveImageUrl(url)) + '" style="max-width:100%;border-radius:8px;margin-top:.5rem;" />';
        });
        (c.videos || []).forEach(function (url) {
            html += '<video controls loop src="' + SB.escapeHtml(SB.resolveImageUrl(url)) + '" style="max-width:100%;border-radius:8px;margin-top:.5rem;"></video>';
        });
        (c.texts || []).forEach(function (t) {
            html += '<pre style="white-space:pre-wrap;font-size:.8rem;margin-top:.5rem;">' + SB.escapeHtml(t) + '</pre>';
        });
        if (!html) html = '<div class="settings-hint">Finished, but no declared outputs were found.</div>';
        box.innerHTML = html;
        var status = document.getElementById("cwfRunStatus");
        if (status) status.style.display = "none";
    }

    // ---- Runner-modal progress projection (resolved at event time) ----

    if (SB.jobs && SB.jobs.on) {
        SB.jobs.on("progress", function (job, info) {
            if (job.type !== "custom") return;
            var bar = document.getElementById("cwfRunBar");
            var lbl = document.getElementById("cwfRunLabel");
            if (bar) bar.style.width = (info.percent || 0) + "%";
            if (lbl) lbl.textContent = job.status || ((info.percent || 0) + "%");
        });
        SB.jobs.on("preview", function (job, data) {
            if (job.type !== "custom" || !data || !data.url) return;
            var box = document.getElementById("cwfRunResults");
            if (!box) return;
            var img = box.querySelector("img.cwf-live-preview");
            if (!img) {
                box.innerHTML = '<img class="cwf-live-preview" src="" style="max-width:100%;border-radius:8px;margin-top:.5rem;opacity:.75;" />';
                img = box.querySelector("img.cwf-live-preview");
            }
            img.src = data.url;
        });
    }

    return {
        settingsBody: settingsBody,
        wireSettings: wireSettings,
        refresh: refresh,
        openEditor: openEditor,
        openRunner: openRunner,
        // exposed for tests
        _literalFields: _literalFields,
        _nodeLabel: _nodeLabel,
    };
})();
