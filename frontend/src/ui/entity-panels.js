/**
 * entity-panels.js – Entity editor (left) and entity preview (right) panels.
 */
window.SB = window.SB || {};

// ---- Per-arch render-profile editor (tabbed; non-style entities) ----

/** Archs (from ARCH_LABELS) not already covered by an existing profile. */
SB._profileArchOptions = function (existingArchs) {
    return Object.keys(SB.ARCH_LABELS).filter(function (a) { return existingArchs.indexOf(a) < 0; });
};

/** One image-LoRA row (path / strength / trigger) for a profile panel. */
SB._profileLoraRowHtml = function (l) {
    var esc = SB.escapeHtml;
    l = l || {};
    return '<div class="lora-row prof-lora-row" data-lora-row="prof">' +
        '<input type="text" data-role="lora-path" placeholder="LoRA path or name" value="' + esc(l.path || "") + '">' +
        '<div class="prof-lora-sub">' +
            '<input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength" value="' + ((l.strength != null && l.strength !== "") ? esc(String(l.strength)) : "") + '">' +
            '<input type="text" data-role="lora-trigger" placeholder="Trigger word" value="' + esc(l.trigger || "") + '">' +
            '<button type="button" class="lora-remove-btn" data-action="remove-prof-lora">&times;</button>' +
        '</div>' +
    '</div>';
};

/** One profile panel (desc1/desc2/loras/negative + actions). */
SB._profilePanelHtml = function (p, idx, active) {
    var esc = SB.escapeHtml;
    var loras = (Array.isArray(p.imageLoras) && p.imageLoras.length) ? p.imageLoras : [{ path: "", strength: "", trigger: "" }];
    var loraRows = loras.map(SB._profileLoraRowHtml).join("");
    return '<div class="profile-panel' + (active ? ' active' : '') + '" data-prof-panel="' + idx +
            '" data-arch="' + esc(p.arch) + '" data-default="' + (p.default ? 'true' : 'false') + '">' +
        '<textarea data-role="prof-desc1" rows="3" placeholder="Image prompt (' + esc(p.label || p.arch) + ' dialect)...">' + esc(p.desc1 || "") + '</textarea>' +
        '<button type="button" class="btn btn-ghost btn-xs" data-action="draft-desc1" title="Draft this dialect from the Canonical traits via the LLM">' + SB.icon("sparkles", 12) + ' Draft from canonical</button>' +
        '<textarea data-role="prof-desc2" rows="3" placeholder="Video / motion description...">' + esc(p.desc2 || "") + '</textarea>' +
        '<label class="icon-label">' + SB.icon("image", 12) + ' Image LoRAs <span class="entity-hint">(path / strength / trigger)</span></label>' +
        '<div class="lora-list" data-prof-lora-list>' + loraRows + '</div>' +
        '<button type="button" class="btn btn-ghost btn-small btn-icon" data-action="add-prof-lora" title="Add Image LoRA">' + SB.icon("plus", 13) + '</button>' +
        '<input type="text" data-role="prof-negative" class="prof-negative" placeholder="Negative additions (optional)" value="' + esc(p.negativeAdd || "") + '">' +
        '<div class="profile-panel-actions">' +
            '<button type="button" class="btn btn-ghost btn-xs" data-action="set-default-profile"' + (p.default ? ' disabled' : '') + '>' + (p.default ? '★ Default' : 'Set default') + '</button>' +
            '<button type="button" class="btn btn-ghost btn-xs" data-action="remove-profile">Remove</button>' +
        '</div>' +
    '</div>';
};

/**
 * Mount the tabbed profile editor into #profileEditorMount. Renders all profile
 * panels (only the active one visible) so edits to inactive tabs survive a tab
 * switch; re-renders on add-arch / set-default / remove (pulling current DOM
 * values back first). Collection happens later via _collectProfilesFromForm.
 */
