// Minimal helper so old code that used $() continues to work
function $(selector) {
    return document.querySelector(selector);
}
function $$(selector) {
    return Array.from(document.querySelectorAll(selector));
}

// -------------------- Simple local "DB" for wildcards ----------------------

const ENTITY_TYPES = ["styles", "characters", "locations", "actions"];

function storageKey(type) {
    return `bw_entities_${type}`;
}

function loadEntities(type) {
    try {
        const raw = localStorage.getItem(storageKey(type));
        if (!raw) return [];
        const data = JSON.parse(raw);
        if (!Array.isArray(data)) return [];
        return data;
    } catch (e) {
        console.error("Failed to load entities", type, e);
        return [];
    }
}

function saveEntities(type, list) {
    localStorage.setItem(storageKey(type), JSON.stringify(list));
}

function addEntity(type, entity) {
    const list = loadEntities(type);
    list.push(entity);
    saveEntities(type, list);
    return entity;
}

function deleteEntity(type, id) {
    const list = loadEntities(type).filter(e => e.id !== id);
    saveEntities(type, list);
}

// ---------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------
function escapeHtml(str) {
    if (str == null) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function clamp(num, min, max) {
    return Math.max(min, Math.min(max, num));
}

// ---------------------------------------------------------------------
// buildBranchingWildcardMapping
// ---------------------------------------------------------------------
//
// We build a tree like:
// Styles:2d,>DxS|nostyle
// DxS:DESC,...|nostyle>Full|portrait|negative|iso|diorama
// Full:...|portrait:...|...>side|high|dutch|below|pov
// side:...|high:...|...>testchar:...
//
function buildBranchingWildcardMapping(libs) {
    const styles     = libs.styles     || [];
    const characters = libs.characters || [];
    const actions    = libs.actions    || [];
    const locations  = libs.locations  || [];

    const styleTags     = styles.map(e => (e.tag || "").trim()).filter(Boolean);
    const characterTags = characters.map(e => (e.tag || "").trim()).filter(Boolean);
    const actionTags    = actions.map(e => (e.tag || "").trim()).filter(Boolean);

    const COMPOSITIONS = ["Full", "portrait", "negative", "iso", "diorama"];
    const ANGLES       = ["side", "high", "dutch", "below", "pov"];

    const lines = [];
    const baseQualityText = "2d,";

    // Styles root
    if (styleTags.length) {
        const allChildren = styleTags.concat(["nostyle"]);
        lines.push(`Styles:${baseQualityText}>${allChildren.join("|")}`);

        const styleDescTokens = styleTags.map(tag => {
            const ent = styles.find(s => (s.tag || "").trim() === tag) || {};
            const d1  = (ent.desc1 || "").trim();
            const d2  = (ent.desc2 || "").trim();
            const parts = [];
            if (d1) parts.push(d1);
            if (d2) parts.push(d2);
            const text = parts.join(", ");
            return text ? `${tag}:${text}` : tag;
        });

        lines.push(`${styleDescTokens.join("|")}|nostyle>${COMPOSITIONS.join("|")}`);
    } else {
        lines.push(`Styles:${baseQualityText}>nostyle`);
        lines.push(`nostyle>${COMPOSITIONS.join("|")}`);
    }

    // Compositions -> angles
    const compDescTokens = [
        "Full:full body in frame,",
        "portrait:portrait shot,",
        "negative:negative space,",
        "iso:isometric,:isometric view.",
        "diorama:diorama,:diorama view."
    ];
    lines.push(`${compDescTokens.join("|")}>${ANGLES.join("|")}`);

    // Angles + characters
    const angleDescTokens = [
        "side:view from side,",
        "high:high angle, view from above,",
        "dutch:dutch angle,",
        "below:low angle, view from below,",
        "pov:pov,"
    ];

    if (characterTags.length) {
        const charDescTokens = characterTags.map(tag => {
            const ent = characters.find(c => (c.tag || "").trim() === tag) || {};
            const d1  = (ent.desc1 || "").trim();
            const d2  = (ent.desc2 || "").trim();
            const parts = [];
            if (d1) parts.push(d1);
            if (d2) parts.push(d2);
            const text = parts.join(", ");
            return text ? `${tag}:${text}` : tag;
        });

        lines.push(`${angleDescTokens.join("|")}>${charDescTokens.join("|")}`);
    } else {
        lines.push(angleDescTokens.join("|"));
    }

    // FINAL: characters → actions
    if (characterTags.length && actionTags.length) {
        characterTags.forEach(tag => {
            const ent = characters.find(c => (c.tag || "").trim() === tag) || {};
            const d1  = (ent.desc1 || "").trim();
            const d2  = (ent.desc2 || "").trim();
            const parts = [];
            if (d1) parts.push(d1);
            if (d2) parts.push(d2);
            const text = parts.join(", ");
            if (text) {
                lines.push(`${tag}:${text}>${actionTags.join("|")}`);
            } else {
                lines.push(`${tag}>${actionTags.join("|")}`);
            }
        });
    }

    return lines.filter(Boolean).join("\n");
}

function buildActionsMapping(libs) {
    const actions   = libs.actions   || [];
    const locations = libs.locations || [];

    const actionTags   = actions.map(e => (e.tag || "").trim()).filter(Boolean);
    const locationTags = locations.map(e => (e.tag || "").trim()).filter(Boolean);

    const lines = [];

    // Actions -> locations
    if (actionTags.length && locationTags.length) {
        actionTags.forEach(tag => {
            const ent = actions.find(a => (a.tag || "").trim() === tag) || {};
            const d1  = (ent.desc1 || "").trim();
            const d2  = (ent.desc2 || "").trim();
            const parts = [];
            if (d1) parts.push(d1);
            if (d2) parts.push(d2);
            const text = parts.join(", ");
            if (text) {
                lines.push(`${tag}:${text}>${locationTags.join("|")}`);
            } else {
                lines.push(`${tag}>${locationTags.join("|")}`);
            }
        });
    }

    // Location leaves
    locationTags.forEach(tag => {
        const ent = locations.find(l => (l.tag || "").trim() === tag) || {};
        const d1  = (ent.desc1 || "").trim();
        const d2  = (ent.desc2 || "").trim();
        const parts = [];
        if (d1) parts.push(d1);
        if (d2) parts.push(d2);
        const text = parts.join(", ");
        if (text) {
            lines.push(`${tag}:${text}`);
        } else {
            lines.push(tag);
        }
    });

    return lines.filter(Boolean).join("\n");
}

// ---------------------------------------------------------------------
// LoRA mapping builders
// ---------------------------------------------------------------------
//
// image_lora_mapping: each line "tag: loraA@1.0, loraB@0.6"
// lora_mapping      : each line "tag: loraA@1.0:lowmem, loraB@0.7"
//
// These are exactly what the BranchingWildcard README shows.

function buildImageLoraMapping(libs) {
    const allEntities = []
        .concat(libs.styles || [])
        .concat(libs.characters || [])
        .concat(libs.locations || [])
        .concat(libs.actions || []);

    const lines = [];

    allEntities.forEach(ent => {
        const tag = (ent.tag || "").trim();
        if (!tag) return;
        const list = Array.isArray(ent.imageLoras) ? ent.imageLoras : [];
        if (!list.length) return;

        const parts = list.map(l => {
            if (!l || !l.path) return null;
            const strength = (l.strength == null || l.strength === "") ? 1.0 : l.strength;
            return `${l.path}@${strength}`;
        }).filter(Boolean);

        if (parts.length) {
            lines.push(`${tag}:${parts.join(", ")}`);
        }
    });

    return lines.join("\n");
}

function buildWanLoraMapping(libs) {
    const allEntities = []
        .concat(libs.styles || [])
        .concat(libs.characters || [])
        .concat(libs.locations || [])
        .concat(libs.actions || []);

    const lines = [];

    allEntities.forEach(ent => {
        const tag = (ent.tag || "").trim();
        if (!tag) return;
        const list = Array.isArray(ent.wanLoras) ? ent.wanLoras : [];
        if (!list.length) return;

        const parts = list.map(l => {
            if (!l || !l.path) return null;
            const strength = (l.strength == null || l.strength === "") ? 1.0 : l.strength;
            const lowmem = l.lowmem ? ":lowmem" : "";
            return `${l.path}@${strength}${lowmem}`;
        }).filter(Boolean);

        if (parts.length) {
            lines.push(`${tag}:${parts.join(", ")}`);
        }
    });

    return lines.join("\n");
}

// ---------------------- Storyboard persistence -----------------------------

function loadStoryboardShots() {
    try {
        return JSON.parse(localStorage.getItem("bw_storyboard_shots")) || [];
    } catch (e) {
        console.warn("Failed to parse storyboard shots", e);
        return [];
    }
}

function saveStoryboardShots(shots) {
    localStorage.setItem("bw_storyboard_shots", JSON.stringify(shots));
}
// ---------------------- Gallery persistence --------------------------------

function galleryStorageKey(type) {
    return `bw_gallery_${type}`;
}

function loadGallery(type, entityId) {
    try {
        const raw = localStorage.getItem(galleryStorageKey(type));
        if (!raw) return [];
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== "object") return [];
        const list = obj[entityId] || [];
        if (!Array.isArray(list)) return [];
        return list;
    } catch (e) {
        console.warn("Failed to load gallery", type, entityId, e);
        return [];
    }
}

