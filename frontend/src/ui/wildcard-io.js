/**
 * wildcard-io.js — BranchingWildcard format import/export parsers and UI dialogs.
 */
window.SB = window.SB || {};

// ---- Wildcard Import/Export ----

/**
 * Parse a single segment "tag:desc1:desc2" into {tag, desc1, desc2}.
 * A bare tag without colon (e.g. "Profession") returns {tag, desc1:"", desc2:""}.
 */
SB._parseSegment = function (seg) {
    seg = seg.trim();
    if (!seg) return null;
    var colonIdx = seg.indexOf(":");
    if (colonIdx <= 0) {
        return { tag: seg, desc1: "", desc2: "" };
    }
    var tag = seg.slice(0, colonIdx).trim();
    var rest = seg.slice(colonIdx + 1);
    var desc1 = "", desc2 = "";
    var lastColonIdx = rest.lastIndexOf(":");
    if (lastColonIdx > 0) {
        desc1 = rest.slice(0, lastColonIdx).trim();
        desc2 = rest.slice(lastColonIdx + 1).trim();
    } else {
        desc1 = rest.trim();
    }
    if (desc1.endsWith(",")) desc1 = desc1.slice(0, -1).trim();
    if (desc2.endsWith(",")) desc2 = desc2.slice(0, -1).trim();
    return tag ? { tag: tag, desc1: desc1, desc2: desc2 } : null;
};

/**
 * Parse a BranchingWildcard-format string into a tree of entity objects.
 *
 * The BW node format uses ">" to separate levels and "|" for alternatives:
 *   a|b|c>1|2|3          — many-to-many: all of a,b,c parent all of 1,2,3
 *   Characters:>Tavalyn:desc|Vaelira:desc|
 *   Tavalyn:desc,>Profession|outfit1:desc|
 *   a|b>x:desc|y:desc>p|q   — multi-level chaining on one line
 *
 * Returns { typeName, entities: [{tag, desc1, desc2, children: [...], _parentTag}] }
 */
