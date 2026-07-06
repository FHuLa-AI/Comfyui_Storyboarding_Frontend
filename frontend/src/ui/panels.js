/**
 * panels.js – Shared helpers: titles, card strips, hierarchy navigation, form updates.
 */
window.SB = window.SB || {};

// ---- Helpers ----

SB.getEditorTitleForType = function (type) {
    return { styles: "Styles Library", characters: "Characters", locations: "Locations", actions: "Actions" }[type] || "Wildcards";
};
SB.getEditorSubtitleForType = function (type) {
    return {
        styles: "Define look & feel as wildcard blocks with image + WAN LoRAs.",
        characters: "Character entries with prompt fragments and LoRA stacks.",
        locations: "Locations / sets with camera prompts and LoRAs.",
        actions: "Motion / camera actions with optional LoRAs.",
    }[type] || "";
};
SB.getPreviewTitleForType = function (type) {
    return { styles: "Style Wildcards", characters: "Character Wildcards", locations: "Location Wildcards", actions: "Action Wildcards" }[type] || "Wildcards";
};
SB.buildEntityCardStrip = function (type, entities, activeEntity) {
    const esc = SB.escapeHtml;

    // Always show root-level entities (those not referenced as a child by
    // any other entity).  Drill-down into children is handled inline by
    // _handleEntityPickCard in entity-panels.js — buildEntityCardStrip
    // should never filter to a sub-branch.
    var allChildTags = {};
    entities.forEach(function (e) {
        if (e.childTags && e.childTags.length) {
            e.childTags.forEach(function (t) { allChildTags[t] = true; });
        }
    });
    var levelEntities = entities.filter(function (e) { return !allChildTags[e.tag]; });

    // If the active entity is a child (not root), figure out its root ancestor
    // so we can highlight that ancestor card in the root strip.
    var navPath = SB._entityNavPath[type] || [];
    var rootAncestorId = navPath.length ? navPath[0] : null;

    // "Add new" card is always first
    var addNewCard = `<button class="pick-card entity-pick-card entity-pick-card--new" data-entity-id="__new__">
        <div class="pick-thumb pick-thumb--empty">${SB.icon("plus", 20)}</div>
        <div class="pick-label">New</div>
    </button>`;

    // Alphabetical sort (stable order — no reordering on selection)
    var sorted = levelEntities.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });

    var entityCards = sorted.map(e => {
        const latestAsset = SB.assets.query({ entityId: e.id, type: "image" })[0];
        const latest = latestAsset ? latestAsset.url : null;
        const childCount = SB._countChildren(type, e.id);
        const thumbHtml = latest
            ? `<div class="pick-thumb"><img src="${esc(SB.resolveThumbUrl(latest))}" alt="" loading="lazy" /></div>`
            : `<div class="pick-thumb pick-thumb--empty">${esc((e.tag || "").slice(0, 2).toUpperCase())}</div>`;
        const childBadge = childCount
            ? `<span class="pick-child-badge">${childCount}</span>`
            : "";

        // Mark active if: direct match, OR this is the root ancestor of the
        // currently drilled-into child entity.
        const isActive = activeEntity && (e.id === activeEntity.id || e.id === rootAncestorId);

        return `<button class="pick-card entity-pick-card ${isActive ? "pick-card--active" : ""}" data-entity-id="${e.id}">
            ${thumbHtml}${childBadge}
            <div class="pick-label">${esc(e.tag)}</div>
        </button>`;
    }).join("");

    // +1 for the "Add new" card in threshold counts
    var totalCards = sorted.length + 1;
    var needsSearch = totalCards > 3;
    var needsMore = totalCards > 6; // more than 2 rows of 3

    return (needsSearch ? `<input type="text" class="pick-search entity-card-search" data-search-for="entity-${type}" placeholder="Search ${type}..." />` : '') +
        `<div class="pick-strip pick-strip--3col${needsMore ? ' pick-strip--collapsed' : ''}" data-entity-cards="${type}" data-children-depth="0">
            ${addNewCard}${entityCards}
        </div>` +
        (needsMore ? `<button type="button" class="pick-show-more pick-show-more--visible" data-expand-for="entity-${type}">Show all (${totalCards})</button>` : '') +
        `<div class="pick-children-container" data-entity-children-for="${type}" style="display:none;"></div>`;
};

