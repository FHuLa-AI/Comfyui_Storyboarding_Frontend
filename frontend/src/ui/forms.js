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
    const row = document.createElement("div");
    row.className = "lora-row wan-lora-row";
    row.setAttribute("data-lora-row", "wan");
    row.innerHTML = `
        <input type="text" data-role="lora-path" placeholder="WAN LoRA name or path" value="${initial && initial.path ? esc(initial.path) : ""}">
        <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength (e.g. 1.0)" value="${initial && (initial.strength || initial.strength === 0) ? esc(String(initial.strength)) : ""}">
        <label style="font-size:0.72rem;display:flex;align-items:center;gap:0.25rem;">
            <input type="checkbox" data-role="wan-lowmem" ${initial && initial.lowmem ? "checked" : ""}>
            lowmem
        </label>
        <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
    `;
    container.appendChild(row);
    SB.wireLoraRow(row, container);
};

SB.wireLoraRow = function (row, container) {
    row.querySelector('[data-action="remove-lora"]').addEventListener("click", () => {
        const rows = container.querySelectorAll("[data-lora-row]");
        if (rows.length <= 1) {
            row.querySelector('[data-role="lora-path"]').value = "";
            row.querySelector('[data-role="lora-strength"]').value = "";
            const lowmem = row.querySelector('[data-role="wan-lowmem"]');
            if (lowmem) lowmem.checked = false;
        } else {
            row.remove();
        }
    });
};