SB._parseWildcardString = function (input) {
    if (!input || !input.trim()) return { typeName: null, entities: [] };

    var lines = input.trim().split("\n").filter(function (l) { return l.trim().length > 0; });
    var typeName = null;
    var entityMap = {};  // tag → parsed entity
    var topLevel = [];

    // Type aliases for header detection
    var _typeAliases = {
        "styles": "styles", "style": "styles",
        "characters": "characters", "character": "characters", "char": "characters",
        "locations": "locations", "location": "locations", "loc": "locations",
        "actions": "actions", "action": "actions", "poses": "actions", "pose": "actions"
    };

    // Helper: ensure an entity exists in entityMap; returns it.
    function ensureEntity(parsed) {
        if (!parsed || !parsed.tag) return null;
        if (entityMap[parsed.tag]) {
            // Update desc if this reference has one and the existing doesn't
            if (parsed.desc1 && !entityMap[parsed.tag].desc1) {
                entityMap[parsed.tag].desc1 = parsed.desc1;
            }
            if (parsed.desc2 && !entityMap[parsed.tag].desc2) {
                entityMap[parsed.tag].desc2 = parsed.desc2;
            }
            return entityMap[parsed.tag];
        }
        parsed.children = parsed.children || [];
        parsed._parentTag = parsed._parentTag || null;
        entityMap[parsed.tag] = parsed;
        return parsed;
    }

    lines.forEach(function (line) {
        line = line.trim();

        // Split by ">" to get levels: the BW node supports multi-level on one line
        // e.g. "a|b>x|y>p|q" means a,b → x,y → p,q
        var gtIdx = line.indexOf(">");
        if (gtIdx < 0) {
            // No ">" — treat as flat entities: tag:desc1:desc2|tag2:desc1:desc2|
            var segs = line.split("|").filter(function (s) { return s.trim().length > 0; });
            segs.forEach(function (seg) {
                var parsed = SB._parseSegment(seg);
                if (parsed && !entityMap[parsed.tag]) {
                    parsed.children = [];
                    parsed._parentTag = null;
                    entityMap[parsed.tag] = parsed;
                    topLevel.push(parsed);
                }
            });
            return;
        }

        // Split into levels by ">"
        // BW node: segments = [seg.strip() for seg in line.split(">") if seg.strip()]
        var levels = line.split(">").map(function (s) { return s.trim(); }).filter(Boolean);
        if (!levels.length) return;

        // Parse each level into an array of parsed segments
        var parsedLevels = levels.map(function (levelStr) {
            return levelStr.split("|")
                .filter(function (s) { return s.trim().length > 0; })
                .map(function (s) { return SB._parseSegment(s); })
                .filter(Boolean);
        });

        // Check if the first level is a type header (single tag, no desc, matches type alias)
        var firstLevel = parsedLevels[0];
        if (firstLevel.length === 1 && !firstLevel[0].desc1 && !firstLevel[0].desc2) {
            var resolved = _typeAliases[firstLevel[0].tag.toLowerCase()] || null;
            if (!typeName && resolved) {
                typeName = resolved;
                // The children of the type header are the second level
                if (parsedLevels.length > 1) {
                    parsedLevels[1].forEach(function (parsed) {
                        var ent = ensureEntity(parsed);
                        if (ent && topLevel.indexOf(ent) < 0) topLevel.push(ent);
                    });
                }
                // If there are more levels after the second, connect them
                for (var k = 1; k < parsedLevels.length - 1; k++) {
                    parsedLevels[k].forEach(function (parentParsed) {
                        var parentEnt = ensureEntity(parentParsed);
                        if (!parentEnt) return;
                        parsedLevels[k + 1].forEach(function (childParsed) {
                            var childEnt = ensureEntity(childParsed);
                            if (childEnt && parentEnt.children.indexOf(childEnt) < 0) {
                                parentEnt.children.push(childEnt);
                            }
                        });
                    });
                }
                return;
            }
        }

        // Normal branching line: connect each level to the next (many-to-many)
        // First, ensure all entities in the first level are in topLevel if not already children
        firstLevel.forEach(function (parsed) {
            var ent = ensureEntity(parsed);
            if (ent && !ent._parentTag && topLevel.indexOf(ent) < 0) {
                topLevel.push(ent);
            }
        });

        // Connect consecutive levels
        for (var i = 0; i < parsedLevels.length - 1; i++) {
            var parents = parsedLevels[i];
            var children = parsedLevels[i + 1];
            parents.forEach(function (parentParsed) {
                var parentEnt = ensureEntity(parentParsed);
                if (!parentEnt) return;
                children.forEach(function (childParsed) {
                    var childEnt = ensureEntity(childParsed);
                    if (!childEnt) return;
                    // Mark child as having a parent (for topLevel filtering)
                    if (!childEnt._parentTag) childEnt._parentTag = parentEnt.tag;
                    // Add to parent's children (deduplicated)
                    if (parentEnt.children.indexOf(childEnt) < 0) {
                        parentEnt.children.push(childEnt);
                    }
                });
            });
        }
    });

    // Remove entities from topLevel if they're children of another entity
    topLevel = topLevel.filter(function (ent) {
        // Keep if no entity in entityMap has this as a child
        for (var key in entityMap) {
            var e = entityMap[key];
            if (e !== ent && e.children && e.children.indexOf(ent) >= 0) return false;
        }
        return true;
    });

    return { typeName: typeName, entities: topLevel };
};

/**
 * Export all entities of a type to a BranchingWildcard-format string.
 * Uses childTags to build hierarchy.
 * Groups parents with identical childTags into many-to-many lines: a|b>1|2|3
 */