function saveGallery(type, entityId, list) {
    let obj = {};
    try {
        const raw = localStorage.getItem(galleryStorageKey(type));
        if (raw) {
            obj = JSON.parse(raw) || {};
        }
    } catch (e) {
        console.warn("Failed to parse existing gallery state", e);
    }
    obj[entityId] = list;
    localStorage.setItem(galleryStorageKey(type), JSON.stringify(obj));
}

function addImageToGallery(type, entityId, url) {
    const list = loadGallery(type, entityId);
    const newEntry = {
        id: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`,
        url,
        createdAt: Date.now()
    };
    list.unshift(newEntry);
    saveGallery(type, entityId, list);
    return list;
}

function getLatestGalleryImage(type, entityId) {
    const items = loadGallery(type, entityId);
    if (!items || !items.length) return null;
    return items[0].url; // we always unshift newest first
}

// ---------------------- Feature model --------------------------------------

const FEATURES = [
    { id: "storyboard",    label: "Storyboard", side: "left" },
    { id: "styles",        label: "Styles",     side: "right" },
    { id: "characters",    label: "Chars",      side: "right" },
    { id: "locations",     label: "Locations",  side: "right" },
    { id: "actions",       label: "Actions",    side: "left" }
];

let state = {
    activeFeature: "characters",
    activeEntity: {
        styles: null,
        characters: null,
        locations: null,
        actions: null
    },
    storyboardShots: loadStoryboardShots()
};

// --- NEW: per-entity 3-step results (in-memory) ----------------------------

const lastStepOutputs = {};   // key -> { "1": [urls], "2": [...], "3": [...] }
const lastStepSelected = {};  // key -> "1" | "2" | "3"

function entityKey(type, id) {
    return `${type}:${id}`;
}

// ---------------------- DOM references -------------------------------------

const sideTabsLeft = document.getElementById("sideTabsLeft");
const sideTabsRight = document.getElementById("sideTabsRight");
const controlPanel = document.getElementById("controlPanel");
const generationPanel = document.getElementById("generationPanel");
const connectionStatus = document.getElementById("connectionStatus");
const connectBtn = document.getElementById("connectBtn");
const apiInput = document.getElementById("cfg-api");
const comfyInput = document.getElementById("cfg-comfy-url");

// Helpers to match your other frontend's connection pattern
function getApiRunUrl() {
    const raw = (apiInput.value || "http://127.0.0.1:9000/api/run").trim();
    return raw;
}

function getApiBaseUrl() {
    const raw = (apiInput.value || "http://127.0.0.1:9000/").trim();
    return raw.replace(/\/api\/run.*/, "");
}

function getComfyUrl() {
    return (comfyInput.value || "http://127.0.0.1:8188").trim();
}

// ---------------------- Init -----------------------------------------------

document.addEventListener("DOMContentLoaded", () => {
    renderSideTabs();
    setActiveFeature(state.activeFeature);
    wireConnectionButton();
});

// ---------------------- Side tabs ------------------------------------------

function renderSideTabs() {
    sideTabsLeft.innerHTML = "";
    sideTabsRight.innerHTML = "";

    FEATURES.forEach(feature => {
        const btn = document.createElement("button");
        btn.className = "side-tab";
        btn.textContent = feature.label;
        btn.dataset.featureId = feature.id;
        btn.addEventListener("click", () => setActiveFeature(feature.id));

        if (feature.side === "left") {
            sideTabsLeft.appendChild(btn);
        } else {
            sideTabsRight.appendChild(btn);
        }
    });
}

function updateActiveSideTabs() {
    document.querySelectorAll(".side-tab").forEach(tab => {
        const isActive = tab.dataset.featureId === state.activeFeature;
        tab.classList.toggle("active", isActive);
    });
}

// ---------------------- Connection indicator -------------------------------

function setStatus(connected) {
    const dot = connectionStatus.querySelector(".status-dot");
    const text = connectionStatus.querySelector(".status-text");
    if (connected) {
        dot.classList.remove("status-dot--disconnected");
        dot.classList.add("status-dot--connected");
        text.textContent = "Connected";
    } else {
        dot.classList.remove("status-dot--connected");
        dot.classList.add("status-dot--disconnected");
        text.textContent = "Disconnected";
    }
}

async function testConnection() {
    const apiBase = getApiBaseUrl();
    const comfy = getComfyUrl();
    try {
        const res = await fetch(
            `${apiBase}/api/defaults?stage=image_first`,
            { headers: { "x-comfyui-url": comfy } }
        );
        return res.ok;
    } catch (e) {
        console.warn("Connection test failed:", e);
        return false;
    }
}

function wireConnectionButton() {
    connectBtn.addEventListener("click", async () => {
        connectBtn.disabled = true;
        const oldText = connectBtn.textContent;
        connectBtn.textContent = "Checking…";
        const ok = await testConnection();
        setStatus(ok);
        connectBtn.disabled = false;
        connectBtn.textContent = oldText;
    });
}

// ---------------------- Feature rendering ----------------------------------

function setActiveFeature(featureId) {
    state.activeFeature = featureId;
    updateActiveSideTabs();
    renderFeaturePanels(featureId);
}

function renderFeaturePanels(featureId) {
    switch (featureId) {
        case "styles":
            renderEntityEditor("styles", "Styles Library", "Define look & feel as wildcard blocks with image + WAN LoRAs.");
            renderEntityPreview("styles", "Style Wildcards");
            break;
        case "characters":
            renderEntityEditor("characters", "Characters", "Character entries with prompt fragments and LoRA stacks.");
            renderEntityPreview("characters", "Character Wildcards");
            break;
        case "locations":
            renderEntityEditor("locations", "Locations", "Locations / sets with camera prompts and LoRAs.");
            renderEntityPreview("locations", "Location Wildcards");
            break;
        case "actions":
            renderEntityEditor("actions", "Actions", "Motion / camera actions with optional LoRAs.");
            renderEntityPreview("actions", "Action Wildcards");
            break;
        case "storyboard":
        default:
            renderStoryboardEditor();
            renderStoryboardPreview();
            break;
    }
}

// ---------------------- Entity editor (styles / chars / etc.) --------------

// ---------------------------------------------------------------------
// renderEntityEditor – updated to include checkpoint for styles
// ---------------------------------------------------------------------
function renderEntityEditor(type, title, subtitle) {
    const entities = loadEntities(type);
    const activeId = state.activeEntity[type];
    let activeEntity = entities.find(e => e.id === activeId) || null;

    // If nothing selected yet, default to the first saved entry
    if (!activeEntity && entities.length) {
        activeEntity = entities[0];
        state.activeEntity[type] = activeEntity.id;
    }

    const initialName = activeEntity ? escapeHtml(activeEntity.name) : "";
    const initialTag = activeEntity ? escapeHtml(activeEntity.tag) : "";
    const initialDesc1 = activeEntity ? escapeHtml(activeEntity.desc1 || "") : "";
    const initialDesc2 = activeEntity ? escapeHtml(activeEntity.desc2 || "") : "";
    const initialNotes = activeEntity ? escapeHtml(activeEntity.notes || "") : "";
    const initialEntityId = activeEntity ? escapeHtml(activeEntity.id) : "";
    const initialCheckpoint = (type === "styles" && activeEntity) ? escapeHtml(activeEntity.checkpoint || "") : "";

    const imageLoras = activeEntity && Array.isArray(activeEntity.imageLoras) && activeEntity.imageLoras.length
        ? activeEntity.imageLoras
        : [{ path: "", strength: "" }];

    const wanLoras = activeEntity && Array.isArray(activeEntity.wanLoras) && activeEntity.wanLoras.length
        ? activeEntity.wanLoras
        : [{ path: "", strength: "", lowmem: false }];

    const imageRowsHtml = imageLoras.map(l => `
        <div class="lora-row image-lora-row" data-lora-row="image">
            <input type="text" data-role="lora-path" placeholder="LoRA path or name" value="${escapeHtml(l.path || "")}">
            <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength" value="${(l.strength !== undefined && l.strength !== null) ? escapeHtml(String(l.strength)) : ""}">
            <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
        </div>
    `).join("");

    const wanRowsHtml = wanLoras.map(l => `
        <div class="lora-row wan-lora-row" data-lora-row="wan">
            <input type="text" data-role="lora-path" placeholder="WAN LoRA name or path" value="${escapeHtml(l.path || "")}">
            <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength" value="${(l.strength !== undefined && l.strength !== null) ? escapeHtml(String(l.strength)) : ""}">
            <label style="font-size:0.72rem;display:flex;align-items:center;gap:0.25rem;">
                <input type="checkbox" data-role="wan-lowmem" ${l.lowmem ? "checked" : ""}>
                lowmem
            </label>
            <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
        </div>
    `).join("");

    const checkpointRowHtml = (type === "styles" ? `
                <div class="entity-form-row">
                    <label>Checkpoint (node #83)</label>
                    <input name="checkpoint" type="text" placeholder="Checkpoint name as in node #83" value="${initialCheckpoint}" />
                </div>
            ` : "");

    const controlPanel = $("#controlPanel");
    controlPanel.innerHTML = `
        <div class="panel-header">
            <div class="panel-title">${title}</div>
            <div class="panel-subtitle">${subtitle}</div>
        </div>
        <div class="panel-body">
            <form class="entity-form" data-entity-type="${type}">
                <input type="hidden" name="entityId" value="${initialEntityId}">
                <div class="entity-form-row">
                    <label>Name</label>
                    <input name="name" type="text" placeholder="Readable label" value="${initialName}" required />
                </div>

                <div class="entity-form-row">
                    <label>Wildcard tag (must match mapping)</label>
                    <input name="tag" type="text" placeholder="e.g. tc" value="${initialTag}" required />
                </div>

                ${checkpointRowHtml}

                <div class="entity-form-row">
                    <label>Description 1 (image prompt)</label>
                    <textarea name="desc1" placeholder="High-level image prompt">${initialDesc1}</textarea>
                </div>

                <div class="entity-form-row">
                    <label>Description 2 (video / motion prompt)</label>
                    <textarea name="desc2" placeholder="Motion / pacing / camera description">${initialDesc2}</textarea>
                </div>

                <div class="entity-form-row">
                    <label>Image LoRAs (image_lora_mapping → image_loras)</label>
                    <div class="lora-list" data-lora-list="image">
                        ${imageRowsHtml}
                    </div>
                    <button type="button" class="btn btn-ghost btn-small" data-action="add-image-lora">+ Add Image LoRA</button>
                    <div class="lora-hint">
                        Each row becomes <code>tag:path@strength</code> in <code>image_lora_mapping</code>. Strength defaults to 1.0 if empty.
                    </div>
                </div>

                <div class="entity-form-row">
                    <label>WAN LoRAs (lora_mapping → wan_lora)</label>
                    <div class="lora-list" data-lora-list="wan">
                        ${wanRowsHtml}
                    </div>
                    <button type="button" class="btn btn-ghost btn-small" data-action="add-wan-lora">+ Add WAN LoRA</button>
                    <div class="lora-hint">
                        Becomes <code>tag:lora@strength:lowmem</code> in <code>lora_mapping</code>.
                    </div>
                </div>

                <div class="entity-form-row">
                    <label>Notes (optional)</label>
                    <textarea name="notes" placeholder="Any notes about how this wildcard should be combined with others">${initialNotes}</textarea>
                </div>

                <div class="entity-form-actions">
                    <button type="submit" class="btn btn-primary">Save ${title.slice(0,-1)}</button>
                    <button type="button" class="btn btn-ghost" data-action="clear-form">Clear</button>
                    ${activeEntity ? `
                        <button type="button" class="btn btn-danger" data-action="delete-entity">Delete</button>
                    ` : ""}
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
    form.addEventListener("submit", handleEntityFormSubmit);

    // Clear form = new wildcard (we also clear entityId so Save creates a new card)
    form.querySelector('[data-action="clear-form"]').addEventListener("click", () => {
        form.reset();
        form.entityId.value = "";
        const imgList = form.querySelector('[data-lora-list="image"]');
        const wanList = form.querySelector('[data-lora-list="wan"]');
        imgList.innerHTML = "";
        wanList.innerHTML = "";
        addImageLoraRow(imgList);
        addWanLoraRow(wanList);
        state.activeEntity[type] = null;
    });

    // LoRA rows
    const imgList = form.querySelector('[data-lora-list="image"]');
    const wanList = form.querySelector('[data-lora-list="wan"]');

    form.querySelector('[data-action="add-image-lora"]').addEventListener("click", () => {
        addImageLoraRow(imgList);
    });
    form.querySelector('[data-action="add-wan-lora"]').addEventListener("click", () => {
        addWanLoraRow(wanList);
    });

    imgList.querySelectorAll('[data-lora-row="image"]').forEach(row => wireLoraRow(row, imgList));
    wanList.querySelectorAll('[data-lora-row="wan"]').forEach(row => wireLoraRow(row, wanList));

    // Delete entity button
    const deleteBtn = form.querySelector('[data-action="delete-entity"]');
    if (deleteBtn && activeEntity) {
        deleteBtn.addEventListener("click", () => {
            if (!confirm(`Delete "${activeEntity.name}"? This cannot be undone.`)) return;

            // Remove entity from storage
            deleteEntity(type, activeEntity.id);

            // Optionally clear its gallery as well
            try {
                localStorage.removeItem(galleryKey(type, activeEntity.id));
            } catch (e) {
                console.warn("Failed to clear gallery for deleted entity", e);
            }

            // Clear active selection and re-render
            state.activeEntity[type] = null;
            renderEntityEditor(type, getEditorTitleForType(type), getEditorSubtitleForType(type));
            renderEntityPreview(type, getPreviewTitleForType(type));
        });
    }
}


function addImageLoraRow(container, initial = null) {
    const row = document.createElement("div");
    row.className = "lora-row image-lora-row";
    row.setAttribute("data-lora-row", "image");
    row.innerHTML = `
        <input type="text" data-role="lora-path" placeholder="LoRA path or name" value="${initial && initial.path ? escapeHtml(initial.path) : ""}">
        <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength (e.g. 0.9)" value="${initial && (initial.strength || initial.strength === 0) ? escapeHtml(String(initial.strength)) : ""}">
        <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
    `;
    container.appendChild(row);
    wireLoraRow(row, container);
}

function addWanLoraRow(container, initial = null) {
    const row = document.createElement("div");
    row.className = "lora-row wan-lora-row";
    row.setAttribute("data-lora-row", "wan");
    row.innerHTML = `
        <input type="text" data-role="lora-path" placeholder="WAN LoRA name or path" value="${initial && initial.path ? escapeHtml(initial.path) : ""}">
        <input type="number" step="0.05" min="0" max="2" data-role="lora-strength" placeholder="Strength (e.g. 1.0)" value="${initial && (initial.strength || initial.strength === 0) ? escapeHtml(String(initial.strength)) : ""}">
        <label style="font-size:0.72rem;display:flex;align-items:center;gap:0.25rem;">
            <input type="checkbox" data-role="wan-lowmem" ${initial && initial.lowmem ? "checked" : ""}>
            lowmem
        </label>
        <button type="button" class="lora-remove-btn" data-action="remove-lora">&times;</button>
    `;
    container.appendChild(row);
    wireLoraRow(row, container);
}

function wireLoraRow(row, container) {
    const removeBtn = row.querySelector('[data-action="remove-lora"]');
    removeBtn.addEventListener("click", () => {
        const rows = container.querySelectorAll("[data-lora-row]");
        if (rows.length <= 1) {
            const path = row.querySelector('[data-role="lora-path"]');
            const strength = row.querySelector('[data-role="lora-strength"]');
            path.value = "";
            strength.value = "";
            const lowmem = row.querySelector('[data-role="wan-lowmem"]');
            if (lowmem) lowmem.checked = false;
        } else {
            row.remove();
        }
    });
}

// ---------------------------------------------------------------------
// handleEntityFormSubmit – updated to store checkpoint on styles
// ---------------------------------------------------------------------
function handleEntityFormSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const type = form.dataset.entityType;

    const imgList = form.querySelector('[data-lora-list="image"]');
    const wanList = form.querySelector('[data-lora-list="wan"]');

    const imageRows = Array.from(imgList.querySelectorAll('[data-lora-row="image"]'));
    const wanRows = Array.from(wanList.querySelectorAll('[data-lora-row="wan"]'));

    const imageLoras = imageRows.map(row => {
        const path = row.querySelector('[data-role="lora-path"]').value.trim();
        const strengthStr = row.querySelector('[data-role="lora-strength"]').value.trim();
        if (!path) return null;
        let strength = 1.0;
        if (strengthStr !== "") {
            const parsed = parseFloat(strengthStr);
            strength = isNaN(parsed) ? 1.0 : parsed;
        }
        return {
            id: `imglora_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`,
            path,
            strength
        };
    }).filter(Boolean);

    const wanLoras = wanRows.map(row => {
        const path = row.querySelector('[data-role="lora-path"]').value.trim();
        const strengthStr = row.querySelector('[data-role="lora-strength"]').value.trim();
        if (!path) return null;
        let strength = 1.0;
        if (strengthStr !== "") {
            const parsed = parseFloat(strengthStr);
            strength = isNaN(parsed) ? 1.0 : parsed;
        }
        const lowmemInput = row.querySelector('[data-role="wan-lowmem"]');
        const lowmem = lowmemInput ? !!lowmemInput.checked : false;
        return {
            id: `wanlora_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`,
            path,
            strength,
            lowmem
        };
    }).filter(Boolean);

    const checkpoint = (type === "styles" && form.checkpoint) ? form.checkpoint.value.trim() : "";

    const baseEntity = {
        name: form.name.value.trim(),
        tag: form.tag.value.trim(),
        desc1: form.desc1.value.trim(),
        desc2: form.desc2.value.trim(),
        notes: form.notes.value.trim(),
        checkpoint,
        imageLoras,
        wanLoras
    };

    if (!baseEntity.name || !baseEntity.tag) return;

    // ALWAYS create a new entity/card
    const newEntity = {
        id: `${type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,7)}`,
        ...baseEntity,
        createdAt: Date.now()
    };

    addEntity(type, newEntity);
    state.activeEntity[type] = newEntity.id;

    // keep the new id in the hidden field (for future features if needed)
    form.entityId.value = newEntity.id;

    renderEntityEditor(type, getEditorTitleForType(type), getEditorSubtitleForType(type));
    renderSideTabs();
}


function renderEntityList(type) {
    const listEl = controlPanel.querySelector(`.entity-list[data-entity-list="${type}"] .entity-list-items`);
    if (!listEl) return;

    const entities = loadEntities(type).sort((a, b) => b.createdAt - a.createdAt);
    listEl.innerHTML = "";

    if (!entities.length) {
        const empty = document.createElement("div");
        empty.textContent = "Nothing saved yet. Create your first entry above.";
        empty.style.opacity = "0.85";
        empty.style.fontSize = "0.78rem";
        empty.style.padding = "0.1rem 0";
        listEl.appendChild(empty);
        return;
    }

    entities.forEach(entity => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "entity-list-item";
        item.dataset.entityId = entity.id;

        if (state.activeEntity[type] === entity.id) {
            item.classList.add("active");
        }

        const left = document.createElement("span");
        left.textContent = entity.name;

        const right = document.createElement("span");
        right.textContent = entity.tag;
        right.style.opacity = "0.7";
        right.style.fontSize = "0.72rem";

        item.appendChild(left);
        item.appendChild(right);

        item.addEventListener("click", () => {
            state.activeEntity[type] = entity.id;
            renderEntityEditor(type, getEditorTitleForType(type), getEditorSubtitleForType(type));
            renderEntityPreview(type, getPreviewTitleForType(type));
        });

        listEl.appendChild(item);
    });
}