// ---- Entity hierarchy navigation state ----
// Tracks the navigation path the user drilled through, per entity type.
// Each entry is a parent entity ID. E.g. ["charId", "professionId"] means
// root → charId's children → professionId's children.
SB._entityNavPath = SB._entityNavPath || {};

// Compat getter: returns the deepest parent ID (last in the nav path), or null.
Object.defineProperty(SB, '_entityParentId', {
    get: function () {
        var proxy = {};
        var types = ["styles", "characters", "locations", "actions"];
        types.forEach(function (t) {
            Object.defineProperty(proxy, t, {
                get: function () {
                    var path = SB._entityNavPath[t] || [];
                    return path.length ? path[path.length - 1] : null;
                },
                set: function (val) {
                    // Legacy single-value set: reset path to just this value
                    if (val) {
                        SB._entityNavPath[t] = [val];
                    } else {
                        SB._entityNavPath[t] = [];
                    }
                }
            });
        });
        return proxy;
    }
});

SB._getChildEntities = function (type, parentId) {
    var all = SB.loadEntities(type);
    if (!parentId) {
        // Root: entities not referenced as children by anyone
        var allChildTags = {};
        all.forEach(function (e) {
            if (e.childTags && e.childTags.length) {
                e.childTags.forEach(function (t) { allChildTags[t] = true; });
            }
        });
        return all.filter(function (e) { return !allChildTags[e.tag]; });
    }
    var parent = all.find(function (e) { return e.id === parentId; });
    if (!parent || !parent.childTags || !parent.childTags.length) return [];
    return all.filter(function (e) { return parent.childTags.indexOf(e.tag) >= 0; });
};

SB._countChildren = function (type, entityId) {
    var all = SB.loadEntities(type);
    var entity = all.find(function (e) { return e.id === entityId; });
    return (entity && entity.childTags) ? entity.childTags.length : 0;
};

SB._getEntityBreadcrumb = function (type) {
    // Build breadcrumb directly from the navigation path — no ambiguous walk-up
    var navPath = SB._entityNavPath[type] || [];
    if (!navPath.length) return [];
    var all = SB.loadEntities(type);
    return navPath.map(function (id) {
        var entity = all.find(function (e) { return e.id === id; });
        return entity ? { id: entity.id, name: entity.name, tag: entity.tag } : null;
    }).filter(Boolean);
};

