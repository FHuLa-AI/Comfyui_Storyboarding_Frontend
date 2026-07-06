/**
 * forms.js – LoRA row management and entity/storyboard form handlers.
 */
window.SB = window.SB || {};

SB.addImageLoraRow = function (container, initial) {
    initial = initial || null;
    const esc = SB.escapeHtml;
    const row = document.createElement("div");
    row.className = "lora-row image-lora-row";
    row.setAttribute("data-lora-row", "image");
    row.innerHTML = `
        <input type="text" data-role="lora-path" placeholder="LoRA path or name" value="${initial && initial.path ? esc(initial.path) : ""}">
        <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength (e.g. 0.9)" value="${initial && (initial.strength || initial.strength === 0) ? esc(String(initial.strength)) : ""}">
        <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
    `;
    container.appendChild(row);
    SB.wireLoraRow(row, container);
};

SB.addWanLoraRow = function (container, initial) {
    initial = initial || null;
    const esc = SB.escapeHtml;
    // High/low pair: WAN 2.2 uses separate high-noise and low-noise expert
    // models, each taking its own matching LoRA + strength. Legacy single
    // path/strength entries migrate into the high side.
    const highPath = initial ? (initial.highPath || initial.path || "") : "";
    const lowPath = initial ? (initial.lowPath || "") : "";
    const highStr = SB._wanLoraStrengthVal(initial, "high");
    const lowStr = SB._wanLoraStrengthVal(initial, "low");
    const row = document.createElement("div");
    row.className = "lora-row wan-lora-row";
    row.setAttribute("data-lora-row", "wan");
    row.innerHTML = `
        <input type="text" data-role="lora-path-high" placeholder="High-noise LoRA" value="${esc(highPath)}">
        <input type="number" step="0.05" min="0" max="2" data-role="lora-strength-high" placeholder="Str" value="${esc(highStr)}">
        <input type="text" data-role="lora-path-low" placeholder="Low-noise LoRA" value="${esc(lowPath)}">
        <input type="number" step="0.05" min="0" max="2" data-role="lora-strength-low" placeholder="Str" value="${esc(lowStr)}">
        <label style="font-size:0.72rem;display:flex;align-items:center;gap:0.25rem;">
            <input type="checkbox" data-role="wan-lowmem" ${initial && initial.lowmem ? "checked" : ""}>
            lowmem
        </label>
        <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
    `;
    container.appendChild(row);
    SB.wireLoraRow(row, container);
};

// Resolve a WAN LoRA entry's per-side strength for display, falling back to the
// legacy shared `strength` field, then to "" (placeholder shows the 1.0 default).
SB._wanLoraStrengthVal = function (entry, side) {
    if (!entry) return "";
    var v = side === "low" ? entry.lowStrength : entry.highStrength;
    if (v == null || v === "") v = entry.strength;
    return (v == null || v === "") ? "" : String(v);
};

SB.wireLoraRow = function (row, container) {
    row.querySelector('[data-action="remove-lora"]').addEventListener("click", () => {
        const rows = container.querySelectorAll("[data-lora-row]");
        if (rows.length <= 1) {
            // Clear all path + strength inputs (image: lora-path/lora-strength;
            // wan: lora-path-high/low + lora-strength-high/low)
            row.querySelectorAll('[data-role^="lora-path"], [data-role^="lora-strength"]').forEach((i) => { i.value = ""; });
            const lowmem = row.querySelector('[data-role="wan-lowmem"]');
            if (lowmem) lowmem.checked = false;
        } else {
            row.remove();
        }
    });
};