function getEditorTitleForType(type) {
    switch (type) {
        case "styles": return "Styles Library";
        case "characters": return "Characters";
        case "locations": return "Locations";
        case "actions": return "Actions";
        default: return "Wildcards";
    }
}

function getEditorSubtitleForType(type) {
    switch (type) {
        case "styles": return "Define look & feel as wildcard blocks with image + WAN LoRAs.";
        case "characters": return "Maintain a roster of reusable character wildcards with LoRA stacks.";
        case "locations": return "Store reusable location prompts, camera notes and LoRAs.";
        case "actions": return "Describe motion and camera behaviour with optional LoRAs.";
        default: return "";
    }
}

function getPreviewTitleForType(type) {
    switch (type) {
        case "styles": return "Style Wildcards";
        case "characters": return "Character Wildcards";
        case "locations": return "Location Wildcards";
        case "actions": return "Action Wildcards";
        default: return "Wildcards";
    }
}

// ---------------------- Entity preview + Quick image + 3 steps -------------

function renderEntityPreview(type, title) {
    const entities = loadEntities(type);
    const activeId = state.activeEntity[type];
    const activeEntity = entities.find(e => e.id === activeId) || entities[0] || null;

    if (activeEntity && !state.activeEntity[type]) {
        state.activeEntity[type] = activeEntity.id;
    }

    const wildcardSnippet = activeEntity
        ? buildWildcardPreviewSnippet(activeEntity)
        : "// Create an entry on the left to preview how it will look as mapping + LoRAs.";

    const helperText = activeEntity
        ? `Preview of the currently selected ${type.slice(0, -1)} and quick-image generator for it.`
        : `No ${type} selected yet. Once you save one, it will appear here as a card.`;

    // --- Card strip for all saved entities of this type ---
    let cardStripHtml = "";
    if (!entities.length) {
        cardStripHtml = `
            <div class="entity-card-strip entity-card-strip--empty">
                No ${type} saved yet. Use the form on the left to create one.
            </div>
        `;
    } else {
        cardStripHtml = `
            <div class="entity-card-strip" data-entity-cards="${type}">
                ${entities.map(e => {
                    const latest = getLatestGalleryImage(type, e.id);
                    const thumbHtml = latest
                        ? `<div class="entity-card-thumb">
                               <img src="${latest}" loading="lazy" alt="preview for ${escapeHtml(e.name)}">
                           </div>`
                        : `<div class="entity-card-thumb entity-card-thumb--empty">
                               <span>No image</span>
                           </div>`;

                    return `
                        <button
                            class="entity-card ${activeEntity && e.id === activeEntity.id ? "active" : ""}"
                            data-entity-id="${e.id}">
                            ${thumbHtml}
                            <div class="entity-card-body">
                                <div class="entity-card-title">${escapeHtml(e.name)}</div>
                                <div class="entity-card-tag">${escapeHtml(e.tag)}</div>
                            </div>
                        </button>
                    `;
                }).join("")}
            </div>
        `;
    }

    // --- Step 1/2/3 result area ---
    let stepSectionHtml = "";
    if (activeEntity) {
        const key = entityKey(type, activeEntity.id);
        const stepOutputs = lastStepOutputs[key] || {};
        const currentStep = lastStepSelected[key] || "1";

        const steps = ["1", "2", "3"];
        const stepButtonsHtml = steps.map(s => `
            <button class="step-btn ${currentStep === s ? "active" : ""}" data-step="${s}">
                Step ${s}
            </button>
        `).join("");

        const images = stepOutputs[currentStep] || [];
        const imgsHtml = images.length
            ? `<div class="step-main-grid">${images.map(url => `
                    <div class="step-main-thumb">
                        <img src="${url}" loading="lazy" alt="step ${currentStep} preview">
                    </div>
               `).join("")}</div>`
            : `<div class="step-empty">No preview for this step yet. Click “Quick image” to generate.</div>`;

        stepSectionHtml = `
            <div class="step-section">
                <div class="step-controls">
				<button class="btn btn-primary btn-small" data-action="quick-preview" ${activeEntity ? "" : "disabled"}>
                    Quick image
                </button>              
                    ${stepButtonsHtml}
                    <button class="btn btn-ghost btn-small" data-action="regenerate">Regenerate</button>
                </div>
				<span>Uses backend /api/run (stage=image_first) + random other wildcards.</span>
                <div class="step-result">
                    ${imgsHtml}
                </div>
            </div>
        `;
    }

    generationPanel.innerHTML = `
        <div class="generation-header">
            <div>
                <div class="generation-title">${title}</div>
                <div class="generation-subtitle">${helperText}</div>
            </div>
            <div class="pill">BranchingWildcard Preview</div>
        </div>

        <div class="generation-body">
            ${cardStripHtml}
            <div class="prompt-preview">${wildcardSnippet}</div>
            ${stepSectionHtml}
            <div class="gallery" id="wildcardGallery"></div>
            ${activeEntity ? `
                <div style="font-size:0.8rem;opacity:0.9;margin-top:0.4rem;">
                    <strong>Name:</strong> ${escapeHtml(activeEntity.name)}<br/>
                    <strong>Tag:</strong> ${escapeHtml(activeEntity.tag)}
                </div>
                <div style="font-size:0.8rem;opacity:0.95;">
                    <strong>Notes:</strong> ${activeEntity.notes ? escapeHtml(activeEntity.notes) : "—"}
                </div>
            ` : ""}
        </div>
    `;

    // --- Wire up events ---

    if (activeEntity) {
        const quickBtn = generationPanel.querySelector('[data-action="quick-preview"]');
        quickBtn.addEventListener("click", () => generateQuickImageForEntity(type, activeEntity.id, quickBtn));

        const key = entityKey(type, activeEntity.id);

        const stepBtns = generationPanel.querySelectorAll(".step-btn");
        stepBtns.forEach(btn => {
            btn.addEventListener("click", () => {
                const s = btn.dataset.step || "1";
                lastStepSelected[key] = s;
                renderEntityPreview(type, title);
            });
        });

        const regenBtn = generationPanel.querySelector('[data-action="regenerate"]');
        if (regenBtn) {
            regenBtn.addEventListener("click", () => {
                generateQuickImageForEntity(type, activeEntity.id, regenBtn);
            });
        }

        renderEntityGallery(type, activeEntity.id);
    }

    // Card clicks: switch active entity and update both panels
    if (entities.length) {
        generationPanel.querySelectorAll(".entity-card").forEach(btn => {
            btn.addEventListener("click", () => {
                const id = btn.dataset.entityId;
                state.activeEntity[type] = id;
                renderEntityEditor(type, getEditorTitleForType(type), getEditorSubtitleForType(type));
                renderEntityPreview(type, title);
            });
        });
    }
}