SB._exportWildcardString = function (type) {
    var entities = SB.loadEntities(type);
    var label = type.charAt(0).toUpperCase() + type.slice(1);
    if (!entities.length) return label + ":>";

    var tagToEntity = {};
    entities.forEach(function (e) { tagToEntity[e.tag] = e; });

    // Find root entities: not listed in any entity's childTags
    var allChildTags = {};
    entities.forEach(function (e) {
        if (e.childTags && e.childTags.length) {
            e.childTags.forEach(function (t) { allChildTags[t] = true; });
        }
    });
    var roots = entities.filter(function (e) { return !allChildTags[e.tag]; });

    var lines = [];

    // First line: type header with root entities
    var rootParts = roots.map(function (e) {
        var s = e.tag;
        if (e.desc1) s += ":" + e.desc1;
        if (e.desc2) s += ":" + e.desc2;
        return s;
    });
    lines.push(label + ":>" + rootParts.join("|") + "|");

    // Group parents by identical childTags sets for compact many-to-many output.
    // Key = sorted childTags joined by "|", Value = [entity, ...]
    var childTagGroups = {};
    var exportedChildren = {};  // track which child sets we've already recursed into

    entities.forEach(function (e) {
        if (!e.childTags || !e.childTags.length) return;
        var key = e.childTags.slice().sort().join("|");
        if (!childTagGroups[key]) childTagGroups[key] = [];
        childTagGroups[key].push(e);
    });

    function formatEntity(e) {
        var s = e.tag;
        if (e.desc1) s += ":" + e.desc1;
        if (e.desc2) s += ":" + e.desc2;
        return s;
    }

    // Emit grouped lines and recurse
    var emitted = {};
    function emitGroup(group) {
        var key = group[0].childTags.slice().sort().join("|");
        if (emitted[key]) return;
        emitted[key] = true;

        // Build parent side: parent1:desc|parent2:desc
        var parentParts = group.map(function (e) { return formatEntity(e); });

        // Build child side: child1:desc|child2:desc
        var childParts = group[0].childTags.map(function (ct) {
            var child = tagToEntity[ct];
            return child ? formatEntity(child) : ct;
        });

        lines.push(parentParts.join("|") + ">" + childParts.join("|") + "|");

        // Recurse into children that themselves have childTags
        group[0].childTags.forEach(function (ct) {
            var child = tagToEntity[ct];
            if (child && child.childTags && child.childTags.length) {
                var childKey = child.childTags.slice().sort().join("|");
                var childGroup = childTagGroups[childKey];
                if (childGroup) emitGroup(childGroup);
            }
        });
    }

    // Start from roots, emit their groups
    roots.forEach(function (r) {
        if (r.childTags && r.childTags.length) {
            var key = r.childTags.slice().sort().join("|");
            var group = childTagGroups[key];
            if (group) emitGroup(group);
        }
    });

    // Emit any remaining groups not reached from roots (shared entities)
    Object.keys(childTagGroups).forEach(function (key) {
        if (!emitted[key]) emitGroup(childTagGroups[key]);
    });

    return lines.join("\n");
};

/**
 * Show the import review dialog.
 */