SB.collectLorasFromForm = function (form) {
    const imgList = form.querySelector('[data-lora-list="image"]');
    const wanList = form.querySelector('[data-lora-list="wan"]');

    const imageRows = Array.from(imgList.querySelectorAll('[data-lora-row="image"]'));
    const wanRows   = Array.from(wanList.querySelectorAll('[data-lora-row="wan"]'));

    const imageLoras = imageRows.map(row => {
        const path = row.querySelector('[data-role="lora-path"]').value.trim();
        const strengthStr = row.querySelector('[data-role="lora-strength"]').value.trim();
        if (!path) return null;
        let strength = 1.0;
        if (strengthStr !== "") { const p = parseFloat(strengthStr); strength = isNaN(p) ? 1.0 : p; }
        return { id: `imglora_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`, path, strength };
    }).filter(Boolean);

    const wanLoras = wanRows.map(row => {
        const path = row.querySelector('[data-role="lora-path"]').value.trim();
        const strengthStr = row.querySelector('[data-role="lora-strength"]').value.trim();
        if (!path) return null;
        let strength = 1.0;
        if (strengthStr !== "") { const p = parseFloat(strengthStr); strength = isNaN(p) ? 1.0 : p; }
        const lowmemInput = row.querySelector('[data-role="wan-lowmem"]');
        return { id: `wanlora_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`, path, strength, lowmem: lowmemInput ? !!lowmemInput.checked : false };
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

    // Collect variants
    const variantRows = Array.from(form.querySelectorAll(".variant-row"));
    const variants = variantRows.map(row => {
        const tag = (row.querySelector('[data-role="variant-tag"]') || {}).value || "";
        const desc1 = (row.querySelector('[data-role="variant-desc"]') || {}).value || "";
        if (!tag.trim()) return null;
        return { tag: tag.trim(), desc1: desc1.trim() };
    }).filter(Boolean);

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
        variants,
        parentId,
        childTags,
    };
    // Characters-only: A-Pose prompt override
    if (type === "characters" && el.aPosePrompt) {
        fields.aPosePrompt = el.aPosePrompt.value.trim();
    }
    if (!fields.name || !fields.tag) return;

    const existingId = (el.entityId ? el.entityId.value : "").trim();
    const list = SB.loadEntities(type);
    const existingIdx = existingId ? list.findIndex(e => e.id === existingId) : -1;

    let entityId;
    if (existingIdx >= 0) {
        // Update existing entity — preserve id, createdAt, and gallery data
        Object.assign(list[existingIdx], fields, { updatedAt: Date.now() });
        SB.saveEntities(type, list);
        entityId = existingId;
    } else {
        // Create new entity
        const newEntity = {
            id: `${type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,7)}`,
            ...fields,
            createdAt: Date.now(),
        };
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
    const shot = {
        id: `shot_${Date.now().toString(36)}`,
        label: form.shotLabel.value.trim() || `Shot ${SB.state.storyboardShots.length + 1}`,
        styleId: form.styleId.value || null,
        styleVariant: (form.styleIdVariant ? form.styleIdVariant.value : "") || "",
        characterId: form.characterId.value || null,
        characterVariant: (form.characterIdVariant ? form.characterIdVariant.value : "") || "",
        locationId: form.locationId.value || null,
        locationVariant: (form.locationIdVariant ? form.locationIdVariant.value : "") || "",
        actionId: form.actionId.value || null,
        actionVariant: (form.actionIdVariant ? form.actionIdVariant.value : "") || "",
        notes: form.notes.value.trim(),
        // Ren'Py fields
        sceneLabel: (el.sceneLabel ? el.sceneLabel.value.trim() : "") || "",
        speaker: (el.speaker ? el.speaker.value.trim() : "") || "",
        dialogue: (el.dialogue ? el.dialogue.value.trim() : "") || "",
        expression: (el.expression ? el.expression.value.trim() : "") || "",
        renpyTransition: (el.renpyTransition ? el.renpyTransition.value : "") || "",
        renderMode: (el.renderMode ? el.renderMode.value : "") || "scene",
        // Ancestor paths — the explicit user-chosen hierarchy for each entity type
        characterAncestors: (el.characterIdAncestors ? el.characterIdAncestors.value : "") || "",
        locationAncestors: (el.locationIdAncestors ? el.locationIdAncestors.value : "") || "",
        actionAncestors: (el.actionIdAncestors ? el.actionIdAncestors.value : "") || "",
    };
    SB.state.storyboardShots.push(shot);
    SB.saveStoryboardShots(SB.state.storyboardShots);
    // Preserve scene label, entity selections, variants, and ancestor paths for next shot
    var keepScene = form.elements.sceneLabel ? form.elements.sceneLabel.value : "";
    var keepStyle = form.elements.styleId ? form.elements.styleId.value : "";
    var keepChar  = form.elements.characterId ? form.elements.characterId.value : "";
    var keepLoc   = form.elements.locationId ? form.elements.locationId.value : "";
    var keepAct   = form.elements.actionId ? form.elements.actionId.value : "";
    // Also preserve variant and ancestor selections
    var keepStyleVar = form.elements.styleIdVariant ? form.elements.styleIdVariant.value : "";
    var keepCharVar  = form.elements.characterIdVariant ? form.elements.characterIdVariant.value : "";
    var keepLocVar   = form.elements.locationIdVariant ? form.elements.locationIdVariant.value : "";
    var keepActVar   = form.elements.actionIdVariant ? form.elements.actionIdVariant.value : "";
    var keepCharAnc  = form.elements.characterIdAncestors ? form.elements.characterIdAncestors.value : "";
    var keepLocAnc   = form.elements.locationIdAncestors ? form.elements.locationIdAncestors.value : "";
    var keepActAnc   = form.elements.actionIdAncestors ? form.elements.actionIdAncestors.value : "";
    form.reset();
    if (form.elements.sceneLabel) form.elements.sceneLabel.value = keepScene;
    if (form.elements.styleId)    form.elements.styleId.value = keepStyle;
    if (form.elements.characterId) form.elements.characterId.value = keepChar;
    if (form.elements.locationId) form.elements.locationId.value = keepLoc;
    if (form.elements.actionId)  form.elements.actionId.value = keepAct;
    // Restore variants and ancestors
    if (form.elements.styleIdVariant)        form.elements.styleIdVariant.value = keepStyleVar;
    if (form.elements.characterIdVariant)     form.elements.characterIdVariant.value = keepCharVar;
    if (form.elements.locationIdVariant)      form.elements.locationIdVariant.value = keepLocVar;
    if (form.elements.actionIdVariant)        form.elements.actionIdVariant.value = keepActVar;
    if (form.elements.characterIdAncestors)  form.elements.characterIdAncestors.value = keepCharAnc;
    if (form.elements.locationIdAncestors)   form.elements.locationIdAncestors.value = keepLocAnc;
    if (form.elements.actionIdAncestors)     form.elements.actionIdAncestors.value = keepActAnc;
    SB.renderStoryboardPreview();
};