function renderEntityGallery(type, entityId) {
    const galleryEl = document.getElementById("wildcardGallery");
    if (!galleryEl) return;

    const items = loadGallery(type, entityId);

    if (!items.length) {
        galleryEl.innerHTML = `<div class="gallery-empty">No images yet. Use “Quick image” to generate a test render.</div>`;
        return;
    }

    const thumbsHtml = items.map(item => `
        <div class="thumb">
            <img src="${item.url}" alt="preview" loading="lazy">
        </div>
    `).join("");

    galleryEl.innerHTML = `
        <div class="gallery-title">Recent images for this wildcard</div>
        <div class="thumb-grid">
            ${thumbsHtml}
        </div>
    `;

    galleryEl.querySelectorAll("img").forEach(img => {
        img.addEventListener("click", () => {
            window.open(img.src, "_blank");
        });
    });
}

function buildWildcardPreviewSnippet(entity) {
    const lines = [
        "// mapping (tag + two descriptions)",
        ` ${entity.tag}:${entity.desc1 || ""}:${entity.desc2 || ""}`,
        "",
        "// image_lora_mapping example line",
    ];

    if (entity.imageLoras && entity.imageLoras.length) {
        const imgTokens = entity.imageLoras.map(l => {
            const s = (l.strength || l.strength === 0) ? `@${l.strength}` : "";
            return `${l.path}${s}`;
        }).join(", ");
        lines.push(` ${entity.tag}: ${imgTokens}`);
    } else {
        lines.push(" // (no image LoRAs)");
    }

    lines.push("", "// lora_mapping (WAN) example line");

    if (entity.wanLoras && entity.wanLoras.length) {
        const wanTokens = entity.wanLoras.map(l => {
            const s = (l.strength || l.strength === 0) ? `@${l.strength}` : "";
            const low = l.lowmem ? ":lowmem" : "";
            return `${l.path}${s}${low}`;
        }).join(", ");
        lines.push(` ${entity.tag}: ${wanTokens}`);
    } else {
        lines.push(" // (no WAN LoRAs)");
    }

    lines.push(
        "",
        "// Resulting LoRA stacks at runtime:",
        "// image_loras → LORA_STACK"
    );

    if (entity.imageLoras && entity.imageLoras.length) {
        entity.imageLoras.forEach(l => {
            lines.push(`  <lora:${l.path}:${l.strength || 1.0}>`);
        });
    } else {
        lines.push("  (none)");
    }

    lines.push("// wan_loras → WANVIDLORA list");
    if (entity.wanLoras && entity.wanLoras.length) {
        entity.wanLoras.forEach(l => {
            lines.push(`  ${l.path}@${l.strength || 1.0}${l.lowmem ? " (lowmem)" : ""}`);
        });
    } else {
        lines.push("  (none)");
    }

    return lines.map(escapeHtml).join("\n");
}