SB._showImportReview = function (type, parsed) {
    var existing = SB.loadEntities(type);
    var existingTags = {};
    existing.forEach(function (e) { existingTags[e.tag.toLowerCase()] = e; });

    // Flatten hierarchy into review items with depth + parentTag info
    var items = [];
    var visited = {};
    function flattenEntities(list, parentTag, depth) {
        list.forEach(function (pe) {
            if (visited[pe.tag]) return; // avoid duplicates for shared entities
            visited[pe.tag] = true;
            var conflict = existingTags[pe.tag.toLowerCase()] || null;
            items.push({
                tag: pe.tag,
                desc1: pe.desc1 || "",
                desc2: pe.desc2 || "",
                parentTag: parentTag,
                depth: depth,
                conflict: conflict,
                keep: true,
                action: conflict ? "skip" : "add",
                hasChildren: pe.children && pe.children.length > 0,
                childTags: pe.children ? pe.children.map(function (c) { return c.tag; }) : [],
            });
            if (pe.children && pe.children.length) {
                flattenEntities(pe.children, pe.tag, depth + 1);
            }
        });
    }
    flattenEntities(parsed.entities, null, 0);

    var overlay = document.createElement("div");
    overlay.className = "import-review-overlay";
    var esc = SB.escapeHtml;
    var labelStr = type.charAt(0).toUpperCase() + type.slice(1);

    var html = '<div class="import-review-modal">' +
        '<div class="import-review-header">' +
            '<h3>Import ' + esc(labelStr) + '</h3>' +
            '<span class="import-review-count">' + items.length + ' entities found</span>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div class="import-review-controls">' +
            '<button class="btn btn-ghost btn-small" data-action="select-all">Select All</button>' +
            '<button class="btn btn-ghost btn-small" data-action="deselect-all">Deselect All</button>' +
        '</div>' +
        '<div class="import-review-list">';

    items.forEach(function (item, idx) {
        var conflictBadge = item.conflict ? '<span class="import-conflict-badge">Exists</span>' : "";
        var conflictActions = item.conflict ?
            '<div class="import-conflict-actions">' +
                '<label><input type="radio" name="conflict_' + idx + '" value="skip" checked /> Skip</label>' +
                '<label><input type="radio" name="conflict_' + idx + '" value="overwrite" /> Overwrite</label>' +
            '</div>' : "";
        var indent = item.depth * 1.5;
        var childBadge = item.hasChildren ? '<span class="import-child-badge">' + item.childTags.length + ' children</span>' : '';
        var descDisplay = item.desc1 ? esc(item.desc1.length > 120 ? item.desc1.slice(0, 120) + "\u2026" : item.desc1) : '<em style="opacity:0.4">shared reference</em>';

        html += '<div class="import-review-item" data-idx="' + idx + '" style="padding-left:' + (1 + indent) + 'rem">' +
            '<label class="import-review-check"><input type="checkbox" ' + (item.keep ? 'checked' : '') + ' data-role="keep" /></label>' +
            '<div class="import-review-info">' +
                '<div class="import-review-tag">' + esc(item.tag) + conflictBadge + childBadge + '</div>' +
                '<div class="import-review-desc">' + descDisplay + '</div>' +
                (item.desc2 ? '<div class="import-review-desc import-review-desc2">' + esc(item.desc2.length > 80 ? item.desc2.slice(0, 80) + "\u2026" : item.desc2) + '</div>' : '') +
                conflictActions +
            '</div>' +
        '</div>';
    });

    html += '</div>' +
        '<div class="import-review-footer">' +
            '<button class="btn btn-ghost" data-action="cancel">Cancel</button>' +
            '<button class="btn btn-primary" data-action="confirm">Import Selected</button>' +
        '</div></div>';

    overlay.innerHTML = html;
    document.body.appendChild(overlay);

    overlay.querySelector(".import-review-close").addEventListener("click", function () { overlay.remove(); });
    overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('[data-action="select-all"]').addEventListener("click", function () {
        overlay.querySelectorAll('[data-role="keep"]').forEach(function (cb) { cb.checked = true; });
    });
    overlay.querySelector('[data-action="deselect-all"]').addEventListener("click", function () {
        overlay.querySelectorAll('[data-role="keep"]').forEach(function (cb) { cb.checked = false; });
    });
    overlay.querySelector('[data-action="cancel"]').addEventListener("click", function () { overlay.remove(); });

    overlay.querySelector('[data-action="confirm"]').addEventListener("click", function () {
        var list = SB.loadEntities(type);
        var tagMap = {};
        list.forEach(function (e) { tagMap[e.tag.toLowerCase()] = e; });

        var added = 0, overwritten = 0, skipped = 0;

        // First pass: create/update all entities
        overlay.querySelectorAll(".import-review-item").forEach(function (row) {
            var idx = parseInt(row.dataset.idx, 10);
            var item = items[idx];
            var keepCb = row.querySelector('[data-role="keep"]');
            if (!keepCb || !keepCb.checked) { skipped++; return; }

            var existingEnt = tagMap[item.tag.toLowerCase()];
            if (existingEnt) {
                var conflictRadio = row.querySelector('input[name="conflict_' + idx + '"]:checked');
                var action = conflictRadio ? conflictRadio.value : "skip";
                if (action === "skip") { skipped++; return; }
                existingEnt.desc1 = item.desc1 || existingEnt.desc1;
                if (item.desc2) existingEnt.desc2 = item.desc2;
                if (item.childTags.length) existingEnt.childTags = item.childTags;
                existingEnt.updatedAt = Date.now();
                overwritten++;
            } else {
                var newEntity = {
                    id: type + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
                    name: item.tag.charAt(0).toUpperCase() + item.tag.slice(1).replace(/_/g, " "),
                    tag: item.tag,
                    desc1: item.desc1,
                    desc2: item.desc2 || "",
                    notes: "",
                    checkpoint: "",
                    imageLoras: [],
                    wanLoras: [],
                    childTags: item.childTags,
                    createdAt: Date.now(),
                };
                list.push(newEntity);
                tagMap[item.tag.toLowerCase()] = newEntity;
                added++;
            }
        });

        SB.saveEntities(type, list);
        overlay.remove();

        SB.renderEntityEditor(type, SB.getEditorTitleForType(type), SB.getEditorSubtitleForType(type));
        SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));

        alert("Import complete: " + added + " added, " + overwritten + " overwritten, " + skipped + " skipped.");
    });
};

/**
 * Show import dialog — textarea for pasting wildcard string.
 */