SB._mountProfileEditor = function (form, entity) {
    var mount = form.querySelector("#profileEditorMount");
    if (!mount) return;

    var profiles;
    if (entity && Array.isArray(entity.profiles) && entity.profiles.length) {
        profiles = entity.profiles.map(function (p) {
            return {
                arch: p.arch, label: p.label || (SB.ARCH_LABELS[p.arch] || p.arch),
                desc1: p.desc1 || "", desc2: p.desc2 || "",
                imageLoras: Array.isArray(p.imageLoras) ? p.imageLoras : [],
                negativeAdd: p.negativeAdd || "", default: !!p.default,
            };
        });
    } else {
        profiles = [SB.makeArchProfile(SB.DEFAULT_ARCH, {
            desc1: entity ? entity.desc1 : "", desc2: entity ? entity.desc2 : "",
            imageLoras: entity ? entity.imageLoras : [],
        }, true)];
    }

    function readPanel(panel) {
        var loras = [];
        panel.querySelectorAll(".prof-lora-row").forEach(function (row) {
            loras.push({
                path: ((row.querySelector('[data-role="lora-path"]') || {}).value || ""),
                strength: (row.querySelector('[data-role="lora-strength"]') || {}).value || "",
                trigger: ((row.querySelector('[data-role="lora-trigger"]') || {}).value || ""),
            });
        });
        return {
            arch: panel.dataset.arch,
            label: SB.ARCH_LABELS[panel.dataset.arch] || panel.dataset.arch,
            default: panel.dataset.default === "true",
            desc1: (panel.querySelector('[data-role="prof-desc1"]') || {}).value || "",
            desc2: (panel.querySelector('[data-role="prof-desc2"]') || {}).value || "",
            negativeAdd: (panel.querySelector('[data-role="prof-negative"]') || {}).value || "",
            imageLoras: loras,
        };
    }
    function syncFromDom() {
        var next = [];
        mount.querySelectorAll(".profile-panel").forEach(function (panel) { next.push(readPanel(panel)); });
        if (next.length) profiles = next;
    }

    function render() {
        var archs = profiles.map(function (p) { return p.arch; });
        var activeArch = (function () {
            var t = mount.querySelector(".profile-tab.active");
            return t ? profiles[parseInt(t.dataset.profTab, 10)] : null;
        })();
        var activeIdx = 0;
        var tabsHtml = profiles.map(function (p, i) {
            return '<button type="button" class="profile-tab" data-prof-tab="' + i + '">' +
                SB.escapeHtml(p.label || p.arch) + (p.default ? ' ★' : '') + '</button>';
        }).join("");
        var addable = SB._profileArchOptions(archs);
        var addHtml = addable.length
            ? '<select class="profile-add-arch" data-action="add-arch"><option value="">＋ add model…</option>' +
                addable.map(function (a) { return '<option value="' + a + '">' + SB.escapeHtml(SB.ARCH_LABELS[a]) + '</option>'; }).join("") +
              '</select>'
            : '';
        var panelsHtml = profiles.map(function (p, i) { return SB._profilePanelHtml(p, i, i === activeIdx); }).join("");
        mount.innerHTML = '<div class="profile-tabs">' + tabsHtml + addHtml + '</div>' +
                          '<div class="profile-panels">' + panelsHtml + '</div>';
        var firstTab = mount.querySelector('.profile-tab[data-prof-tab="' + activeIdx + '"]');
        if (firstTab) firstTab.classList.add("active");
        wire();
    }

    function wire() {
        mount.querySelectorAll(".profile-tab").forEach(function (tab) {
            tab.addEventListener("click", function () {
                var i = tab.dataset.profTab;
                mount.querySelectorAll(".profile-tab").forEach(function (t) { t.classList.remove("active"); });
                tab.classList.add("active");
                mount.querySelectorAll(".profile-panel").forEach(function (pl) {
                    pl.classList.toggle("active", pl.dataset.profPanel === i);
                });
            });
        });
        var addSel = mount.querySelector('[data-action="add-arch"]');
        if (addSel) addSel.addEventListener("change", function () {
            if (!addSel.value) return;
            syncFromDom();
            profiles.push(SB.makeArchProfile(addSel.value, {}, profiles.length === 0));
            render();
        });
        mount.querySelectorAll(".profile-panel").forEach(function (panel) {
            var addLora = panel.querySelector('[data-action="add-prof-lora"]');
            if (addLora) addLora.addEventListener("click", function () {
                var list = panel.querySelector("[data-prof-lora-list]");
                var tmp = document.createElement("div");
                tmp.innerHTML = SB._profileLoraRowHtml({});
                var row = tmp.firstChild;
                list.appendChild(row);
                row.querySelector('[data-action="remove-prof-lora"]').addEventListener("click", function () { row.remove(); });
            });
            panel.querySelectorAll('[data-action="remove-prof-lora"]').forEach(function (b) {
                b.addEventListener("click", function () { b.closest(".prof-lora-row").remove(); });
            });
            var draftBtn = panel.querySelector('[data-action="draft-desc1"]');
            if (draftBtn) draftBtn.addEventListener("click", function () {
                SB._draftDescFromCanonical(form, panel, draftBtn);
            });
            var setDef = panel.querySelector('[data-action="set-default-profile"]');
            if (setDef) setDef.addEventListener("click", function () {
                syncFromDom();
                var idx = parseInt(panel.dataset.profPanel, 10);
                profiles.forEach(function (p, i) { p.default = (i === idx); });
                render();
            });
            var rem = panel.querySelector('[data-action="remove-profile"]');
            if (rem) rem.addEventListener("click", function () {
                if (profiles.length <= 1) { alert("An entity needs at least one model profile."); return; }
                syncFromDom();
                var idx = parseInt(panel.dataset.profPanel, 10);
                var wasDefault = profiles[idx] && profiles[idx].default;
                profiles.splice(idx, 1);
                if (wasDefault && profiles.length) profiles[0].default = true;
                render();
            });
        });
    }

    render();
};

/** Collect the tabbed profile editor's panels into normalized profiles. */
SB._collectProfilesFromForm = function (form) {
    var mount = form.querySelector("#profileEditorMount");
    if (!mount) return null;
    var input = [];
    mount.querySelectorAll(".profile-panel").forEach(function (panel) {
        var loras = [];
        panel.querySelectorAll(".prof-lora-row").forEach(function (row) {
            var pth = ((row.querySelector('[data-role="lora-path"]') || {}).value || "").trim();
            if (!pth) return;
            loras.push({
                path: pth,
                strength: (row.querySelector('[data-role="lora-strength"]') || {}).value || "",
                trigger: ((row.querySelector('[data-role="lora-trigger"]') || {}).value || "").trim(),
            });
        });
        input.push({
            arch: panel.dataset.arch,
            default: panel.dataset.default === "true",
            desc1: ((panel.querySelector('[data-role="prof-desc1"]') || {}).value || "").trim(),
            desc2: ((panel.querySelector('[data-role="prof-desc2"]') || {}).value || "").trim(),
            negativeAdd: ((panel.querySelector('[data-role="prof-negative"]') || {}).value || "").trim(),
            imageLoras: loras,
        });
    });
    return SB.normalizeProfiles(input);
};

/**
 * Draft a profile's desc1 from the entity's Canonical traits, in the active
 * tab's arch dialect, via the LLM (/api/draft_prompt). Fills the panel's desc1.
 */