// ---------------------- Quick image generator ----------------------

async function generateQuickImageForEntity(type, entityId, buttonEl) {
    const apiRun = $("#cfg-api").value.trim() || "http://127.0.0.1:9000/api/run";
    const comfy  = $("#cfg-comfy-url").value.trim() || "http://127.0.0.1:8188";
    if (!apiRun || !comfy) {
        alert("Please configure backend API and ComfyUI URL first.");
        return;
    }

    const entityList = loadEntities(type);
    const entity = entityList.find(e => e.id === entityId);
    if (!entity) {
        alert("Entity not found.");
        return;
    }

    // Load all wildcards
    const libs = {
        styles:     loadEntities("styles"),
        characters: loadEntities("characters"),
        locations:  loadEntities("locations"),
        actions:    loadEntities("actions")
    };

    // Must have at least one Style wildcard
    const styleLib = libs.styles || [];
    if (styleLib.length === 0) {
        alert("You need at least one Style wildcard before generating images.");
        return;
    }

    // 1) Determine currently active Style (for checkpoint)
    const activeStyleId = state.activeEntity?.styles;
    const selectedStyle = styleLib.find(s => s.id === activeStyleId) || styleLib[0];
    const styleCheckpoint = (selectedStyle.checkpoint || "").trim();

    // 2) Build mappings
    const mappingStyles  = buildBranchingWildcardMapping(libs);
    const mappingActions = buildActionsMapping(libs);
    const imageLoraMapping = buildImageLoraMapping(libs);
    const wanLoraMapping   = buildWanLoraMapping(libs);

    // 3) Path logic (same as before)
    const tag = (entity.tag || "").trim();
    if (!tag) {
        alert("Selected entity has no wildcard tag.");
        return;
    }
    const bwPath = `*/${tag}`;
    const isLocationEntity = (type === "locations");
    const primaryPath  = isLocationEntity ? null : bwPath;
    const locationPath = isLocationEntity ? bwPath : null;

    // 4) Always include checkpoint from selected style
    const checkpoint = styleCheckpoint || null;

    // 5) Params
    const params = {
        seed: -1,
        width: 768,
        height: 1360,
        fps: 16,
        frames: 77,
        output_prefix: null,
        mapping_styles: mappingStyles,
        mapping_actions: mappingActions,
        image_lora_mapping: imageLoraMapping,
        lora_mapping: wanLoraMapping,
        path: primaryPath,
        location_path: locationPath,
        positive_prompt: "",
        negative_prompt: "",
        checkpoint: checkpoint,
        loras: null
    };

    // 6) Run backend job
    buttonEl.disabled = true;
    const oldText = buttonEl.textContent;
    buttonEl.textContent = "Generating…";

    try {
        const res = await fetch(apiRun, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-comfyui-url": comfy
            },
            body: JSON.stringify({ stage: "image_first", params })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

        const outs = data.outputs || [];
        if (!Array.isArray(outs) || outs.length === 0) {
            alert("No outputs returned from backend (still running or no images found).");
        } else {
            let gallery = loadGallery(type, entityId);
            outs.forEach(url => gallery = addImageToGallery(type, entityId, url));
            renderEntityGallery(type, entityId);
        }
    } catch (err) {
        console.error(err);
        alert("Error talking to backend: " + err.message);
    } finally {
        buttonEl.disabled = false;
        buttonEl.textContent = oldText;
    }
}