SB._showImportDialog = function (type) {
    var overlay = document.createElement("div");
    overlay.className = "import-review-overlay";
    var label = type.charAt(0).toUpperCase() + type.slice(1);

    overlay.innerHTML = '<div class="import-review-modal import-paste-modal">' +
        '<div class="import-review-header">' +
            '<h3>Import ' + SB.escapeHtml(label) + '</h3>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div class="import-paste-body">' +
            '<p>Paste a BranchingWildcard-format string:</p>' +
            '<textarea id="importWildcardText" rows="8" placeholder="tag:desc,>child1:desc|child2:desc|" style="width:100%;font-family:monospace;font-size:0.85rem;"></textarea>' +
        '</div>' +
        '<div class="import-review-footer">' +
            '<button class="btn btn-ghost" data-action="cancel">Cancel</button>' +
            '<button class="btn btn-primary" data-action="parse">Review Import</button>' +
        '</div></div>';

    document.body.appendChild(overlay);
    overlay.querySelector(".import-review-close").addEventListener("click", function () { overlay.remove(); });
    overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('[data-action="cancel"]').addEventListener("click", function () { overlay.remove(); });

    overlay.querySelector('[data-action="parse"]').addEventListener("click", function () {
        var text = document.getElementById("importWildcardText").value;
        var parsed = SB._parseWildcardString(text);
        if (!parsed.entities.length) {
            alert("No entities found. Expected format: tag:desc,>child1|child2|");
            return;
        }
        overlay.remove();
        SB._showImportReview(type, parsed);
    });
};

/**
 * Show export dialog — textarea with the wildcard string for copying.
 */
SB._showExportDialog = function (type) {
    var exportStr = SB._exportWildcardString(type);
    var overlay = document.createElement("div");
    overlay.className = "import-review-overlay";
    var label = type.charAt(0).toUpperCase() + type.slice(1);

    overlay.innerHTML = '<div class="import-review-modal import-paste-modal">' +
        '<div class="import-review-header">' +
            '<h3>Export ' + SB.escapeHtml(label) + '</h3>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div class="import-paste-body">' +
            '<p>Copy this BranchingWildcard-format string:</p>' +
            '<textarea id="exportWildcardText" rows="8" style="width:100%;font-family:monospace;font-size:0.85rem;" readonly>' + SB.escapeHtml(exportStr) + '</textarea>' +
        '</div>' +
        '<div class="import-review-footer">' +
            '<button class="btn btn-ghost" data-action="close">Close</button>' +
            '<button class="btn btn-primary" data-action="copy">Copy to Clipboard</button>' +
        '</div></div>';

    document.body.appendChild(overlay);
    overlay.querySelector(".import-review-close").addEventListener("click", function () { overlay.remove(); });
    overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('[data-action="close"]').addEventListener("click", function () { overlay.remove(); });

    overlay.querySelector('[data-action="copy"]').addEventListener("click", function () {
        var ta = document.getElementById("exportWildcardText");
        ta.select();
        navigator.clipboard.writeText(ta.value).then(function () {
            overlay.querySelector('[data-action="copy"]').textContent = "Copied!";
            setTimeout(function () { overlay.remove(); }, 800);
        }).catch(function () {
            document.execCommand("copy");
            overlay.querySelector('[data-action="copy"]').textContent = "Copied!";
        });
    });
};

// ---- LoRA Bulk Import ----

/**
 * Parse a LoRA import string into an array of {tag, loras: [{path, strength}]}.
 *
 * Format (one entity per line):
 *   TAG:path\to\lora.safetensors@0.85,path\to\other.safetensors
 *   TAG2:lora_a.safetensors@0.6,lora_b.safetensors@0.5
 *
 * - TAG matches an entity's `tag` field (case-insensitive lookup)
 * - Each LoRA entry is comma-separated
 * - Optional @strength suffix (default 1.0)
 * - Backslashes and forward slashes both accepted
 */
