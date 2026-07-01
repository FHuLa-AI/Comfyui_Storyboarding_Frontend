/**
 * settings.js – Full settings page and connection status.
 */
window.SB = window.SB || {};

// ---- Connection status indicator ----

SB.setStatus = function (connected) {
    var dot  = document.getElementById("statusDot");
    var text = document.getElementById("statusText");
    if (!dot || !text) return;
    if (connected) {
        dot.classList.add("status-dot--on");
        text.textContent = "Online";
    } else {
        dot.classList.remove("status-dot--on");
        text.textContent = "Offline";
    }
};

SB.wireConnectionButton = function () {
    var btn = document.getElementById("connectionStatus");
    if (!btn) return;
    btn.addEventListener("click", async function () {
        btn.disabled = true;
        var text = document.getElementById("statusText");
        var oldText = text ? text.textContent : "";
        if (text) text.textContent = "Checking\u2026";
        var ok = await SB.testConnection();
        SB.setStatus(ok);
        btn.disabled = false;
    });
};

// ---- Save helper: collect values from the unified settings form ----

SB._saveSettingsFromForms = function () {
    var s = SB.loadSettings();
    var form = document.getElementById("settingsForm");
    if (!form) return;

    var inputs = form.querySelectorAll("input[name], textarea[name], select[name]");
    for (var i = 0; i < inputs.length; i++) {
        var inp = inputs[i];
        var key = inp.name;
        if (!key) continue;
        if (inp.type === "number") {
            var v = inp.value.trim();
            s[key] = v === "" ? SB.SETTINGS_DEFAULTS[key] : Number(v);
        } else {
            s[key] = inp.value;
        }
    }

    SB.saveSettings(s);
};

// ---- Settings panel renderer ----

/**
 * One settings node per base-model arch (its own generation defaults).
 * Keys are `arch_<arch>_<field>`; the generic save/load handles them and blanks
 * fall back to SB.ARCH_SETTING_DEFAULTS via SB.archSetting.
 */
SB._archSettingsNodeDefs = function (s, row) {
    var archColors = { illustrious: "#60a5fa", flux: "#f59e0b", anima: "#34d399", "z-image": "#a78bfa" };
    return Object.keys(SB.ARCH_LABELS).map(function (arch) {
        return {
            id: "arch-" + arch, title: SB.ARCH_LABELS[arch] + " defaults",
            color: archColors[arch] || "#60a5fa", icon: "image", port: "OUT", open: false,
            body: function () {
                var k = function (f) { return SB._archSettingKey(arch, f); };
                var g = function (f) { return SB.archSetting(s, arch, f); };
                return row("Checkpoint / UNET", k("checkpoint"), g("checkpoint"), { placeholder: "blank = workflow default", hint: "Model for this base architecture" }) +
                    '<div class="settings-row--compact">' +
                    row("Width", k("width"), g("width"), { type: "number", min: 64, step: 8 }) +
                    row("Height", k("height"), g("height"), { type: "number", min: 64, step: 8 }) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("Steps", k("steps"), g("steps"), { type: "number", min: 1 }) +
                    row("CFG", k("cfg"), g("cfg"), { type: "number", step: 0.1, min: 0 }) +
                    '</div>' +
                    row("Sampler", k("sampler"), g("sampler"), { placeholder: "euler" }) +
                    row("Negative prompt", k("negative"), g("negative"), { textarea: true, hint: "Base negative for this arch (Flux / Z-Image often blank)" });
            },
        };
    });
};

/**
 * Node definitions for the settings UI.
 * Each node has: id, title, color, icon, open (default), fields/content builder.
 */