// ---------------------- Storyboard builder ---------------------------------

function renderStoryboardEditor() {
    const styles = loadEntities("styles");
    const characters = loadEntities("characters");
    const locations = loadEntities("locations");
    const actions = loadEntities("actions");

    controlPanel.innerHTML = `
        <div class="panel-header">
            <div class="panel-title">Storyboard Builder</div>
            <div class="panel-subtitle">Combine style, character, location & action tags (with LoRAs) into shot definitions.</div>
        </div>
        <div class="panel-body">
            <form class="entity-form" id="storyboardForm">
                <div class="entity-form-row">
                    <label>Shot label</label>
                    <input name="shotLabel" type="text" placeholder="e.g. Shot 01 - Opening" />
                </div>

                <div class="entity-form-row">
                    <label>Style</label>
                    ${renderEntitySelect("styleId", styles)}
                </div>

                <div class="entity-form-row">
                    <label>Character</label>
                    ${renderEntitySelect("characterId", characters)}
                </div>

                <div class="entity-form-row">
                    <label>Location</label>
                    ${renderEntitySelect("locationId", locations)}
                </div>

                <div class="entity-form-row">
                    <label>Action</label>
                    ${renderEntitySelect("actionId", actions)}
                </div>

                <div class="entity-form-row">
                    <label>Extra prompt notes (optional)</label>
                    <textarea name="notes" placeholder="Beat notes, timing, camera cuts, transitions..."></textarea>
                </div>

                <div class="entity-form-actions">
                    <button type="submit" class="btn btn-primary">Add Shot</button>
                    <button type="button" class="btn btn-ghost" id="clearStoryboardBtn">Clear All Shots</button>
                </div>
            </form>
        </div>
        <div class="control-panel-tabs">
            <div class="control-mini-tab active" data-mini-tab="shots"></div>
            <div class="control-mini-tab" data-mini-tab="sequence"></div>
            <div class="control-mini-tab" data-mini-tab="export"></div>
        </div>
    `;

    const form = document.getElementById("storyboardForm");
    form.addEventListener("submit", handleStoryboardSubmit);

    const clearBtn = document.getElementById("clearStoryboardBtn");
    clearBtn.addEventListener("click", () => {
        if (confirm("Clear all storyboard shots?")) {
            state.storyboardShots = [];
            saveStoryboardShots(state.storyboardShots);
            renderStoryboardPreview();
        }
    });
}