SB._draftDescFromCanonical = async function (form, panel, btn) {
    var canonicalEl = form.querySelector('[name="canonical"]');
    var canonical = canonicalEl ? canonicalEl.value.trim() : "";
    var arch = panel.dataset.arch;
    var sys = SB.ARCH_DRAFT_PROMPTS[arch];
    if (!canonical) { alert("Fill in the Canonical traits field first — it's the source for drafting."); return; }
    if (!sys) { alert("No draft dialect configured for arch: " + arch); return; }

    var apiBase = SB.getApiBaseUrl();
    if (!apiBase) { alert("Configure the backend API URL in Settings first."); return; }
    var s = SB.loadSettings();
    var descEl = panel.querySelector('[data-role="prof-desc1"]');

    var oldLabel = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add("llm-busy");
    btn.innerHTML = SB.icon("sparkles", 12) + " Drafting…";
    try {
        var res = await fetch(apiBase + "/api/draft_prompt", {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify({
                canonical: canonical,
                system_prompt: sys,
                ollama_url: s.ollamaUrl,
                ollama_model: s.ollamaModel,
                temperature: s.ollamaTemperature,
            }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Draft failed");
        if (descEl && data.text) descEl.value = data.text;
    } catch (err) {
        console.error("[draft] error:", err);
        alert("Draft failed: " + err.message);
    } finally {
        btn.disabled = false;
        btn.classList.remove("llm-busy");
        btn.innerHTML = oldLabel;
    }
};

// ---- Entity editor (left panel) ----

SB.renderEntityEditor = function (type, title, subtitle) {
    const esc = SB.escapeHtml;
    const entities = SB.loadEntities(type);
    const activeId = SB.state.activeEntity[type];
    let activeEntity = entities.find(e => e.id === activeId) || null;
    // Only auto-select the first entity on initial load, NOT when the user
    // clicked "New" (which sets activeEntity to "__new__" to signal create mode).
    if (activeId === "__new__") {
        activeEntity = null;
        // Leave state as "__new__" so the form stays blank
    } else if (!activeEntity && entities.length) {
        activeEntity = entities[0];
        SB.state.activeEntity[type] = activeEntity.id;
    }

	const cardStripHtml = SB.buildEntityCardStrip(type, entities, activeEntity);
    const v = (field) => activeEntity ? esc(activeEntity[field] || "") : "";
    const initialEntityId = activeEntity ? esc(activeEntity.id) : "";
    const initialCheckpoint = (type === "styles" && activeEntity) ? esc(activeEntity.checkpoint || "") : "";
    const initialModelArch = (type === "styles" && activeEntity) ? (activeEntity.modelArch || "illustrious") : "illustrious";

    const imageLoras = activeEntity && Array.isArray(activeEntity.imageLoras) && activeEntity.imageLoras.length
        ? activeEntity.imageLoras : [{ path: "", strength: "" }];
    const wanLoras = activeEntity && Array.isArray(activeEntity.wanLoras) && activeEntity.wanLoras.length
        ? activeEntity.wanLoras : [{ highPath: "", lowPath: "", highStrength: "", lowStrength: "", lowmem: false }];

    const imageRowsHtml = imageLoras.map(l => `
        <div class="lora-row image-lora-row" data-lora-row="image">
            <input type="text" data-role="lora-path" placeholder="LoRA path or name" value="${esc(l.path || "")}">
            <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength" value="${(l.strength != null && l.strength !== "") ? esc(String(l.strength)) : ""}">
            <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
        </div>
    `).join("");

    const wanRowsHtml = wanLoras.map(l => `
        <div class="lora-row wan-lora-row" data-lora-row="wan">
            <input type="text" data-role="lora-path-high" placeholder="High-noise LoRA" value="${esc(l.highPath || l.path || "")}">
            <input type="number" step="0.05" min="0" max="2" data-role="lora-strength-high" placeholder="Str" value="${esc(SB._wanLoraStrengthVal(l, "high"))}">
            <input type="text" data-role="lora-path-low" placeholder="Low-noise LoRA" value="${esc(l.lowPath || "")}">
            <input type="number" step="0.05" min="0" max="2" data-role="lora-strength-low" placeholder="Str" value="${esc(SB._wanLoraStrengthVal(l, "low"))}">
            <label style="font-size:0.72rem;display:flex;align-items:center;gap:0.25rem;">
                <input type="checkbox" data-role="wan-lowmem" ${l.lowmem ? "checked" : ""}>lowmem
            </label>
            <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
        </div>
    `).join("");

    const modelArchRowHtml = type === "styles" ? `
        <div class="entity-form-row">
            <label>Image Model</label>
            <select name="modelArch" class="entity-select">
                <option value="illustrious"${initialModelArch === "illustrious" ? " selected" : ""}>Illustrious / SDXL</option>
                <option value="flux"${initialModelArch === "flux" ? " selected" : ""}>Flux.1 Dev</option>
                <option value="anima"${initialModelArch === "anima" ? " selected" : ""}>Anima (Lumina2)</option>
                <option value="z-image"${initialModelArch === "z-image" ? " selected" : ""}>Z-Image Turbo</option>
                <option value="krea2"${initialModelArch === "krea2" ? " selected" : ""}>Krea 2 (Turbo)</option>
            </select>
        </div>` : "";

    const checkpointRowHtml = type === "styles" ? `
        <div class="entity-form-row">
            <label>Checkpoint / UNET</label>
            <input name="checkpoint" type="text" placeholder="Model filename (checkpoint or UNET)" value="${initialCheckpoint}" />
        </div>` : "";

    // Prompt / profile groups. Styles keep the flat single-model form; other
    // entity types get arch-neutral Canonical traits + the per-arch tabbed
    // profile editor (mounted after innerHTML by _mountProfileEditor).
    const promptGroupsHtml = (type === "styles") ? `
                <div class="form-group">
                    <div class="form-group-label">Prompt &amp; LoRAs</div>
                    <div class="entity-form-row"><textarea name="desc1" rows="3" placeholder="Image prompt description...">${v("desc1")}</textarea></div>
                    <div class="entity-form-row"><textarea name="desc2" rows="3" placeholder="Video / motion description...">${v("desc2")}</textarea></div>
                    <label class="icon-label">${SB.icon("image", 12)} Image LoRAs</label>
                    <div class="lora-list" data-lora-list="image">${imageRowsHtml}</div>
                    <button type="button" class="btn btn-ghost btn-small btn-icon" data-action="add-image-lora" title="Add Image LoRA">${SB.icon("plus", 13)}</button>
                </div>` : `
                <div class="form-group">
                    <div class="form-group-label">Canonical traits <span class="entity-hint">· arch-neutral, drives drafting</span></div>
                    <textarea name="canonical" rows="4" placeholder="Shared facts, e.g. silver hair, blue eyes, scar on left cheek">${v("canonical")}</textarea>
                </div>
                <div class="form-group form-group--accent">
                    <div class="form-group-label">Render profiles</div>
                    <div class="profile-editor" id="profileEditorMount"></div>
                </div>`;

    const controlPanel = SB.$("#controlPanel");
    controlPanel.innerHTML = `
        <div class="panel-header">
            <div class="panel-title">${title}</div>
            <div class="panel-subtitle">${subtitle}</div>
        </div>
        <div class="panel-body">
            ${cardStripHtml}
            <div class="entity-import-export">
                <button class="btn btn-ghost btn-small" data-action="import-entities" title="Import from wildcard string">${SB.icon("upload", 13)} Import</button>
                <button class="btn btn-ghost btn-small" data-action="export-entities" title="Export as wildcard string">${SB.icon("download", 13)} Export</button>
                <button class="btn btn-ghost btn-small" data-action="import-loras" title="Bulk import LoRAs by tag">${SB.icon("upload", 13)} LoRAs</button>
            </div>
            <form class="entity-form" data-entity-type="${type}">
                <input type="hidden" name="entityId" value="${initialEntityId}">
                <input type="hidden" name="parentId" value="${activeEntity && activeEntity.parentId ? esc(activeEntity.parentId) : (SB._entityParentId[type] || "")}">

                <div class="form-group">
                    <div class="form-group-label">Identity</div>
                    <div class="entity-form-row entity-form-row-inline">
                        <input name="name" type="text" placeholder="Name" value="${v("name")}" required style="flex:2" />
                        <input name="tag" type="text" placeholder="Wildcard tag" value="${v("tag")}" required style="flex:1" />
                    </div>
                    ${modelArchRowHtml}
                    ${checkpointRowHtml}
                    <div class="entity-form-row"><input name="childTags" type="text" placeholder="Children (tags, comma-separated)" value="${activeEntity && activeEntity.childTags ? esc(activeEntity.childTags.join(", ")) : ""}" /></div>
                    <div class="entity-form-row"><textarea name="notes" rows="2" placeholder="Notes...">${v("notes")}</textarea></div>
                </div>

                ${promptGroupsHtml}

                <div class="form-group form-collapsible" data-collapsed="true">
                    <button type="button" class="form-group-label form-collapsible-header" data-action="toggle-collapse">
                        <span>${SB.icon("video", 12)} Video — WAN LoRAs</span>
                        <span class="form-collapse-chev">${SB.icon("chevron-right", 14)}</span>
                    </button>
                    <div class="form-collapsible-body">
                        <div class="lora-list" data-lora-list="wan">${wanRowsHtml}</div>
                        <button type="button" class="btn btn-ghost btn-small btn-icon" data-action="add-wan-lora" title="Add WAN LoRA">${SB.icon("plus", 13)}</button>
                    </div>
                </div>

                <div class="entity-form-actions">
                    <button type="submit" class="btn btn-primary btn-icon" title="${activeEntity ? "Update" : "Save"}">${SB.icon("save", 15)}</button>
                    ${activeEntity ? '<button type="button" class="btn btn-ghost btn-small" data-action="clone-entity" title="Duplicate this entity">' + SB.icon("copy", 14) + ' Clone</button>' : ""}
                    ${activeEntity ? '<button type="button" class="btn btn-danger btn-icon" data-action="delete-entity" title="Delete">' + SB.icon("trash", 15) + '</button>' : ""}
                </div>
            </form>
        </div>
    `;

    const form = controlPanel.querySelector(".entity-form");
    form.addEventListener("submit", SB.handleEntityFormSubmit);

    // Collapsible group headers (Video) toggle their group.
    form.querySelectorAll('[data-action="toggle-collapse"]').forEach(function (hdr) {
        hdr.addEventListener("click", function () {
            var grp = hdr.closest(".form-collapsible");
            if (grp) grp.dataset.collapsed = grp.dataset.collapsed === "true" ? "false" : "true";
        });
    });

    // Clone — duplicate the active entity into a new one (fresh id + outputs).
    const cloneBtn = form.querySelector('[data-action="clone-entity"]');
    if (cloneBtn && activeEntity) cloneBtn.addEventListener("click", () => {
        var src = SB.loadEntities(type).find(e => e.id === activeEntity.id);
        if (!src) return;
        var copy = JSON.parse(JSON.stringify(src));
        copy.id = `${type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        copy.name = (src.name || "Untitled") + " copy";
        copy.createdAt = Date.now();
        delete copy.updatedAt;
        delete copy.media;                       // start with fresh A-Poses/refs
        if (Array.isArray(copy.profiles)) copy.profiles.forEach(p => { p.id = SB._profileUid(); });
        SB.addEntity(type, copy);
        SB.state.activeEntity[type] = copy.id;
        SB.renderEntityEditor(type, SB.getEditorTitleForType(type), SB.getEditorSubtitleForType(type));
        SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));
        if (SB.renderNav) SB.renderNav();
    });

    const imgList = form.querySelector('[data-lora-list="image"]');
    const wanList = form.querySelector('[data-lora-list="wan"]');
    const addImgBtn = form.querySelector('[data-action="add-image-lora"]');
    if (addImgBtn && imgList) addImgBtn.addEventListener("click", () => SB.addImageLoraRow(imgList));
    form.querySelector('[data-action="add-wan-lora"]').addEventListener("click", () => SB.addWanLoraRow(wanList));
    if (imgList) imgList.querySelectorAll('[data-lora-row="image"]').forEach(row => SB.wireLoraRow(row, imgList));
    wanList.querySelectorAll('[data-lora-row="wan"]').forEach(row => SB.wireLoraRow(row, wanList));

    // Non-style entities use the per-arch tabbed profile editor.
    if (type !== "styles") SB._mountProfileEditor(form, activeEntity);

    const deleteBtn = form.querySelector('[data-action="delete-entity"]');
    if (deleteBtn && activeEntity) {
        deleteBtn.addEventListener("click", () => {
            if (!confirm(`Delete "${activeEntity.name}"? This cannot be undone.`)) return;
            SB.deleteEntity(type, activeEntity.id);
            try { SB.db.remove("bw_gallery_" + type); } catch (e) { console.warn("Failed to clear gallery", e); }
            SB.state.activeEntity[type] = null;
            SB.renderEntityEditor(type, SB.getEditorTitleForType(type), SB.getEditorSubtitleForType(type));
            SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));
        });
    }

    // Wire import/export buttons
    var importBtn = controlPanel.querySelector('[data-action="import-entities"]');
    var exportBtn = controlPanel.querySelector('[data-action="export-entities"]');
    if (importBtn) importBtn.addEventListener("click", function () { SB._showImportDialog(type); });
    if (exportBtn) exportBtn.addEventListener("click", function () { SB._showExportDialog(type); });
    var loraImportBtn = controlPanel.querySelector('[data-action="import-loras"]');
    if (loraImportBtn) loraImportBtn.addEventListener("click", function () { SB._showLoraImportDialog(type); });

    // ---- Wire entity pick-card clicks (kept here, NOT in renderEntityPreview, to avoid listener leaks) ----

    function _buildEntityChildCard(e) {
        var latestAsset = SB.assets.query({ entityId: e.id, type: "image" })[0];
        var latest = latestAsset ? latestAsset.url : null;
        var thumbHtml = latest
            ? '<div class="pick-thumb"><img src="' + esc(SB.resolveThumbUrl(latest)) + '" alt="" loading="lazy" /></div>'
            : '<div class="pick-thumb pick-thumb--empty">' + esc((e.tag || "").slice(0, 2).toUpperCase()) + '</div>';
        var childCount = SB._countChildren(type, e.id);
        var childBadge = childCount ? '<span class="pick-child-badge">' + childCount + '</span>' : '';
        return '<button class="pick-card pick-card--child entity-pick-card" data-entity-id="' + e.id + '">' +
            thumbHtml + childBadge +
            '<div class="pick-label">' + esc(e.tag) + '</div>' +
        '</button>';
    }

    function _handleEntityPickCard(card) {
        var eid = card.dataset.entityId;
        var _entity = entities.find(function (e) { return e.id === eid; });

        // Toggle active in the card's own strip
        var immediateStrip = card.closest(".pick-strip");
        if (immediateStrip) immediateStrip.querySelectorAll(".pick-card").forEach(function (c) { c.classList.remove("pick-card--active"); });
        card.classList.add("pick-card--active");

        // Determine depth of this card
        var depth = 0;
        var depthEl = card.closest("[data-children-depth]");
        if (depthEl) depth = parseInt(depthEl.dataset.childrenDepth, 10) || 0;

        // Update nav path
        var entity = entities.find(function (e) { return e.id === eid; });
        var navPath = (SB._entityNavPath[type] || []).slice(0, depth);

        // Manage inline children container
        var childContainer = controlPanel.querySelector('[data-entity-children-for="' + type + '"]');
        if (childContainer) {
            var existingLevels = childContainer.querySelectorAll("[data-children-depth]");
            existingLevels.forEach(function (lvl) {
                var lvlDepth = parseInt(lvl.dataset.childrenDepth, 10) || 0;
                if (lvlDepth > depth) lvl.remove();
            });

            if (entity && entity.childTags && entity.childTags.length) {
                navPath.push(eid);
                var newDepth = depth + 1;
                var childCards = entity.childTags.map(function (ct) {
                    var child = entities.find(function (e) { return (e.tag || "").trim() === ct; });
                    if (!child) return '';
                    return _buildEntityChildCard(child);
                }).join('');
                var levelDiv = document.createElement("div");
                levelDiv.dataset.childrenDepth = newDepth;
                levelDiv.className = "pick-children-level";
                levelDiv.innerHTML = '<div class="pick-children-label">Children of ' + esc(entity.tag) + ' <span class="pick-children-hint">(or leave on parent for random)</span></div>' +
                    '<div class="pick-strip pick-strip--3col">' + childCards + '</div>';
                childContainer.appendChild(levelDiv);
                childContainer.style.display = "";
                levelDiv.querySelectorAll(".entity-pick-card").forEach(function (cc) {
                    cc.addEventListener("click", function () { _handleEntityPickCard(cc); });
                });
            }

            if (!childContainer.querySelector("[data-children-depth]")) {
                childContainer.style.display = "none";
                childContainer.innerHTML = "";
            }
        }

        SB._entityNavPath[type] = navPath;

        // Update form + preview (no full re-render of editor — avoids re-wiring)
        SB.state.activeEntity[type] = eid;
        SB._updateEntityForm(type, eid);
        SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));

        // When children are shown, partially collapse the parent strip so
        // the child level is visible without excessive scrolling.
        var rootStrip = controlPanel.querySelector('[data-entity-cards="' + type + '"]');
        if (rootStrip) {
            if (entity && entity.childTags && entity.childTags.length) {
                // Collapse parent strip to 1 row when drilling into children
                rootStrip.classList.add("pick-strip--collapsed", "pick-strip--parent-collapsed");
            } else if (depth === 0) {
                // Clicked a leaf at root level — restore normal collapse state
                rootStrip.classList.remove("pick-strip--parent-collapsed");
            }
        }
    }

    controlPanel.querySelectorAll(".entity-pick-card").forEach(function (btn) {
        btn.addEventListener("click", function () { _handleEntityPickCard(btn); });
    });

    // Restore navigation state: re-expand inline children along the saved
    // nav path so the active entity's card is visible and highlighted.
    (function _restoreNavPath() {
        var savedNavPath = (SB._entityNavPath[type] || []).slice();
        if (!savedNavPath.length) return;

        var childContainer = controlPanel.querySelector('[data-entity-children-for="' + type + '"]');
        if (!childContainer) return;

        var restoredLevels = 0;

        // Walk each ancestor, expand its children inline
        savedNavPath.forEach(function (ancestorId, idx) {
            var ancestor = entities.find(function (e) { return e.id === ancestorId; });
            if (!ancestor || !ancestor.childTags || !ancestor.childTags.length) return;

            // Mark the ancestor card active in its strip
            var ancestorCard = controlPanel.querySelector('.entity-pick-card[data-entity-id="' + ancestorId + '"]');
            if (ancestorCard) {
                var strip = ancestorCard.closest(".pick-strip");
                if (strip) strip.querySelectorAll(".pick-card").forEach(function (c) { c.classList.remove("pick-card--active"); });
                ancestorCard.classList.add("pick-card--active");
            }

            // Build child level
            var depth = idx + 1;
            var childCards = ancestor.childTags.map(function (ct) {
                var child = entities.find(function (e) { return (e.tag || "").trim() === ct; });
                return child ? _buildEntityChildCard(child) : '';
            }).join('');
            var levelDiv = document.createElement("div");
            levelDiv.dataset.childrenDepth = depth;
            levelDiv.className = "pick-children-level";
            levelDiv.innerHTML = '<div class="pick-children-label">Children of ' + esc(ancestor.tag) + ' <span class="pick-children-hint">(or leave on parent for random)</span></div>' +
                '<div class="pick-strip pick-strip--3col">' + childCards + '</div>';
            childContainer.appendChild(levelDiv);
            childContainer.style.display = "";
            levelDiv.querySelectorAll(".entity-pick-card").forEach(function (cc) {
                cc.addEventListener("click", function () { _handleEntityPickCard(cc); });
            });
            restoredLevels++;
        });

        if (!restoredLevels) return;

        // Highlight the active entity card (could be at any depth)
        if (activeEntity) {
            var activeCard = controlPanel.querySelector('.entity-pick-card[data-entity-id="' + activeEntity.id + '"]');
            if (activeCard) {
                var strip = activeCard.closest(".pick-strip");
                if (strip) strip.querySelectorAll(".pick-card").forEach(function (c) { c.classList.remove("pick-card--active"); });
                activeCard.classList.add("pick-card--active");
            }
        }

        // Collapse root strip since we have children showing
        var rootStrip = controlPanel.querySelector('[data-entity-cards="' + type + '"]');
        if (rootStrip) rootStrip.classList.add("pick-strip--collapsed", "pick-strip--parent-collapsed");
    })();

    // Entity card search
    controlPanel.querySelectorAll('.entity-card-search').forEach(function (input) {
        var stripEl = controlPanel.querySelector('[data-entity-cards="' + type + '"]');
        var moreBtn = controlPanel.querySelector('[data-expand-for="entity-' + type + '"]');
        if (!stripEl) return;
        input.addEventListener("input", function () {
            var q = input.value.toLowerCase().trim();
            if (q) {
                stripEl.classList.remove("pick-strip--collapsed");
                if (moreBtn) moreBtn.style.display = "none";
            } else {
                var total = stripEl.querySelectorAll(".entity-pick-card").length;
                if (total > 6) {
                    stripEl.classList.add("pick-strip--collapsed");
                    if (moreBtn) { moreBtn.style.display = ""; moreBtn.textContent = "Show all (" + total + ")"; }
                }
            }
            stripEl.querySelectorAll(".entity-pick-card").forEach(function (card) {
                var label = (card.querySelector(".pick-label") || {}).textContent || "";
                var ttl = card.title || "";
                var match = !q || label.toLowerCase().indexOf(q) !== -1 || ttl.toLowerCase().indexOf(q) !== -1;
                card.style.display = match ? "" : "none";
            });
        });
    });

    // Entity show-more toggle
    controlPanel.querySelectorAll('.pick-show-more').forEach(function (btn) {
        var forKey = btn.dataset.expandFor;
        if (!forKey || !forKey.startsWith("entity-")) return;
        var stripEl = controlPanel.querySelector('[data-entity-cards="' + type + '"]');
        if (!stripEl) return;
        var expanded = false;
        btn.addEventListener("click", function () {
            expanded = !expanded;
            if (expanded) {
                stripEl.classList.remove("pick-strip--collapsed");
                btn.textContent = "Show less";
            } else {
                stripEl.classList.add("pick-strip--collapsed");
                btn.textContent = "Show all (" + stripEl.querySelectorAll(".entity-pick-card").length + ")";
            }
            // Collapse children selectors when toggling the parent strip
            var childContainer = controlPanel.querySelector('[data-entity-children-for="' + type + '"]');
            if (childContainer) {
                childContainer.style.display = "none";
                childContainer.innerHTML = "";
            }
            stripEl.classList.remove("pick-strip--parent-collapsed");
        });
    });

};

// ---- Entity preview (right panel) ----

SB.renderEntityPreview = function (type, title) {
    const esc = SB.escapeHtml;
    const entities = SB.loadEntities(type);
    const activeId = SB.state.activeEntity[type];
    const activeEntity = (activeId === "__new__") ? null : (entities.find(e => e.id === activeId) || entities[0] || null);

    if (activeEntity && !SB.state.activeEntity[type]) SB.state.activeEntity[type] = activeEntity.id;

    // If a generation is running for a DIFFERENT entity (or different type),
    // show floating mini-preview so the user can still see progress.
    // If the overlay is in "done" state, leave it visible until user dismisses.
    var gen = SB._activeEntityGen;
    var overlayEl = document.getElementById("miniPreviewOverlay");
    var isDone = overlayEl && overlayEl.classList.contains("mini-preview-overlay--done");
    if (gen && (!activeEntity || gen.entityId !== activeEntity.id || gen.type !== type)) {
        SB._showMiniPreview();
    } else if (!isDone) {
        SB._hideMiniPreview();
    }

    const wildcardSnippet = activeEntity
        ? SB.buildWildcardPreviewSnippet(activeEntity, type)
        : "// Create an entry on the left to preview how it will look as mapping + LoRAs.";
    const helperText = activeEntity
        ? `Preview of the currently selected ${type.slice(0, -1)} and quick-image generator for it.`
        : `No ${type} selected yet. Once you save one, it will appear here as a card.`;

    let stepSectionHtml = "";
    // Only the quick-gen inline preview — NOT showcase / ref / views jobs, which
    // run in the char-ref panel and have their own progress UI. Without this, a
    // showcase frame leaks into the quick-gen preview area on mini-preview return.
    var isGenerating = gen && activeEntity && gen.entityId === activeEntity.id && gen.type === type && !SB._charRefMode;
    if (activeEntity) {
        const key = SB.entityKey(type, activeEntity.id);
        const stepOutputs = SB.lastStepOutputs[key] || {};
        const currentStep = "1";
        const images = stepOutputs[currentStep] || [];

        var resultHtml;
        if (isGenerating) {
            // Restore live inline preview if generation is active for this entity
            resultHtml =
                '<div class="inline-preview">' +
                    '<div class="inline-preview-header">' +
                        '<span>Generating</span>' +
                        '<span class="inline-preview-pct" id="inlinePreviewPct">' + (gen.percent || 0) + '%</span>' +
                    '</div>' +
                    '<div class="inline-preview-bar-track">' +
                        '<div class="inline-preview-bar-fill" id="inlinePreviewBar" style="width:' + (gen.percent || 0) + '%"></div>' +
                    '</div>' +
                    '<div class="inline-preview-img-wrap">' +
                        '<img id="inlinePreviewImg" src="' + (gen.previewUrl || '') + '" alt="latent preview" />' +
                    '</div>' +
                '</div>';
        } else if (images.length) {
            resultHtml = `<div class="step-main-grid">${images.map(url => `<div class="step-main-thumb"><img src="${SB.resolveImageUrl(url)}" loading="lazy" alt="step ${currentStep} preview"></div>`).join("")}</div>`;
        } else {
            resultHtml = '<div class="step-empty">No preview for this step yet. Click "Quick image" to generate.</div>';
        }

        var _orient = SB._quickGenOrientation || "portrait";
        stepSectionHtml = `<div class="step-section"><div class="step-controls">
            <button class="btn btn-primary btn-small btn-icon" data-action="quick-preview" title="Quick generate"${isGenerating ? ' disabled' : ''}>${SB.icon("sparkles", 14)}</button>
            <button class="btn btn-ghost btn-small btn-icon" data-action="quick-orient" title="Orientation: ${_orient} (click to change)">${SB._orientGlyph(_orient)}</button>
            <button class="btn btn-ghost btn-small btn-icon" data-action="regenerate" title="Regenerate"${isGenerating ? ' disabled' : ''}>${SB.icon("refresh-cw", 14)}</button>
        </div>
        <div class="step-result">${resultHtml}</div></div>`;
    }

    // Char-ref panel (characters only): a persistent 3-tab shell
    // (Showcase / Ref Sheet / Training) rendered into #charRefPanel. The active
    // tab's content is rendered into #charRefContent below (see wiring).
    var charRefPanel = SB.$("#charRefPanel");
    if (type === "characters" && activeEntity) {
        // Reset the mode when switching characters; default to Showcase.
        if (SB._charRefLastEntityId !== activeEntity.id) SB._charRefMode = null;
        SB._charRefLastEntityId = activeEntity.id;
        var _CR_TABS = { showcase: 1, refsheet: 1, training: 1 };
        if (!_CR_TABS[SB._charRefMode]) SB._charRefMode = "showcase";
        var _crTab = SB._charRefMode;
        function _crTabBtn(id, label, ic) {
            return '<button type="button" class="char-ref-tab' + (_crTab === id ? ' char-ref-tab--active' : '') +
                '" data-tab="' + id + '">' + (SB.icon ? SB.icon(ic, 13) : '') + ' ' + label + '</button>';
        }
        charRefPanel.classList.add("char-ref-panel--visible");
        charRefPanel.innerHTML =
            '<div class="char-ref-tabs">' +
                _crTabBtn("showcase", "Showcase", "video") +
                _crTabBtn("refsheet", "Ref Sheet", "grid") +
                _crTabBtn("training", "Training", "database") +
            '</div>' +
            '<div class="char-ref-content" id="charRefContent"></div>';
    } else {
        charRefPanel.classList.remove("char-ref-panel--visible");
        charRefPanel.innerHTML = "";
        SB._charRefMode = null;   // leave the inline view when no character panel
    }

    const generationPanel = SB.$("#generationPanel");
    generationPanel.innerHTML = `
        <div class="generation-header">
            <div><div class="generation-title">${title}</div><div class="generation-subtitle">${helperText}</div></div>
            <div class="pill">BranchingWildcard Preview</div>
        </div>
        <div class="generation-columns">
            <div class="generation-body gen-col-main">
                ${stepSectionHtml}
                ${activeEntity ? `
                    <div style="font-size:0.8rem;opacity:0.9;margin-top:0.4rem;"><strong>Name:</strong> ${esc(activeEntity.name)}<br/><strong>Tag:</strong> ${esc(activeEntity.tag)}</div>
                    <div style="font-size:0.8rem;opacity:0.95;"><strong>Notes:</strong> ${activeEntity.notes ? esc(activeEntity.notes) : "—"}</div>
                    ${type !== "characters" ? '<div style="margin-top:6px;"><button class="btn btn-ghost btn-small" id="trainingDataBtn">' + SB.icon("database", 14) + ' Training Data</button></div>' : ''}
                ` : ""}
            </div>
            <div class="generation-body gen-col-mapping">
                <div class="gen-col-mapping-label">Mapping for current quick gen</div>
                <div class="prompt-preview">${wildcardSnippet}</div>
            </div>
        </div>
        <div class="gallery generation-gallery-row" id="wildcardGallery"></div>
    `;

    if (activeEntity) {
        const quickBtn = generationPanel.querySelector('[data-action="quick-preview"]');
        quickBtn.addEventListener("click", () => SB.generateQuickImageForEntity(type, activeEntity.id, quickBtn));
        const orientBtn = generationPanel.querySelector('[data-action="quick-orient"]');
        if (orientBtn) orientBtn.addEventListener("click", function () {
            var order = ["portrait", "landscape", "square"];
            var cur = SB._quickGenOrientation || "portrait";
            var next = order[(order.indexOf(cur) + 1) % order.length];
            SB._quickGenOrientation = next;
            orientBtn.textContent = SB._orientGlyph(next);
            orientBtn.title = "Orientation: " + next + " (click to change)";
        });
        const key = SB.entityKey(type, activeEntity.id);
        generationPanel.querySelectorAll(".step-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                var step = parseInt(btn.dataset.step, 10) || 1;
                var stepOuts = SB.lastStepOutputs[key] || {};
                if (step > 1 && (!stepOuts[String(step)] || !stepOuts[String(step)].length)) {
                    // Auto-generate all steps up to the target
                    SB.generateEntityStepChain(type, activeEntity.id, step, quickBtn);
                } else {
                    // Just switch view to that step
                    SB.lastStepSelected[key] = String(step);
                    SB.renderEntityPreview(type, title);
                }
            });
        });
        const regenBtn = generationPanel.querySelector('[data-action="regenerate"]');
        if (regenBtn) regenBtn.addEventListener("click", () => {
            var currentStep = parseInt(SB.lastStepSelected[key] || "1", 10);
            // Clear outputs for current step and above so chain re-generates
            var stepOuts = SB.lastStepOutputs[key] || {};
            for (var s = currentStep; s <= 3; s++) delete stepOuts[String(s)];
            SB.generateEntityStepChain(type, activeEntity.id, currentStep, regenBtn, true);
        });
        SB.renderEntityGallery(type, activeEntity.id);

        // ---- Char-ref tabs (characters): switch + render the active tab into
        // #charRefContent. The shell (tab bar + content div) is built above. ----
        var charRefContent = charRefPanel.querySelector("#charRefContent");
        charRefPanel.querySelectorAll(".char-ref-tab").forEach(function (tabBtn) {
            tabBtn.addEventListener("click", function () {
                SB._charRefMode = tabBtn.dataset.tab;
                SB.renderEntityPreview(type, title);
            });
        });
        if (charRefContent && type === "characters") {
            if (SB._charRefMode === "refsheet") {
                SB._renderCharRefSheetView(charRefContent, activeEntity, "refsheet");
            } else if (SB._charRefMode === "training") {
                if (SB._renderTrainingInline) SB._renderTrainingInline(charRefContent, type, activeEntity);
            } else {
                // showcase (default tab)
                if (SB.showcaseUI && SB.showcaseUI.renderInto) SB.showcaseUI.renderInto(charRefContent, activeEntity);
            }
            // Keep a running showcase's preview visible (inline here, or the
            // floating mini-preview when another tab/feature is showing).
            if (SB.showcaseUI && SB.showcaseUI.syncMiniPreview) SB.showcaseUI.syncMiniPreview();
        }

        // Training data batch generation for NON-character entities (button lives
        // in the generation panel; characters use the Training tab above).
        var trainingBtn = generationPanel.querySelector("#trainingDataBtn");
        if (trainingBtn) {
            trainingBtn.addEventListener("click", function () {
                SB._showTrainingDataPanel(type, activeEntity);
            });
        }
    }

    // Entity pick-card wiring is done in renderEntityEditor to avoid
    // re-wiring on every renderEntityPreview call (which caused listener leaks).
};
