/**
 * entity-panels.js – Entity editor (left) and entity preview (right) panels.
 */
window.SB = window.SB || {};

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
        ? activeEntity.wanLoras : [{ path: "", strength: "", lowmem: false }];

    const imageRowsHtml = imageLoras.map(l => `
        <div class="lora-row image-lora-row" data-lora-row="image">
            <input type="text" data-role="lora-path" placeholder="LoRA path or name" value="${esc(l.path || "")}">
            <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength" value="${(l.strength != null && l.strength !== "") ? esc(String(l.strength)) : ""}">
            <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
        </div>
    `).join("");

    const wanRowsHtml = wanLoras.map(l => `
        <div class="lora-row wan-lora-row" data-lora-row="wan">
            <input type="text" data-role="lora-path" placeholder="WAN LoRA name or path" value="${esc(l.path || "")}">
            <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength" value="${(l.strength != null && l.strength !== "") ? esc(String(l.strength)) : ""}">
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
            </select>
        </div>` : "";

    const checkpointRowHtml = type === "styles" ? `
        <div class="entity-form-row">
            <label>Checkpoint / UNET</label>
            <input name="checkpoint" type="text" placeholder="Model filename (checkpoint or UNET)" value="${initialCheckpoint}" />
        </div>` : "";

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
                <div class="entity-form-row"><input name="name" type="text" placeholder="Name" value="${v("name")}" required /></div>
                <div class="entity-form-row"><input name="tag" type="text" placeholder="Wildcard tag" value="${v("tag")}" required /></div>
                ${modelArchRowHtml}
                ${checkpointRowHtml}
                <div class="entity-form-row"><textarea name="desc1" rows="2" placeholder="Image prompt description...">${v("desc1")}</textarea></div>
                <div class="entity-form-row"><textarea name="desc2" rows="2" placeholder="Video / motion description...">${v("desc2")}</textarea></div>
                <div class="entity-form-row">
                    <label class="icon-label">${SB.icon("image", 12)} Image LoRAs</label>
                    <div class="lora-list" data-lora-list="image">${imageRowsHtml}</div>
                    <button type="button" class="btn btn-ghost btn-small btn-icon" data-action="add-image-lora" title="Add Image LoRA">${SB.icon("plus", 13)}</button>
                </div>
                <div class="entity-form-row">
                    <label class="icon-label">${SB.icon("video", 12)} WAN LoRAs</label>
                    <div class="lora-list" data-lora-list="wan">${wanRowsHtml}</div>
                    <button type="button" class="btn btn-ghost btn-small btn-icon" data-action="add-wan-lora" title="Add WAN LoRA">${SB.icon("plus", 13)}</button>
                </div>
                <div class="entity-form-row"><textarea name="notes" rows="1" placeholder="Notes...">${v("notes")}</textarea></div>
                ${type === "characters" ? `<div class="entity-form-row">
                    <label class="icon-label">${SB.icon("body", 12)} A-Pose prompt override</label>
                    <textarea name="aPosePrompt" rows="2" placeholder="Leave blank for global default...">${activeEntity && activeEntity.aPosePrompt ? esc(activeEntity.aPosePrompt) : ""}</textarea>
                </div>` : ""}
                <div class="entity-form-row">
                    <label class="icon-label">${SB.icon("layers", 12)} Children (tags, comma-separated)</label>
                    <input name="childTags" type="text" placeholder="e.g. Profession, outfit1, mood" value="${activeEntity && activeEntity.childTags ? esc(activeEntity.childTags.join(", ")) : ""}" />
                </div>
                <div class="entity-form-row">
                    <label class="icon-label">${SB.icon("git-branch", 12)} Variants</label>
                    <div class="variant-list" id="variantList">${(function () {
                        var variants = activeEntity && activeEntity.variants ? activeEntity.variants : [];
                        if (!variants.length) return '<div class="variant-empty">No variants yet</div>';
                        return variants.map(function (vr, vi) {
                            return '<div class="variant-row" data-variant-idx="' + vi + '">' +
                                '<input type="text" data-role="variant-tag" placeholder="Tag (e.g. casual)" value="' + esc(vr.tag || "") + '" />' +
                                '<input type="text" data-role="variant-desc" placeholder="Description override" value="' + esc(vr.desc1 || "") + '" />' +
                                '<button type="button" class="lora-remove-btn" data-action="remove-variant">&times;</button>' +
                            '</div>';
                        }).join('');
                    })()}</div>
                    <button type="button" class="btn btn-ghost btn-small btn-icon" data-action="add-variant" title="Add variant">${SB.icon("plus", 13)}</button>
                </div>
                <div class="entity-form-actions">
                    <button type="submit" class="btn btn-primary btn-icon" title="${activeEntity ? "Update" : "Save"}">${SB.icon("save", 15)}</button>
                    <button type="button" class="btn btn-ghost btn-icon" data-action="clear-form" title="New">${SB.icon("plus", 15)}</button>
                    ${activeEntity ? '<button type="button" class="btn btn-danger btn-icon" data-action="delete-entity" title="Delete">' + SB.icon("trash", 15) + '</button>' : ""}
                </div>
            </form>
        </div>
        <div class="control-panel-tabs">
            <div class="control-mini-tab active" data-mini-tab="all"></div>
            <div class="control-mini-tab" data-mini-tab="recent"></div>
            <div class="control-mini-tab" data-mini-tab="export"></div>
        </div>
    `;

    const form = controlPanel.querySelector(".entity-form");
    form.addEventListener("submit", SB.handleEntityFormSubmit);

    form.querySelector('[data-action="clear-form"]').addEventListener("click", () => {
        // Use "__new__" sentinel so renderEntityEditor knows NOT to auto-select entities[0]
        SB.state.activeEntity[type] = "__new__";
        // Re-render so the button changes from "Update" to "Save" and form is blank
        SB.renderEntityEditor(type, SB.getEditorTitleForType(type), SB.getEditorSubtitleForType(type));
        SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));
    });

    const imgList = form.querySelector('[data-lora-list="image"]');
    const wanList = form.querySelector('[data-lora-list="wan"]');
    form.querySelector('[data-action="add-image-lora"]').addEventListener("click", () => SB.addImageLoraRow(imgList));
    form.querySelector('[data-action="add-wan-lora"]').addEventListener("click", () => SB.addWanLoraRow(wanList));
    imgList.querySelectorAll('[data-lora-row="image"]').forEach(row => SB.wireLoraRow(row, imgList));
    wanList.querySelectorAll('[data-lora-row="wan"]').forEach(row => SB.wireLoraRow(row, wanList));

    // Variant add/remove
    var variantList = form.querySelector("#variantList");
    form.querySelector('[data-action="add-variant"]').addEventListener("click", function () {
        var emptyMsg = variantList.querySelector(".variant-empty");
        if (emptyMsg) emptyMsg.remove();
        var idx = variantList.querySelectorAll(".variant-row").length;
        var row = document.createElement("div");
        row.className = "variant-row";
        row.dataset.variantIdx = idx;
        row.innerHTML = '<input type="text" data-role="variant-tag" placeholder="Tag (e.g. casual)" />' +
            '<input type="text" data-role="variant-desc" placeholder="Description override" />' +
            '<button type="button" class="lora-remove-btn" data-action="remove-variant">&times;</button>';
        variantList.appendChild(row);
        row.querySelector('[data-action="remove-variant"]').addEventListener("click", function () { row.remove(); });
    });
    variantList.querySelectorAll('[data-action="remove-variant"]').forEach(function (btn) {
        btn.addEventListener("click", function () { btn.closest(".variant-row").remove(); });
    });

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
    var isGenerating = gen && activeEntity && gen.entityId === activeEntity.id && gen.type === type;
    if (activeEntity) {
        const key = SB.entityKey(type, activeEntity.id);
        const stepOutputs = SB.lastStepOutputs[key] || {};
        const currentStep = SB.lastStepSelected[key] || "1";
        const steps = ["1", "2", "3"];
        const stepButtonsHtml = steps.map(s => `<button class="step-btn ${currentStep === s ? "active" : ""}" data-step="${s}">Step ${s}</button>`).join("");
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

        stepSectionHtml = `<div class="step-section"><div class="step-controls">
            <button class="btn btn-primary btn-small btn-icon" data-action="quick-preview" title="Quick generate"${isGenerating ? ' disabled' : ''}>${SB.icon("sparkles", 14)}</button>
            ${stepButtonsHtml}
            <button class="btn btn-ghost btn-small btn-icon" data-action="regenerate" title="Regenerate"${isGenerating ? ' disabled' : ''}>${SB.icon("refresh-cw", 14)}</button>
        </div>
        <div class="step-result">${resultHtml}</div></div>`;
    }

    // A-Pose panel (characters only) — rendered into standalone #aposePanel
    // Collects A-Pose images from ancestors, siblings (same-level children), and active entity
    var aposePanel = SB.$("#aposePanel");
    if (type === "characters" && activeEntity) {
        var navPath = SB._entityNavPath[type] || [];
        var allEntities = SB.loadEntities(type);
        var seenIds = {};
        var branchEntities = [];

        // 1. Add ancestor entities from the nav path
        navPath.forEach(function (id) {
            var e = allEntities.find(function (ent) { return ent.id === id; });
            if (e && !seenIds[e.id]) { branchEntities.push(e); seenIds[e.id] = true; }
        });

        // 2. Add all siblings at the current level (children of the deepest nav parent)
        var currentParentId = navPath.length ? navPath[navPath.length - 1] : null;
        var siblings = SB._getChildEntities(type, currentParentId);
        siblings.sort(function (a, b) { return a.name.localeCompare(b.name); });
        siblings.forEach(function (e) {
            if (!seenIds[e.id]) { branchEntities.push(e); seenIds[e.id] = true; }
        });

        // 3. Ensure active entity is included
        if (!seenIds[activeEntity.id]) {
            branchEntities.push(activeEntity);
            seenIds[activeEntity.id] = true;
        }

        // Build slides: only include entities that have an A-Pose, plus the
        // active entity (so the user can see "No A-Pose" and generate one).
        var slides = [];
        branchEntities.forEach(function (e) {
            var eAPose = SB._activeAPoseUrl(e);
            if (eAPose || e.id === activeEntity.id) {
                slides.push({ entity: e, url: eAPose || null, name: e.name });
            }
        });
        // Default to showing the active entity's slide
        var currentIdx = slides.findIndex(function (s) { return s.entity.id === activeEntity.id; });
        if (currentIdx < 0) currentIdx = slides.length - 1;
        SB._aposeSlideIdx = currentIdx;
        SB._aposeSlides = slides;

        var slide = slides[currentIdx];
        var hasMultiple = slides.length > 1;
        var aPoseUrl = slide ? slide.url : null;
        var slideName = slide ? slide.name : activeEntity.name;

        aposePanel.classList.add("apose-panel--visible");
        aposePanel.innerHTML =
            '<div class="apose-preview" id="aposePreview">' +
                (aPoseUrl
                    ? '<img src="' + esc(SB.resolveImageUrl(aPoseUrl)) + '" alt="A-Pose" />'
                    : '<div class="apose-empty">' + (SB.icon ? SB.icon("body", 32) : "") + '<br>No A-Pose</div>') +
            '</div>' +
            (hasMultiple ? '<div class="apose-nav">' +
                '<button class="apose-nav-btn" id="aposePrev">' + SB.icon("chevron-left", 16) + '</button>' +
                '<span class="apose-nav-label" id="aposeNavLabel">' + esc(slideName) + ' (' + (currentIdx + 1) + '/' + slides.length + ')</span>' +
                '<button class="apose-nav-btn" id="aposeNext">' + SB.icon("chevron-right", 16) + '</button>' +
            '</div>' : '<div class="apose-nav"><span class="apose-nav-label">' + esc(slideName) + '</span></div>') +
            '<div class="apose-overlay">' +
                '<div class="apose-progress" id="aposeProgress" style="display:none;">' +
                    '<div class="shot-video-progress-track"><div class="shot-video-progress-fill" id="aposeFill"></div></div>' +
                    '<span id="aposePct"></span>' +
                '</div>' +
                '<div class="apose-controls">' +
                    '<button class="btn btn-primary btn-small" id="aposeGenBtn">' + SB.icon("body", 14) + ' A-Pose</button>' +
                    '<button class="btn btn-ghost btn-small" id="refSheetGenBtn" ' + (aPoseUrl ? '' : 'disabled title="Generate an A-Pose first"') + '>' + SB.icon("grid", 14) + ' Ref</button>' +
                    '<button class="btn btn-ghost btn-small" id="trainingDataBtn">' + SB.icon("database", 14) + ' Train</button>' +
                '</div>' +
                '<span class="apose-status" id="aposeStatus"></span>' +
            '</div>' +
            SB._aposeSelectorHtml(slide ? slide.entity : activeEntity) +
            SB._refSheetStripHtml(slide ? slide.entity : activeEntity);
    } else {
        aposePanel.classList.remove("apose-panel--visible");
        aposePanel.innerHTML = "";
        SB._aposeSlides = [];
        SB._aposeSlideIdx = 0;
    }

    const generationPanel = SB.$("#generationPanel");
    generationPanel.innerHTML = `
        <div class="generation-header">
            <div><div class="generation-title">${title}</div><div class="generation-subtitle">${helperText}</div></div>
            <div class="pill">BranchingWildcard Preview</div>
        </div>
        <div class="generation-columns">
            <div class="generation-body">
                <div class="prompt-preview">${wildcardSnippet}</div>
                ${stepSectionHtml}
                <div class="gallery" id="wildcardGallery"></div>
                ${activeEntity ? `
                    <div style="font-size:0.8rem;opacity:0.9;margin-top:0.4rem;"><strong>Name:</strong> ${esc(activeEntity.name)}<br/><strong>Tag:</strong> ${esc(activeEntity.tag)}</div>
                    <div style="font-size:0.8rem;opacity:0.95;"><strong>Notes:</strong> ${activeEntity.notes ? esc(activeEntity.notes) : "—"}</div>
                    ${type !== "characters" ? '<div style="margin-top:6px;"><button class="btn btn-ghost btn-small" id="trainingDataBtn">' + SB.icon("database", 14) + ' Training Data</button></div>' : ''}
                ` : ""}
            </div>
        </div>
    `;

    if (activeEntity) {
        const quickBtn = generationPanel.querySelector('[data-action="quick-preview"]');
        quickBtn.addEventListener("click", () => SB.generateQuickImageForEntity(type, activeEntity.id, quickBtn));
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

        // A-Pose generation (characters only) — buttons are in #aposePanel
        var aposeBtn = aposePanel.querySelector("#aposeGenBtn");
        if (aposeBtn && type === "characters") {
            aposeBtn.addEventListener("click", function () {
                SB._generateAPose(activeEntity, aposeBtn);
            });
        }
        // Reference sheet generation (characters only, needs A-Pose first)
        var refSheetBtn = aposePanel.querySelector("#refSheetGenBtn");
        if (refSheetBtn && type === "characters") {
            refSheetBtn.addEventListener("click", function () {
                SB._generateRefSheet(activeEntity, refSheetBtn);
            });
        }
        // Training data batch generation — could be in aposePanel (characters) or generationPanel (others)
        var trainingBtn = aposePanel.querySelector("#trainingDataBtn") || generationPanel.querySelector("#trainingDataBtn");
        if (trainingBtn) {
            trainingBtn.addEventListener("click", function () {
                SB._showTrainingDataPanel(type, activeEntity);
            });
        }
        // Saved reference sheet — click thumbnail to expand into a modal.
        // Re-wired after each slide change since the strip is rebuilt per entity.
        function _wireRefSheetStrip() {
            var strip = aposePanel.querySelector("#aposeRefSheet");
            if (!strip) return;
            strip.addEventListener("click", function () {
                var slides = SB._aposeSlides || [];
                var s = slides[SB._aposeSlideIdx];
                var ent = s ? s.entity : activeEntity;
                SB._showRefSheetModal(ent);
            });
        }
        _wireRefSheetStrip();
        SB._wireAposePicker(aposePanel);

        // A-Pose slide navigation (prev/next through branch entities)
        var aposePrev = aposePanel.querySelector("#aposePrev");
        var aposeNext = aposePanel.querySelector("#aposeNext");
        function _updateAposeSlide(newIdx) {
            var slides = SB._aposeSlides || [];
            if (!slides.length) return;
            newIdx = ((newIdx % slides.length) + slides.length) % slides.length; // wrap around
            SB._aposeSlideIdx = newIdx;
            var s = slides[newIdx];
            var previewEl = document.getElementById("aposePreview");
            if (previewEl) {
                previewEl.innerHTML = s.url
                    ? '<img src="' + SB.escapeHtml(SB.resolveImageUrl(s.url)) + '" alt="A-Pose" />'
                    : '<div class="apose-empty">' + (SB.icon ? SB.icon("body", 32) : "") + '<br>No A-Pose</div>';
            }
            var label = document.getElementById("aposeNavLabel");
            if (label) label.textContent = s.name + ' (' + (newIdx + 1) + '/' + slides.length + ')';
            // Rebuild per-entity extras (A-Pose picker + saved ref sheet) in order
            var oldPicker = aposePanel.querySelector("#aposePicker");
            if (oldPicker) oldPicker.remove();
            var oldStrip = aposePanel.querySelector("#aposeRefSheet");
            if (oldStrip) oldStrip.remove();
            var pickerHtml = SB._aposeSelectorHtml(s.entity);
            var newStripHtml = SB._refSheetStripHtml(s.entity);
            if (pickerHtml) aposePanel.insertAdjacentHTML("beforeend", pickerHtml);
            if (newStripHtml) aposePanel.insertAdjacentHTML("beforeend", newStripHtml);
            SB._wireAposePicker(aposePanel);
            _wireRefSheetStrip();
        }
        if (aposePrev) aposePrev.addEventListener("click", function () { _updateAposeSlide(SB._aposeSlideIdx - 1); });
        if (aposeNext) aposeNext.addEventListener("click", function () { _updateAposeSlide(SB._aposeSlideIdx + 1); });
    }

    // Entity pick-card wiring is done in renderEntityEditor to avoid
    // re-wiring on every renderEntityPreview call (which caused listener leaks).
};