SB._settingsNodeDefs = function (s, esc, row) {
    var defs = [
        {
            id: "connection", title: "Connection", color: "#4ade80", icon: "wifi",
            port: "OUT", open: true, primary: true,
            body: function () {
                return row("ComfyUI URL", "comfyUrl", s.comfyUrl, { placeholder: "http://127.0.0.1:8188" }) +
                    row("Backend API URL", "apiBaseUrl", s.apiBaseUrl, { placeholder: "http://127.0.0.1:9000" }) +
                    '<div class="settings-row">' +
                        '<label>Live preview method</label>' +
                        '<select name="previewMethod">' +
                            '<option value="latent2rgb"' + (s.previewMethod === "latent2rgb" ? ' selected' : '') + '>Latent2RGB (fast)</option>' +
                            '<option value="taesd"' + (s.previewMethod === "taesd" ? ' selected' : '') + '>TAESD (quality)</option>' +
                            '<option value="auto"' + (s.previewMethod === "auto" ? ' selected' : '') + '>Auto</option>' +
                            '<option value="none"' + (s.previewMethod === "none" ? ' selected' : '') + '>None</option>' +
                        '</select>' +
                        '<div class="settings-hint">Sent per-prompt to ComfyUI for live sampling previews</div>' +
                    '</div>' +
                    '<div class="settings-row settings-row--inline">' +
                        '<button type="button" class="btn btn-primary btn-small" id="settingsTestBtn">' + SB.icon("wifi", 13) + ' Test</button>' +
                        '<span id="settingsTestResult" class="settings-test-result"></span>' +
                    '</div>';
            },
        },
        {
            id: "image", title: "Image Generation", color: "#60a5fa", icon: "image",
            port: "IN/OUT", open: true, primary: true,
            body: function () {
                return '<div class="settings-row--compact">' +
                    row("Width", "imgWidth", s.imgWidth, { type: "number", min: 64, step: 8 }) +
                    row("Height", "imgHeight", s.imgHeight, { type: "number", min: 64, step: 8 }) +
                    '</div>' +
                    row("Seed", "imgSeed", s.imgSeed, { type: "number", hint: "-1 = random" }) +
                    row("Checkpoint", "imgCheckpoint", s.imgCheckpoint, { placeholder: "e.g. illustrious.safetensors", hint: "Blank = workflow default" }) +
                    '<div class="settings-row--compact">' +
                    row("Upscale factor", "imgUpscaleFactor", s.imgUpscaleFactor, { type: "number", step: 0.1, min: 1 }) +
                    row("Upscale steps", "imgUpscaleSteps", s.imgUpscaleSteps, { type: "number", min: 1 }) +
                    '</div>';
            },
        },
        {
            id: "ollama", title: "Prompt AI (Ollama)", color: "#a78bfa", icon: "sparkles",
            port: "IN/OUT", open: false,
            body: function () {
                return row("URL", "ollamaUrl", s.ollamaUrl, { placeholder: "http://127.0.0.1:11434" }) +
                    row("Model", "ollamaModel", s.ollamaModel, { placeholder: "huihui_ai/qwen3-vl-abliterated:8b", hint: "Vision model for video prompt gen" }) +
                    '<div class="settings-row--compact">' +
                    row("Seed", "ollamaSeed", s.ollamaSeed, { type: "number", min: 0, hint: "0 = random" }) +
                    row("Temperature", "ollamaTemperature", s.ollamaTemperature, { type: "number", step: 0.05, min: 0 }) +
                    '</div>';
            },
        },
        {
            id: "video", title: "Video Generation (LTX)", color: "#f59e0b", icon: "video",
            port: "IN/OUT", open: true, primary: true,
            body: function () {
                return '<div class="settings-row--compact">' +
                    row("Width", "vidWidth", s.vidWidth, { type: "number", min: 64, step: 8 }) +
                    row("Height", "vidHeight", s.vidHeight, { type: "number", min: 64, step: 8 }) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("Seed", "vidSeed", s.vidSeed, { type: "number", hint: "-1 = random" }) +
                    row("Frames", "vidLength", s.vidLength, { type: "number", min: 1, hint: "e.g. 300 = ~10s @30fps" }) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("CFG", "vidCfg", s.vidCfg, { type: "number", step: 0.1, min: 0 }) +
                    row("FPS", "vidFrameRate", s.vidFrameRate, { type: "number", min: 1 }) +
                    '</div>' +
                    row("LTX UNET model", "vidLtxModel", s.vidLtxModel, { placeholder: "DasiwaLTX23Lightspeed_treasurechestV1.safetensors" }) +
                    row("LLM system prompt", "ltxSystemPrompt", s.ltxSystemPrompt, { textarea: true, hint: "System prompt for the LTX video-prompt LLM. Blank = built-in workflow default." });
            },
        },
        {
            id: "wan-svi", title: "Wan SVI Chain", color: "#e879f9", icon: "film",
            port: "IN/OUT", open: false,
            body: function () {
                return row("Seed", "wanSeed", s.wanSeed, { type: "number", hint: "-1 = random" }) +
                    '<div class="settings-row--compact">' +
                    row("Megapixels", "wanMegapixels", s.wanMegapixels, { type: "number", step: 0.1, min: 0.1, hint: "Frame resolution (0.5 ≈ 720p)" }) +
                    row("Frames/segment", "wanLength", s.wanLength, { type: "number", min: 5, step: 4, hint: "Must be 4n+1 (e.g. 41, 81)" }) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("High steps", "wanHighSteps", s.wanHighSteps, { type: "number", min: 1 }) +
                    row("Low steps", "wanLowSteps", s.wanLowSteps, { type: "number", min: 1 }) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("CFG", "wanCfg", s.wanCfg, { type: "number", step: 0.1, min: 0 }) +
                    row("FPS", "wanFrameRate", s.wanFrameRate, { type: "number", min: 1 }) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("Motion latents", "wanMotionLatentCount", s.wanMotionLatentCount, { type: "number", min: 0, max: 16, hint: "Slots from prev segment (0-2 typical)" }) +
                    row("Slots to cut", "wanSlotsToCut", s.wanSlotsToCut, { type: "number", min: 1, hint: "Trim from segment end" }) +
                    '</div>' +
                    row("CRF", "wanCrf", s.wanCrf, { type: "number", min: 0, hint: "Video quality (lower = better, 19 default)" }) +
                    row("High noise UNET", "wanHighNoiseUnet", s.wanHighNoiseUnet, { placeholder: "DasiwaWAN22...HighV10.safetensors" }) +
                    row("Low noise UNET", "wanLowNoiseUnet", s.wanLowNoiseUnet, { placeholder: "DasiwaWAN22...LowV10.safetensors" }) +
                    row("Enhance LLM system prompt", "wanSystemPrompt", s.wanSystemPrompt, { textarea: true, hint: "System prompt for the WAN SVI enhance LLM (beats structure). Blank = built-in default." });
            },
        },
        {
            id: "showcase", title: "Character Showcase", color: "#f472b6", icon: "video",
            port: "IN", open: false,
            body: function () {
                return row("Negative prompt", "showcaseNegativePrompt", s.showcaseNegativePrompt, { textarea: true, hint: "Default negative prompt for showcase videos. Overridable per run." }) +
                    row("LLM system prompt", "showcaseSystemPrompt", s.showcaseSystemPrompt, { textarea: true, hint: "Instructions for the vision model that fills the dynamic prompt parts (attire, actions, environment) from the contact sheet. Must ask for JSON {attire, leadAction, actions[], environment}." });
            },
        },
        {
            id: "editing", title: "Image Editing", color: "#fb923c", icon: "paintbrush",
            port: "IN", open: false,
            body: function () {
                return '<div class="settings-row--compact">' +
                    row("Seed", "editSeed", s.editSeed, { type: "number", hint: "-1 = random" }) +
                    row("Steps", "editSteps", s.editSteps, { type: "number", min: 1 }) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("CFG", "editCfg", s.editCfg, { type: "number", step: 0.1, min: 0 }) +
                    row("Denoise", "editDenoise", s.editDenoise, { type: "number", step: 0.01, min: 0 }) +
                    '</div>' +
                    row("Inpaint checkpoint", "editInpaintCheckpoint", s.editInpaintCheckpoint, { placeholder: "e.g. sd_xl_base_inpainting.safetensors" }) +
                    row("Flux UNET", "editFluxModel", s.editFluxModel, { placeholder: "flux1-dev-fp8.safetensors" }) +
                    row("Qwen VL model", "editQwenModel", s.editQwenModel, { placeholder: "Qwen2.5-VL-7B-Instruct" }) +
                    row("Negative prompt", "editNegativePrompt", s.editNegativePrompt, { textarea: true }) +
                    row("A-Pose prompt", "aPosePrompt", s.aPosePrompt, { textarea: true, hint: "Default instruct-edit prompt for A-Pose generation. Can be overridden per character." });
            },
        },
        {
            id: "nodes-img", title: "Image Workflow Nodes", color: "#38bdf8", icon: "git-branch",
            port: "IN/OUT", open: false,
            body: function () {
                return '<div class="settings-hint" style="margin-bottom:0.4rem;">Node IDs from your ComfyUI image workflow</div>' +
                    '<div class="settings-row--compact">' +
                    row("Seed", "nodeSeed", s.nodeSeed) +
                    row("W/H", "nodeWidth", s.nodeWidth) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("Mapping text", "nodeMappingText", s.nodeMappingText) +
                    row("BW node", "nodeBranchingWild", s.nodeBranchingWild) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("Checkpoint", "nodeCheckpoint", s.nodeCheckpoint) +
                    row("SaveLatent (1)", "nodeSaveLatent", s.nodeSaveLatent) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("LoadLatent (2)", "nodeLoadLatent", s.nodeLoadLatent) +
                    row("LoadImage (3)", "nodeLoadImageStep3", s.nodeLoadImageStep3) +
                    '</div>';
            },
        },
        {
            id: "nodes-output", title: "Output Nodes", color: "#38bdf8", icon: "save",
            port: "IN", open: false,
            body: function () {
                return '<div class="settings-row--compact">' +
                    row("Step 1 Save", "nodeSaveImageStep1", s.nodeSaveImageStep1) +
                    row("Step 2 Save", "nodeSaveImageStep2", s.nodeSaveImageStep2) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("Step 3 Save", "nodeSaveImageStep3", s.nodeSaveImageStep3) +
                    row("Video output", "nodeVideoOutput", s.nodeVideoOutput) +
                    '</div>' +
                    '<div class="settings-row--compact">' +
                    row("Edit inpaint", "nodeEditInpaintOutput", s.nodeEditInpaintOutput) +
                    row("Edit instruct", "nodeEditInstructOutput", s.nodeEditInstructOutput) +
                    '</div>';
            },
        },
        {
            id: "tokens", title: "Path Tokens", color: "#a78bfa", icon: "shuffle",
            port: "OUT", open: false,
            body: function () {
                return '<div class="settings-hint" style="margin-bottom:0.4rem;">Comma-separated options for BW path generation</div>' +
                    row("Compositions", "compositions", s.compositions, { textarea: true, hint: "e.g. Full,portrait,negative,iso,diorama" }) +
                    row("Angles", "angles", s.angles, { textarea: true, hint: "e.g. side,high,dutch,below,pov" });
            },
        },
        {
            id: "danger", title: "Data Management", color: "#f87171", icon: "trash",
            open: false, danger: true,
            body: function () {
                return '<div class="settings-row settings-row--inline" style="flex-wrap:wrap;gap:0.4rem;">' +
                    '<button type="button" class="btn btn-ghost btn-small" id="clearStylesBtn">Styles</button>' +
                    '<button type="button" class="btn btn-ghost btn-small" id="clearCharsBtn">Characters</button>' +
                    '<button type="button" class="btn btn-ghost btn-small" id="clearLocsBtn">Locations</button>' +
                    '<button type="button" class="btn btn-ghost btn-small" id="clearActsBtn">Poses</button>' +
                    '<button type="button" class="btn btn-ghost btn-small" id="clearShotsBtn">Storyboard</button>' +
                    '</div>' +
                    '<div class="settings-row" style="margin-top:0.4rem;">' +
                    '<button type="button" class="btn btn-danger btn-small" id="clearAllDataBtn">' + SB.icon("trash", 13) + ' Clear All Data</button>' +
                    '</div>';
            },
        },
    ];

    // Insert the per-arch generation nodes right after the global Image node.
    var archNodes = SB._archSettingsNodeDefs(s, row);
    var imgIdx = defs.findIndex(function (n) { return n.id === "image"; });
    if (imgIdx < 0) imgIdx = 0;
    defs.splice.apply(defs, [imgIdx + 1, 0].concat(archNodes));
    return defs;
};