SB._parseLoraImportString = function (input) {
    if (!input || !input.trim()) return [];
    var lines = input.trim().split("\n").filter(function (l) { return l.trim().length > 0; });
    var results = [];

    lines.forEach(function (line) {
        line = line.trim();
        var colonIdx = line.indexOf(":");
        if (colonIdx <= 0) return; // no tag found

        var tag = line.slice(0, colonIdx).trim();
        var rest = line.slice(colonIdx + 1).trim();
        if (!tag || !rest) return;

        // Split by comma to get individual LoRA entries
        var parts = rest.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
        var loras = [];

        parts.forEach(function (part) {
            var atIdx = part.lastIndexOf("@");
            var path, strength = 1.0;
            if (atIdx > 0) {
                path = part.slice(0, atIdx).trim();
                var s = parseFloat(part.slice(atIdx + 1));
                strength = isNaN(s) ? 1.0 : s;
            } else {
                path = part.trim();
            }
            if (path) loras.push({ path: path, strength: strength });
        });

        if (loras.length) results.push({ tag: tag, loras: loras });
    });

    return results;
};

/**
 * Show the LoRA import dialog — textarea for pasting, then a review step.
 */
SB._showLoraImportDialog = function (type) {
    var overlay = document.createElement("div");
    overlay.className = "import-review-overlay";
    var label = type.charAt(0).toUpperCase() + type.slice(1);
    var esc = SB.escapeHtml;

    overlay.innerHTML = '<div class="import-review-modal import-paste-modal">' +
        '<div class="import-review-header">' +
            '<h3>Import LoRAs — ' + esc(label) + '</h3>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div class="import-paste-body">' +
            '<p style="margin:0 0 0.5rem;font-size:0.82rem;opacity:0.7;">One entity per line: <code>TAG:path@strength,path@strength,…</code></p>' +
            '<textarea id="importLoraText" rows="10" placeholder="LPOTE:illustrious\\Rapscallion.safetensors@.85,illustrious\\Anime_in_real.safetensors\nincothflat:illustrious\\Incase.safetensors@.6,illustrious\\bimbofication.safetensors@.5" style="width:100%;font-family:monospace;font-size:0.82rem;"></textarea>' +
            '<div style="margin-top:0.5rem;">' +
                '<label style="font-size:0.82rem;display:flex;align-items:center;gap:0.35rem;">' +
                    '<input type="radio" name="loraImportMode" value="replace" checked /> Replace existing LoRAs' +
                '</label>' +
                '<label style="font-size:0.82rem;display:flex;align-items:center;gap:0.35rem;">' +
                    '<input type="radio" name="loraImportMode" value="merge" /> Merge (add new, skip duplicates)' +
                '</label>' +
            '</div>' +
        '</div>' +
        '<div class="import-review-footer">' +
            '<button class="btn btn-ghost" data-action="cancel">Cancel</button>' +
            '<button class="btn btn-primary" data-action="review">Review</button>' +
        '</div></div>';

    document.body.appendChild(overlay);
    overlay.querySelector(".import-review-close").addEventListener("click", function () { overlay.remove(); });
    overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('[data-action="cancel"]').addEventListener("click", function () { overlay.remove(); });

    overlay.querySelector('[data-action="review"]').addEventListener("click", function () {
        var text = document.getElementById("importLoraText").value;
        var modeRadio = overlay.querySelector('input[name="loraImportMode"]:checked');
        var mode = modeRadio ? modeRadio.value : "replace";
        var parsed = SB._parseLoraImportString(text);
        if (!parsed.length) {
            alert("No LoRA entries found. Expected format: TAG:path@strength,path,...");
            return;
        }
        overlay.remove();
        SB._showLoraImportReview(type, parsed, mode);
    });
};

/**
 * LoRA import review dialog — shows matched/unmatched tags, lets user confirm.
 */