function renderEntitySelect(name, list) {
    if (!list.length) {
        return `<select name="${name}" disabled><option value="">No entries yet</option></select>`;
    }

    const options = list
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(e => `<option value="${e.id}">${escapeHtml(e.name)} (${escapeHtml(e.tag)})</option>`)
        .join("");

    return `<select name="${name}">${options}</select>`;
}

function handleStoryboardSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;

    const shot = {
        id: `shot_${Date.now().toString(36)}`,
        label: form.shotLabel.value.trim() || `Shot ${state.storyboardShots.length + 1}`,
        styleId: form.styleId.value || null,
        characterId: form.characterId.value || null,
        locationId: form.locationId.value || null,
        actionId: form.actionId.value || null,
        notes: form.notes.value.trim()
    };

    state.storyboardShots.push(shot);
    saveStoryboardShots(state.storyboardShots);

    form.reset();
    renderStoryboardPreview();
}

function renderStoryboardPreview() {
    const styles = loadEntities("styles");
    const characters = loadEntities("characters");
    const locations = loadEntities("locations");
    const actions = loadEntities("actions");

    function lookup(list, id) {
        return list.find(e => e.id === id) || null;
    }

    const rows = state.storyboardShots.map((shot, index) => {
        const style = lookup(styles, shot.styleId);
        const character = lookup(characters, shot.characterId);
        const location = lookup(locations, shot.locationId);
        const action = lookup(actions, shot.actionId);

        const textParts = [];
        if (style) textParts.push(style.desc1 || style.tag);
        if (character) textParts.push(character.desc1 || character.tag);
        if (location) textParts.push(location.desc1 || location.tag);
        if (action) textParts.push(action.desc1 || action.tag);
        if (shot.notes) textParts.push(shot.notes);

        const combinedPrompt = textParts.join(" | ");

        return `
            <tr>
                <td>${index + 1}</td>
                <td>${escapeHtml(shot.label)}</td>
                <td>${escapeHtml(style ? style.tag : "-")}</td>
                <td>${escapeHtml(character ? character.tag : "-")}</td>
                <td>${escapeHtml(location ? location.tag : "-")}</td>
                <td>${escapeHtml(action ? action.tag : "-")}</td>
                <td>${escapeHtml(combinedPrompt)}</td>
            </tr>
        `;
    }).join("");

    generationPanel.innerHTML = `
        <div class="generation-header">
            <div>
                <div class="generation-title">Storyboard Shots</div>
                <div class="generation-subtitle">
                    Debug view of each shot with tags and descriptions.
                </div>
            </div>
            <div class="pill">${state.storyboardShots.length || 0} shots</div>
        </div>

        <div class="generation-body">
            <table class="storyboard-table">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Label</th>
                        <th>Style</th>
                        <th>Character</th>
                        <th>Location</th>
                        <th>Action</th>
                        <th>Combined prompt</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows || `<tr><td colspan="7" style="padding:0.6rem 0.8rem;">No shots yet. Create one in the left panel.</td></tr>`}
                </tbody>
            </table>
        </div>
    `;
}

// ---------------------- Utilities ------------------------------------------

function escapeHtml(str) {
    if (str == null) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}