// ---- Lightweight form update (no full re-render) ----
SB._updateEntityForm = function (type, entityId) {
    var entities = SB.loadEntities(type);
    var entity = (entityId && entityId !== "__new__") ? entities.find(function (e) { return e.id === entityId; }) : null;
    var controlPanel = SB.$("#controlPanel");
    var form = controlPanel.querySelector('.entity-form[data-entity-type="' + type + '"]');
    if (!form) return;

    form.elements.entityId.value = entity ? entity.id : "";
    form.elements.name.value = entity ? (entity.name || "") : "";
    form.elements.tag.value = entity ? (entity.tag || "") : "";
    if (form.elements.checkpoint) form.elements.checkpoint.value = entity ? (entity.checkpoint || "") : "";
    if (form.elements.modelArch) form.elements.modelArch.value = entity ? (entity.modelArch || "illustrious") : "illustrious";
    // desc1/desc2 are flat only for styles; non-styles edit them via the profile tabs.
    if (form.elements.desc1) form.elements.desc1.value = entity ? (entity.desc1 || "") : "";
    if (form.elements.desc2) form.elements.desc2.value = entity ? (entity.desc2 || "") : "";
    if (form.elements.canonical) form.elements.canonical.value = entity ? (entity.canonical || "") : "";
    form.elements.notes.value = entity ? (entity.notes || "") : "";
    form.elements.childTags.value = (entity && entity.childTags) ? entity.childTags.join(", ") : "";
    if (form.elements.parentId) {
        form.elements.parentId.value = (entity && entity.parentId) ? entity.parentId : (SB._entityParentId[type] || "");
    }

    // Update LoRA rows
    function setLoraRows(listEl, loras, rowClass) {
        if (!listEl) return;
        listEl.innerHTML = "";
        var items = (loras && loras.length) ? loras : [{ path: "", strength: "" }];
        items.forEach(function (l) {
            var row = document.createElement("div");
            row.className = "lora-row " + rowClass;
            row.dataset.loraRow = rowClass.indexOf("image") >= 0 ? "image" : "wan";
            var isWan = rowClass.indexOf("wan") >= 0;
            var lowmemHtml = isWan
                ? '<label style="font-size:0.72rem;display:flex;align-items:center;gap:0.25rem;"><input type="checkbox" data-role="wan-lowmem" ' + (l.lowmem ? "checked" : "") + '>lowmem</label>'
                : '';
            // WAN rows take a high-noise + low-noise LoRA pair, each with its own
            // path + strength; image rows take a single path + strength.
            var rowBodyHtml = isWan
                ? '<input type="text" data-role="lora-path-high" placeholder="High-noise LoRA" value="' + SB.escapeHtml(l.highPath || l.path || "") + '">' +
                  '<input type="number" step="0.05" min="0" max="2" data-role="lora-strength-high" placeholder="Str" value="' + SB.escapeHtml(SB._wanLoraStrengthVal(l, "high")) + '">' +
                  '<input type="text" data-role="lora-path-low" placeholder="Low-noise LoRA" value="' + SB.escapeHtml(l.lowPath || "") + '">' +
                  '<input type="number" step="0.05" min="0" max="2" data-role="lora-strength-low" placeholder="Str" value="' + SB.escapeHtml(SB._wanLoraStrengthVal(l, "low")) + '">'
                : '<input type="text" data-role="lora-path" placeholder="LoRA path or name" value="' + SB.escapeHtml(l.path || "") + '">' +
                  '<input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength" value="' + ((l.strength != null && l.strength !== "") ? SB.escapeHtml(String(l.strength)) : "") + '">';
            row.innerHTML =
                rowBodyHtml +
                lowmemHtml +
                '<button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>';
            listEl.appendChild(row);
        });
    }
    setLoraRows(form.querySelector('[data-lora-list="image"]'), entity ? entity.imageLoras : null, "image-lora-row");
    setLoraRows(form.querySelector('[data-lora-list="wan"]'), entity ? entity.wanLoras : null, "wan-lora-row");

    // Non-style entities: rebuild the per-arch profile editor for this entity.
    if (form.querySelector("#profileEditorMount") && SB._mountProfileEditor) {
        SB._mountProfileEditor(form, entity);
    }
};

/**
 * Lightweight card thumbnail refresh — updates pick-card thumbnails
 * in the entity editor WITHOUT rebuilding the panel DOM.
 * Call this after image generation instead of renderEntityEditor.
 */
SB._refreshEntityCardThumbs = function (type) {
    var controlPanel = SB.$("#controlPanel");
    if (!controlPanel) return;
    var cards = controlPanel.querySelectorAll('.entity-pick-card[data-entity-id]');
    cards.forEach(function (card) {
        var eid = card.dataset.entityId;
        if (!eid || eid === "__new__") return;
        var latestAsset = SB.assets.query({ entityId: eid, type: "image" })[0];
        var latest = latestAsset ? latestAsset.url : null;
        var thumbEl = card.querySelector(".pick-thumb");
        if (!thumbEl) return;
        if (latest) {
            var existingImg = thumbEl.querySelector("img");
            var resolvedUrl = SB.resolveThumbUrl(latest);
            if (existingImg) {
                if (existingImg.src !== resolvedUrl) existingImg.src = resolvedUrl;
            } else {
                // Was a letter placeholder, replace with image
                thumbEl.className = "pick-thumb";
                thumbEl.innerHTML = '<img src="' + SB.escapeHtml(resolvedUrl) + '" alt="" loading="lazy" />';
            }
        }
    });
};