SB._showLoraImportReview = function (type, parsed, mode) {
    var entities = SB.loadEntities(type);
    var tagMap = {};
    entities.forEach(function (e) { tagMap[e.tag.toLowerCase()] = e; });

    var esc = SB.escapeHtml;
    var label = type.charAt(0).toUpperCase() + type.slice(1);

    // Build review items
    var items = parsed.map(function (entry) {
        var matched = tagMap[entry.tag.toLowerCase()] || null;
        return {
            tag: entry.tag,
            loras: entry.loras,
            matched: matched,
            keep: !!matched,
        };
    });

    var matchedCount = items.filter(function (i) { return i.matched; }).length;
    var unmatchedCount = items.length - matchedCount;

    var overlay = document.createElement("div");
    overlay.className = "import-review-overlay";

    var html = '<div class="import-review-modal">' +
        '<div class="import-review-header">' +
            '<h3>LoRA Import Review — ' + esc(label) + '</h3>' +
            '<span class="import-review-count">' + matchedCount + ' matched, ' + unmatchedCount + ' unmatched</span>' +
            '<button class="import-review-close">&times;</button>' +
        '</div>' +
        '<div style="padding:0.4rem 1rem;font-size:0.78rem;opacity:0.6;">Mode: ' + (mode === "replace" ? "Replace existing" : "Merge") + '</div>' +
        '<div class="import-review-list">';

    items.forEach(function (item, idx) {
        var statusBadge = item.matched
            ? '<span class="import-conflict-badge" style="background:var(--accent);color:#fff;">Match</span>'
            : '<span class="import-conflict-badge" style="background:#c44;color:#fff;">No match</span>';

        var loraList = item.loras.map(function (l) {
            var name = l.path.replace(/\\/g, "/").split("/").pop().replace(/\.safetensors$/i, "");
            return esc(name) + ' <span style="opacity:0.5">@' + l.strength + '</span>';
        }).join(', ');

        html += '<div class="import-review-item" data-idx="' + idx + '">' +
            '<label class="import-review-check"><input type="checkbox" ' + (item.keep ? 'checked' : '') + ' data-role="keep" ' + (!item.matched ? 'disabled' : '') + '/></label>' +
            '<div class="import-review-info">' +
                '<div class="import-review-tag">' + esc(item.tag) + ' ' + statusBadge + '</div>' +
                '<div class="import-review-desc" style="font-family:monospace;font-size:0.78rem;">' + loraList + '</div>' +
                (item.matched && item.matched.imageLoras && item.matched.imageLoras.length
                    ? '<div class="import-review-desc" style="opacity:0.45;font-size:0.72rem;">Current: ' +
                        item.matched.imageLoras.map(function (l) {
                            var n = l.path.replace(/\\/g, "/").split("/").pop().replace(/\.safetensors$/i, "");
                            return esc(n) + '@' + l.strength;
                        }).join(', ') + '</div>'
                    : '') +
            '</div>' +
        '</div>';
    });

    html += '</div>' +
        '<div class="import-review-footer">' +
            '<button class="btn btn-ghost" data-action="cancel">Cancel</button>' +
            '<button class="btn btn-primary" data-action="confirm">Apply LoRAs</button>' +
        '</div></div>';

    overlay.innerHTML = html;
    document.body.appendChild(overlay);

    overlay.querySelector(".import-review-close").addEventListener("click", function () { overlay.remove(); });
    overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('[data-action="cancel"]').addEventListener("click", function () { overlay.remove(); });

    overlay.querySelector('[data-action="confirm"]').addEventListener("click", function () {
        var list = SB.loadEntities(type);
        var tagMapFresh = {};
        list.forEach(function (e) { tagMapFresh[e.tag.toLowerCase()] = e; });

        var applied = 0, skipped = 0;

        overlay.querySelectorAll(".import-review-item").forEach(function (row) {
            var idx = parseInt(row.dataset.idx, 10);
            var item = items[idx];
            var keepCb = row.querySelector('[data-role="keep"]');
            if (!keepCb || !keepCb.checked || !item.matched) { skipped++; return; }

            var entity = tagMapFresh[item.tag.toLowerCase()];
            if (!entity) { skipped++; return; }

            var newLoras = item.loras.map(function (l) {
                return {
                    id: "imglora_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
                    path: l.path,
                    strength: l.strength,
                };
            });

            if (mode === "replace") {
                entity.imageLoras = newLoras;
            } else {
                // Merge: add only LoRAs whose path doesn't already exist
                var existingPaths = {};
                (entity.imageLoras || []).forEach(function (l) { existingPaths[l.path.toLowerCase()] = true; });
                newLoras.forEach(function (nl) {
                    if (!existingPaths[nl.path.toLowerCase()]) {
                        entity.imageLoras.push(nl);
                    }
                });
            }
            entity.updatedAt = Date.now();
            applied++;
        });

        SB.saveEntities(type, list);
        overlay.remove();

        SB.renderEntityEditor(type, SB.getEditorTitleForType(type), SB.getEditorSubtitleForType(type));
        SB.renderEntityPreview(type, SB.getPreviewTitleForType(type));

        alert("LoRA import: " + applied + " entities updated, " + skipped + " skipped.");
    });
};