SB.collectLorasFromForm = function (form) {
    // Only styles use the flat top-level LoRA lists; other entity types keep
    // LoRAs inside their per-arch render profiles (see _collectProfilesFromForm),
    // so these containers may be absent — guard against null.
    const imgList = form.querySelector('[data-lora-list="image"]');
    const wanList = form.querySelector('[data-lora-list="wan"]');

    const imageRows = imgList ? Array.from(imgList.querySelectorAll('[data-lora-row="image"]')) : [];
    const wanRows   = wanList ? Array.from(wanList.querySelectorAll('[data-lora-row="wan"]')) : [];

    const imageLoras = imageRows.map(row => {
        const path = row.querySelector('[data-role="lora-path"]').value.trim();
        const strengthStr = row.querySelector('[data-role="lora-strength"]').value.trim();
        if (!path) return null;
        let strength = 1.0;
        if (strengthStr !== "") { const p = parseFloat(strengthStr); strength = isNaN(p) ? 1.0 : p; }
        return { id: `imglora_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`, path, strength };
    }).filter(Boolean);

    const parseStrength = (str) => {
        if (!str || str.trim() === "") return 1.0;
        const p = parseFloat(str.trim());
        return isNaN(p) ? 1.0 : p;
    };
    const rowVal = (row, role) => { const el = row.querySelector(`[data-role="${role}"]`); return el ? el.value : ""; };

    const wanLoras = wanRows.map(row => {
        // Back-compat: an old single-path/strength row lands in the high side.
        const legacyStr = rowVal(row, "lora-strength");
        const highPath = (rowVal(row, "lora-path-high") || rowVal(row, "lora-path")).trim();
        const lowPath = rowVal(row, "lora-path-low").trim();
        if (!highPath && !lowPath) return null;
        const highStrength = parseStrength(rowVal(row, "lora-strength-high") || legacyStr);
        const lowStrength = parseStrength(rowVal(row, "lora-strength-low") || legacyStr);
        const lowmemInput = row.querySelector('[data-role="wan-lowmem"]');
        return { id: `wanlora_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`, highPath, lowPath, highStrength, lowStrength, lowmem: lowmemInput ? !!lowmemInput.checked : false };
    }).filter(Boolean);

    return { imageLoras, wanLoras };
};

SB.handleEntityFormSubmit = function (event) {
    event.preventDefault();
    const form = event.currentTarget;
    const type = form.dataset.entityType;

    // Use form.elements[] to access inputs safely — form.name and form.notes
    // conflict with native HTMLFormElement properties and won't return the input.
    const el = form.elements;

    const { imageLoras, wanLoras } = SB.collectLorasFromForm(form);
    const checkpoint = (type === "styles" && el.checkpoint) ? el.checkpoint.value.trim() : "";
    const modelArch = (type === "styles" && el.modelArch) ? el.modelArch.value : "illustrious";

    const parentId = (el.parentId ? el.parentId.value : "").trim() || null;

    // Parse childTags from comma-separated input
    const childTagsRaw = (el.childTags ? el.childTags.value : "").trim();
    const childTags = childTagsRaw
        ? childTagsRaw.split(",").map(function (t) { return t.trim(); }).filter(Boolean)
        : [];

    const fields = {
        name: (el.name ? el.name.value : "").trim(),
        tag: (el.tag ? el.tag.value : "").trim(),
        desc1: (el.desc1 ? el.desc1.value : "").trim(),
        desc2: (el.desc2 ? el.desc2.value : "").trim(),
        notes: (el.notes ? el.notes.value : "").trim(),
        checkpoint,
        modelArch,
        imageLoras,
        wanLoras,
        parentId,
        childTags,
    };
    // Non-style entities: collect the per-arch profile editor + canonical field.
    if (type !== "styles") {
        fields.canonical = (el.canonical ? el.canonical.value.trim() : "");
        const collected = SB._collectProfilesFromForm(form);
        if (collected) fields.profiles = collected;
    }
    if (!fields.name || !fields.tag) return;

    const existingId = (el.entityId ? el.entityId.value : "").trim();
    const list = SB.loadEntities(type);
    const existingIdx = existingId ? list.findIndex(e => e.id === existingId) : -1;

    let entityId;
    // Styles: the flat form is the source of truth → sync flat into the single
    // default profile. Other types: the per-arch profile editor is the source of
    // truth → mirror the default profile back into the flat fields for legacy
    // read-through.
    function _syncEntity(ent) {
        if (type === "styles") SB._syncDefaultProfileFromFlat(ent, type);
        else SB._syncFlatFromDefaultProfile(ent);
    }

    if (existingIdx >= 0) {
        // Update existing entity — preserve id, createdAt, and gallery data
        Object.assign(list[existingIdx], fields, { updatedAt: Date.now() });
        _syncEntity(list[existingIdx]);
        SB.saveEntities(type, list);
        entityId = existingId;
    } else {
        // Create new entity
        const newEntity = {
            id: `${type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,7)}`,
            ...fields,
            createdAt: Date.now(),
        };
        _syncEntity(newEntity);
        list.push(newEntity);
        SB.saveEntities(type, list);
        entityId = newEntity.id;
    }

    SB.state.activeEntity[type] = entityId;
    if (el.entityId) el.entityId.value = entityId;

    // Re-render editor panel
    SB.renderEntityEditor(type, SB.getEditorTitleForType(type), SB.getEditorSubtitleForType(type));

    // Only re-render preview if no generation is active for this entity —
    // otherwise the inline live preview would be destroyed mid-generation.
    var gen = SB._activeEntityGen;
    if (!gen || gen.entityId !== entityId) {
        SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));
    }
    if (SB.renderNav) SB.renderNav();
};