SB.renderSettingsPanel = function () {
    var esc = SB.escapeHtml;
    var s = SB.loadSettings();

    function row(label, name, value, opts) {
        opts = opts || {};
        var type = opts.type || "text";
        var placeholder = opts.placeholder || "";
        var hint = opts.hint || "";
        var extra = opts.step ? ' step="' + opts.step + '"' : "";
        var min = opts.min !== undefined ? ' min="' + opts.min + '"' : "";
        var inputHtml;
        if (opts.textarea) {
            inputHtml = '<textarea name="' + name + '" placeholder="' + esc(placeholder) + '">' + esc(String(value)) + '</textarea>';
        } else {
            inputHtml = '<input type="' + type + '" name="' + name + '" value="' + esc(String(value)) + '" placeholder="' + esc(placeholder) + '"' + extra + min + ' />';
        }
        return '<div class="settings-row">' +
            '<label>' + label + '</label>' +
            inputHtml +
            (hint ? '<div class="settings-hint">' + hint + '</div>' : '') +
        '</div>';
    }

    var nodes = SB._settingsNodeDefs(s, esc, row);

    // ---- Left panel: node navigation ----
    var navHtml = nodes.map(function (n) {
        return '<button class="settings-nav-item' + (n.open ? ' active' : '') + '" data-nav-node="' + n.id + '">' +
            '<span class="settings-nav-dot" style="background:' + n.color + ';box-shadow:0 0 6px ' + n.color + '40;"></span>' +
            '<span class="settings-nav-label">' + SB.icon(n.icon, 13) + ' ' + esc(n.title) + '</span>' +
        '</button>';
    }).join('');

    SB.$("#controlPanel").innerHTML =
        '<div class="panel-header">' +
            '<div class="panel-title">' + SB.icon("settings", 18) + ' Settings</div>' +
            '<div class="panel-subtitle">Workflow configuration</div>' +
        '</div>' +
        '<div class="panel-body settings-body">' +
            '<div class="settings-nav">' + navHtml + '</div>' +
            '<div class="settings-actions" style="margin-top:auto;padding-top:0.8rem;">' +
                '<button type="button" class="btn btn-primary btn-small" id="settingsSaveBtn" style="flex:1;">' + SB.icon("save", 13) + ' Save All</button>' +
                '<button type="button" class="btn btn-ghost btn-small" id="settingsResetBtn">' + SB.icon("refresh-cw", 13) + ' Reset</button>' +
            '</div>' +
        '</div>';

    // ---- Right panel: node cards ----
    var nodesHtml = '';
    nodes.forEach(function (n, i) {
        var portHtml = n.port
            ? '<span class="settings-node-port"><span class="settings-node-port-dot" style="background:' + n.color + ';"></span> ' + n.port + '</span>'
            : '';
        nodesHtml += '<div class="settings-node' + (n.open ? ' open' : '') + (n.danger ? ' settings-danger-zone' : '') + '" data-node="' + n.id + '">' +
            '<div class="settings-node-header">' +
                '<span class="settings-node-dot" style="color:' + n.color + ';background:' + n.color + ';"></span>' +
                '<span class="settings-node-title">' + SB.icon(n.icon, 14) + ' ' + esc(n.title) + '</span>' +
                portHtml +
                '<span class="settings-node-chevron">' + SB.icon("chevron-right", 14) + '</span>' +
            '</div>' +
            '<div class="settings-node-body">' + n.body() + '</div>' +
        '</div>';
        // Connector line between nodes (skip after last)
        if (i < nodes.length - 1 && !n.danger && !nodes[i + 1].danger) {
            nodesHtml += '<div class="settings-connector"><span class="settings-connector-arrow">\u25BC</span></div>';
        } else if (i < nodes.length - 1 && (n.danger || nodes[i + 1].danger)) {
            nodesHtml += '<div style="height:6px;"></div>';
        }
    });

    SB.$("#generationPanel").innerHTML =
        '<div class="generation-header">' +
            '<div><div class="generation-title">' + SB.icon("sliders", 18) + ' Node Configuration</div>' +
            '<div class="generation-subtitle">Click a node to expand. Primary nodes are open by default.</div></div>' +
            '<div class="pill">' + SB.icon("git-branch", 12) + ' Workflow</div>' +
        '</div>' +
        '<form id="settingsForm" class="settings-form" style="flex:1;overflow-y:auto;">' +
            '<div class="settings-nodes">' + nodesHtml + '</div>' +
            '<div class="settings-actions settings-actions--sticky">' +
                '<button type="submit" class="btn btn-primary">' + SB.icon("save", 14) + ' Save All Settings</button>' +
            '</div>' +
        '</form>';

    // ---- Wire events ----

    // Node toggle (click header to expand/collapse)
    var genPanel = SB.$("#generationPanel");
    genPanel.querySelectorAll(".settings-node-header").forEach(function (header) {
        header.addEventListener("click", function () {
            var node = header.closest(".settings-node");
            node.classList.toggle("open");
            // Update nav active state
            var nodeId = node.dataset.node;
            var navItem = SB.$("#controlPanel").querySelector('[data-nav-node="' + nodeId + '"]');
            if (navItem) navItem.classList.toggle("active", node.classList.contains("open"));
        });
    });

    // Nav click → scroll to node and toggle open
    SB.$("#controlPanel").querySelectorAll(".settings-nav-item").forEach(function (navBtn) {
        navBtn.addEventListener("click", function () {
            var nodeId = navBtn.dataset.navNode;
            var nodeEl = genPanel.querySelector('[data-node="' + nodeId + '"]');
            if (!nodeEl) return;
            // Open the node if closed
            if (!nodeEl.classList.contains("open")) {
                nodeEl.classList.add("open");
                navBtn.classList.add("active");
            }
            // Scroll into view
            nodeEl.scrollIntoView({ behavior: "smooth", block: "start" });
            // Brief highlight
            nodeEl.classList.add("settings-node--focused");
            setTimeout(function () { nodeEl.classList.remove("settings-node--focused"); }, 1200);
        });
    });

    // Save buttons (both the sticky one in the form and the left panel one)
    document.getElementById("settingsForm").addEventListener("submit", function (e) {
        e.preventDefault();
        SB._saveSettingsFromForms();
        var btns = document.querySelectorAll('[type="submit"], #settingsSaveBtn');
        btns.forEach(function (b) {
            b.classList.add("btn--saved");
            b.textContent = "Saved!";
        });
        setTimeout(function () {
            btns.forEach(function (b) {
                b.classList.remove("btn--saved");
                b.innerHTML = SB.icon("save", 14) + " Save All Settings";
            });
        }, 1200);
    });

    document.getElementById("settingsSaveBtn").addEventListener("click", function () {
        document.getElementById("settingsForm").requestSubmit();
    });

    // Test connection
    document.getElementById("settingsTestBtn").addEventListener("click", async function () {
        var btn = this;
        var result = document.getElementById("settingsTestResult");
        btn.disabled = true;
        btn.innerHTML = SB.icon("wifi", 13) + " Testing\u2026";
        result.textContent = "";
        result.className = "settings-test-result";

        var form = document.getElementById("settingsForm");
        var tempSettings = SB.loadSettings();
        var comfyInput = form.querySelector('[name="comfyUrl"]');
        var apiInput = form.querySelector('[name="apiBaseUrl"]');
        if (comfyInput) tempSettings.comfyUrl = comfyInput.value.trim();
        if (apiInput) tempSettings.apiBaseUrl = apiInput.value.trim();
        SB.saveSettings(tempSettings);

        var ok = await SB.testConnection();
        SB.setStatus(ok);

        result.textContent = ok ? "Connected" : "Failed";
        result.className = "settings-test-result " + (ok ? "settings-test--ok" : "settings-test--fail");
        btn.disabled = false;
        btn.innerHTML = SB.icon("wifi", 13) + " Test";
    });

    // Reset to defaults
    document.getElementById("settingsResetBtn").addEventListener("click", function () {
        if (!confirm("Reset all settings to defaults? This cannot be undone.")) return;
        SB.saveSettings(Object.assign({}, SB.SETTINGS_DEFAULTS));
        SB.renderSettingsPanel();
    });

    // ---- Data management buttons ----
    function clearEntities(type, label) {
        var count = SB.loadEntities(type).length;
        if (!count) { alert("No " + label + " to clear."); return; }
        if (!confirm("Delete all " + count + " " + label + "? This cannot be undone.")) return;
        SB.saveEntities(type, []);
        SB.state.activeEntity[type] = null;
        alert(count + " " + label + " deleted.");
    }

    document.getElementById("clearStylesBtn").addEventListener("click", function () { clearEntities("styles", "styles"); });
    document.getElementById("clearCharsBtn").addEventListener("click", function () { clearEntities("characters", "characters"); });
    document.getElementById("clearLocsBtn").addEventListener("click", function () { clearEntities("locations", "locations"); });
    document.getElementById("clearActsBtn").addEventListener("click", function () { clearEntities("actions", "poses"); });

    document.getElementById("clearShotsBtn").addEventListener("click", function () {
        var count = SB.state.storyboardShots.length;
        if (!count) { alert("No storyboard shots to clear."); return; }
        if (!confirm("Delete all " + count + " storyboard shots? This cannot be undone.")) return;
        SB.state.storyboardShots = [];
        SB.saveStoryboardShots([]);
        alert(count + " shots deleted.");
    });

    document.getElementById("clearAllDataBtn").addEventListener("click", function () {
        if (!confirm("This will delete ALL entities, storyboard shots, assets, and galleries.\n\nSettings will be preserved.\n\nAre you sure?")) return;
        if (!confirm("Really? This is permanent and cannot be undone.")) return;
        ["styles", "characters", "locations", "actions"].forEach(function (type) {
            SB.saveEntities(type, []);
            SB.state.activeEntity[type] = null;
        });
        SB.state.storyboardShots = [];
        SB.saveStoryboardShots([]);
        var pid = SB.getActiveProjectId();
        SB.db.remove("bw_assets_" + pid);
        ["styles", "characters", "locations", "actions"].forEach(function (type) {
            SB.db.remove("bw_gallery_" + type);
        });
        alert("All data cleared. Settings preserved.");
    });
};