SB.handleStoryboardSubmit = function (event) {
    event.preventDefault();
    const form = event.currentTarget;
    const el = form.elements;
    // Multi-character (phase 5): the picker maintains a hidden characterIds
    // input (primary first). characterId stays as the primary for legacy code.
    const charIdsRaw = (el.characterIds ? el.characterIds.value : "") || "";
    const characterIds = charIdsRaw.split(",").map(s => s.trim()).filter(Boolean);
    if (!characterIds.length && form.characterId.value) {
        characterIds.push(form.characterId.value);
    }
    const shot = {
        id: `shot_${Date.now().toString(36)}`,
        label: form.shotLabel.value.trim() || `Shot ${SB.state.storyboardShots.length + 1}`,
        styleId: form.styleId.value || null,
        characterId: characterIds[0] || null,
        characterIds: characterIds,
        locationId: form.locationId.value || null,
        actionId: form.actionId.value || null,
        notes: form.notes.value.trim(),
        // Ren'Py fields
        sceneLabel: (el.sceneLabel ? el.sceneLabel.value.trim() : "") || "",
        speaker: (el.speaker ? el.speaker.value.trim() : "") || "",
        dialogue: (el.dialogue ? el.dialogue.value.trim() : "") || "",
        expression: (el.expression ? el.expression.value.trim() : "") || "",
        renpyTransition: (el.renpyTransition ? el.renpyTransition.value : "") || "",
        renderMode: (el.renderMode ? el.renderMode.value : "") || "scene",
        orientation: (el.orientation ? el.orientation.value : "") || "portrait",
        // Ancestor paths — the explicit user-chosen hierarchy for each entity type
        characterAncestors: (el.characterIdAncestors ? el.characterIdAncestors.value : "") || "",
        locationAncestors: (el.locationIdAncestors ? el.locationIdAncestors.value : "") || "",
        actionAncestors: (el.actionIdAncestors ? el.actionIdAncestors.value : "") || "",
    };
    SB.state.storyboardShots.push(shot);
    SB.saveStoryboardShots(SB.state.storyboardShots);
    // Preserve scene label, entity selections, and ancestor paths for next shot
    var keepScene = form.elements.sceneLabel ? form.elements.sceneLabel.value : "";
    var keepStyle = form.elements.styleId ? form.elements.styleId.value : "";
    var keepChar  = form.elements.characterId ? form.elements.characterId.value : "";
    var keepChars = form.elements.characterIds ? form.elements.characterIds.value : "";
    var keepLoc   = form.elements.locationId ? form.elements.locationId.value : "";
    var keepAct   = form.elements.actionId ? form.elements.actionId.value : "";
    var keepCharAnc  = form.elements.characterIdAncestors ? form.elements.characterIdAncestors.value : "";
    var keepLocAnc   = form.elements.locationIdAncestors ? form.elements.locationIdAncestors.value : "";
    var keepActAnc   = form.elements.actionIdAncestors ? form.elements.actionIdAncestors.value : "";
    form.reset();
    if (form.elements.sceneLabel) form.elements.sceneLabel.value = keepScene;
    if (form.elements.styleId)    form.elements.styleId.value = keepStyle;
    if (form.elements.characterId) form.elements.characterId.value = keepChar;
    if (form.elements.characterIds) form.elements.characterIds.value = keepChars;
    if (form.elements.locationId) form.elements.locationId.value = keepLoc;
    if (form.elements.actionId)  form.elements.actionId.value = keepAct;
    // Restore ancestors
    if (form.elements.characterIdAncestors)  form.elements.characterIdAncestors.value = keepCharAnc;
    if (form.elements.locationIdAncestors)   form.elements.locationIdAncestors.value = keepLocAnc;
    if (form.elements.actionIdAncestors)     form.elements.actionIdAncestors.value = keepActAnc;
    SB.renderStoryboardPreview();
};
