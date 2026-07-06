/**
 * mappings.js – Wildcard mapping builders for BranchingWildcard nodes,
 * plus the shared prompt vocabulary used by the direct (BW-free) path.
 */
window.SB = window.SB || {};

// ---- Direct-path prompt vocabulary (parity with the BW mapping) ----
//
// The BW combined mapping injects a base quality token at its root and
// descriptor text for the composition/angle path segments. The direct path
// reproduces the same text via these tables. Unknown/custom comp or angle
// tags fall back to the raw tag itself, so user-defined entries in the
// settings' compositions/angles lists still contribute prompt text (the BW
// mapping silently dropped those).

SB.BASE_QUALITY_PROMPT = "2d";

SB.COMP_PROMPTS = {
    Full: "full body in frame", portrait: "portrait shot",
    negative: "negative space", iso: "isometric", diorama: "diorama",
};

SB.ANGLE_PROMPTS = {
    side: "view from side", high: "high angle, view from above",
    dutch: "dutch angle", below: "low angle, view from below", pov: "pov",
};

/** Descriptor text for a comp/angle tag; falls back to the raw tag. */
SB.compAnglePrompt = function (tag, table) {
    var t = (tag == null ? "" : String(tag)).trim();
    if (!t) return "";
    return (table && table[t] != null) ? table[t] : t;
};

SB.buildBranchingWildcardMapping = function (libs) {
    const styles     = libs.styles     || [];
    const characters = libs.characters || [];
    const actions    = libs.actions    || [];
    const locations  = libs.locations  || [];

    const styleTags     = styles.map(e => (e.tag || "").trim()).filter(Boolean);
    const characterTags = characters.map(e => (e.tag || "").trim()).filter(Boolean);
    const actionTags    = actions.map(e => (e.tag || "").trim()).filter(Boolean);
    const locationTags  = locations.map(e => (e.tag || "").trim()).filter(Boolean);

    const COMPOSITIONS = ["Full", "portrait", "negative", "iso", "diorama"];
    const ANGLES       = ["side", "high", "dutch", "below", "pov"];

    const lines = [];
    const baseQualityText = "2d,";

    if (styleTags.length) {
        const allChildren = styleTags.concat(["nostyle"]);
        lines.push(`Styles:${baseQualityText}>${allChildren.join("|")}`);

        const styleDescTokens = styleTags.map(tag => {
            const ent = styles.find(s => (s.tag || "").trim() === tag) || {};
            const parts = [(ent.desc1 || "").trim(), (ent.desc2 || "").trim()].filter(Boolean);
            const text = parts.join(", ");
            return text ? `${tag}:${text}` : tag;
        });
        lines.push(`${styleDescTokens.join("|")}|nostyle>${COMPOSITIONS.join("|")}`);
    } else {
        lines.push(`Styles:${baseQualityText}>nostyle`);
        lines.push(`nostyle>${COMPOSITIONS.join("|")}`);
    }

    const compDescTokens = [
        "Full:full body in frame,", "portrait:portrait shot,", "negative:negative space,",
        "iso:isometric,:isometric view.", "diorama:diorama,:diorama view.",
    ];
    lines.push(`${compDescTokens.join("|")}>${ANGLES.join("|")}`);

    const angleDescTokens = [
        "side:view from side,", "high:high angle, view from above,",
        "dutch:dutch angle,", "below:low angle, view from below,", "pov:pov,",
    ];

    if (characterTags.length) {
        const charDescTokens = characterTags.map(tag => {
            const ent = characters.find(c => (c.tag || "").trim() === tag) || {};
            const parts = [(ent.desc1 || "").trim(), (ent.desc2 || "").trim()].filter(Boolean);
            const text = parts.join(", ");
            return text ? `${tag}:${text}` : tag;
        });
        lines.push(`${angleDescTokens.join("|")}>${charDescTokens.join("|")}`);
    } else {
        lines.push(angleDescTokens.join("|"));
    }

    const charChildTags = actionTags.length ? actionTags : locationTags;
    if (characterTags.length && charChildTags.length) {
        characterTags.forEach(tag => {
            const ent = characters.find(c => (c.tag || "").trim() === tag) || {};
            const parts = [(ent.desc1 || "").trim(), (ent.desc2 || "").trim()].filter(Boolean);
            const text = parts.join(", ");
            lines.push(text ? `${tag}:${text}>${charChildTags.join("|")}` : `${tag}>${charChildTags.join("|")}`);
        });
    }
    return lines.filter(Boolean).join("\n");
};

SB.buildActionsMapping = function (libs) {
    const actions    = libs.actions   || [];
    const locations  = libs.locations || [];
    const actionTags   = actions.map(e => (e.tag || "").trim()).filter(Boolean);
    const locationTags = locations.map(e => (e.tag || "").trim()).filter(Boolean);

    const lines = [];

    if (actionTags.length && locationTags.length) {
        actionTags.forEach(tag => {
            const ent = actions.find(a => (a.tag || "").trim() === tag) || {};
            const parts = [(ent.desc1 || "").trim(), (ent.desc2 || "").trim()].filter(Boolean);
            const text = parts.join(", ");
            lines.push(text ? `${tag}:${text}>${locationTags.join("|")}` : `${tag}>${locationTags.join("|")}`);
        });
        locationTags.forEach(tag => {
            const ent = locations.find(l => (l.tag || "").trim() === tag) || {};
            const parts = [(ent.desc1 || "").trim(), (ent.desc2 || "").trim()].filter(Boolean);
            const text = parts.join(", ");
            lines.push(text ? `${tag}:${text}` : tag);
        });
    } else if (actionTags.length) {
        actionTags.forEach(tag => {
            const ent = actions.find(a => (a.tag || "").trim() === tag) || {};
            const parts = [(ent.desc1 || "").trim(), (ent.desc2 || "").trim()].filter(Boolean);
            const text = parts.join(", ");
            lines.push(text ? `${tag}:${text}` : tag);
        });
    } else if (locationTags.length) {
        locationTags.forEach(tag => {
            const ent = locations.find(l => (l.tag || "").trim() === tag) || {};
            const parts = [(ent.desc1 || "").trim(), (ent.desc2 || "").trim()].filter(Boolean);
            const text = parts.join(", ");
            lines.push(text ? `${tag}:${text}` : tag);
        });
    }

    return lines.filter(Boolean).join("\n");
};

SB.buildImageLoraMapping = function (libs) {
    const allEntities = [].concat(libs.styles||[]).concat(libs.characters||[]).concat(libs.locations||[]).concat(libs.actions||[]);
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
        if (parts.length) lines.push(`${tag}:${parts.join(", ")}`);
    });
    return lines.join("\n");
};

// WAN LoRAs are stored as high/low pairs (WAN 2.2 high-noise + low-noise expert
// models each take their own LoRA). `noise` selects which side to emit:
//   "high" → l.highPath (legacy single-path entries fall back here)
//   "low"  → l.lowPath
// Default is "high" so existing callers keep working.
SB.buildWanLoraMapping = function (libs, noise) {
    noise = noise === "low" ? "low" : "high";
    const allEntities = [].concat(libs.styles||[]).concat(libs.characters||[]).concat(libs.locations||[]).concat(libs.actions||[]);
    const lines = [];

    allEntities.forEach(ent => {
        const tag = (ent.tag || "").trim();
        if (!tag) return;
        const list = Array.isArray(ent.wanLoras) ? ent.wanLoras : [];
        if (!list.length) return;
        const parts = list.map(l => {
            if (!l) return null;
            const path = noise === "low" ? (l.lowPath || "") : (l.highPath || l.path || "");
            if (!path) return null;
            let strength = noise === "low" ? l.lowStrength : l.highStrength;
            if (strength == null || strength === "") strength = (l.strength == null || l.strength === "") ? 1.0 : l.strength;
            const lowmem = l.lowmem ? ":lowmem" : "";
            return `${path}@${strength}${lowmem}`;
        }).filter(Boolean);
        if (parts.length) lines.push(`${tag}:${parts.join(", ")}`);
    });
    return lines.join("\n");
};

/**
 * Get the ancestor chain (root-first) for an entity tag within its type.
 * Walks up by finding entities whose childTags include the current tag.
 * Returns an array of ancestor tags, NOT including the entity itself.
 * Used to build valid explicit paths for the BW node, which requires
 * each segment to be a child of the previous one in the tree.
 */
/**
 * Walk up the parent chain for an entity tag.
 * If ancestorIds is provided (comma-separated string of entity IDs from the picker),
 * use that explicit path instead of the ambiguous first-parent scan.
 */
SB._getEntityAncestorChain = function (type, entityTag, ancestorIds) {
    var allEnts = SB.loadEntities(type);

    // If we have explicit ancestor IDs from the picker, use those
    var ids = ancestorIds
        ? ((typeof ancestorIds === "string") ? ancestorIds.split(",").filter(Boolean) : ancestorIds)
        : [];
    if (ids.length) {
        var idToEnt = {};
        allEnts.forEach(function (e) { idToEnt[e.id] = e; });
        var chain = [];
        for (var i = 0; i < ids.length; i++) {
            var ent = idToEnt[ids[i]];
            if (ent && (ent.tag || "").trim() !== entityTag) {
                chain.push((ent.tag || "").trim());
            } else {
                break; // reached the entity itself
            }
        }
        return chain;
    }

    // Fallback: ambiguous walk-up (for legacy code paths without ancestor hints)
    var chain = [];
    var current = entityTag;
    var safety = 20;
    while (safety-- > 0) {
        var parent = null;
        for (var i = 0; i < allEnts.length; i++) {
            if (allEnts[i].childTags && allEnts[i].childTags.indexOf(current) >= 0) {
                parent = allEnts[i];
                break;
            }
        }
        if (!parent) break;
        chain.unshift((parent.tag || "").trim());
        current = (parent.tag || "").trim();
    }
    return chain;
};

/**
 * Resolve a complete entity path by random-walking from the selected entity
 * down through childTags until reaching a leaf. Returns the full chain of
 * entities (objects) from root ancestor through to the randomly chosen leaf.
 *
 * If the entity is a child, ancestors are prepended.
 * If the entity is a leaf (no children), only ancestors + itself are returned.
 * If the entity has children, a random child is picked (recursively).
 *
 * @param {string} type - Entity type ("characters", etc.)
 * @param {object} entity - The selected entity object
 * @param {string} [ancestorIds] - Optional comma-separated ancestor IDs from picker
 *
 * Returns: { chain: [entity, ...], tags: [tag, ...] }
 *   chain = full entity objects from root to leaf
 *   tags  = just the tag strings
 */
SB._resolveEntityPath = function (type, entity, ancestorIds) {
    var allEnts = SB.loadEntities(type);
    var tagToEnt = {};
    allEnts.forEach(function (e) { tagToEnt[(e.tag || "").trim()] = e; });

    var chain = [];
    var entityTag = (entity.tag || "").trim();

    // Walk UP to find ancestors (root first), using explicit path if available
    var ancestors = SB._getEntityAncestorChain(type, entityTag, ancestorIds);
    ancestors.forEach(function (aTag) {
        if (tagToEnt[aTag]) chain.push(tagToEnt[aTag]);
    });

    // Add the selected entity itself
    chain.push(entity);

    // Walk DOWN randomly through childTags to a leaf
    var current = entity;
    var safety = 20;
    while (current && current.childTags && current.childTags.length && safety-- > 0) {
        var childTag = current.childTags[Math.floor(Math.random() * current.childTags.length)];
        var child = tagToEnt[childTag];
        if (!child) break;
        chain.push(child);
        current = child;
    }

    return {
        chain: chain,
        tags: chain.map(function (e) { return (e.tag || "").trim(); }),
    };
};

/**
 * Get the full inherited description for an entity by walking up its parent chain.
 * Parents are entities that list this entity's tag in their childTags.
 * Descriptions accumulate: parent desc + child desc (comma-separated).
 */
SB.getFullDesc = function (type, entity, descField) {
    descField = descField || "desc1";
    var all = SB.loadEntities(type);
    var parts = [];
    var current = entity;
    var safety = 10;
    while (current && safety-- > 0) {
        var desc = (current[descField] || "").trim();
        if (desc) parts.unshift(desc);
        var parent = all.find(function (e) {
            return e.childTags && e.childTags.indexOf(current.tag) >= 0;
        });
        current = parent || null;
    }
    return parts.join(", ");
};

/**
 * Build a single combined mapping string for the one BranchingWildcard node (93).
 * Tree structure: Styles -> Compositions -> Angles -> Characters -> Actions -> Locations
 * Only entity types with entries appear in the chain.
 * Entities with childTags create sub-trees within their type level.
 */
SB.buildCombinedMapping = function (libs) {
    var styles     = libs.styles     || [];
    var characters = libs.characters || [];
    var actions    = libs.actions    || [];
    var locations  = libs.locations  || [];

    var styleTags     = styles.map(function (e) { return (e.tag || "").trim(); }).filter(Boolean);
    var characterTags = characters.map(function (e) { return (e.tag || "").trim(); }).filter(Boolean);
    var actionTags    = actions.map(function (e) { return (e.tag || "").trim(); }).filter(Boolean);
    var locationTags  = locations.map(function (e) { return (e.tag || "").trim(); }).filter(Boolean);

    var COMPOSITIONS = ["Full", "portrait", "negative", "iso", "diorama"];
    var ANGLES       = ["side", "high", "dutch", "below", "pov"];

    var lines = [];
    var baseQualityText = "2d,";

    function getDesc(entList, tag) {
        var ent = entList.find(function (e) { return (e.tag || "").trim() === tag; }) || {};
        var p = [(ent.desc1 || "").trim(), (ent.desc2 || "").trim()].filter(Boolean);
        return p.join(", ");
    }
    function descTokens(tags, entList) {
        return tags.map(function (tag) {
            var t = getDesc(entList, tag);
            return t ? tag + ":" + t : tag;
        });
    }

    // Helper: get root-level tags (not referenced as children by any entity)
    function getRootTags(entList) {
        var allChildTags = {};
        entList.forEach(function (e) {
            if (e.childTags && e.childTags.length) {
                e.childTags.forEach(function (t) { allChildTags[t] = true; });
            }
        });
        return entList.filter(function (e) { return !allChildTags[(e.tag || "").trim()]; })
            .map(function (e) { return (e.tag || "").trim(); }).filter(Boolean);
    }

    // Helper: emit branching lines for entities with childTags (internal hierarchy).
    // Groups parents with identical childTags into many-to-many lines: a|b>1|2|3
    var _emittedLeaves = {};
    function emitChildBranching(entList, nextLevelTags) {
        var emittedGroups = {};  // key(sorted childTags) → true
        var emittedTags = {};    // tag → true (any entity we've processed)

        // Group entities by identical childTags sets
        var groups = {};  // key → [entities]
        entList.forEach(function (e) {
            var tag = (e.tag || "").trim();
            if (!tag || !e.childTags || !e.childTags.length) return;
            var key = e.childTags.slice().sort().join("|");
            if (!groups[key]) groups[key] = [];
            groups[key].push(e);
        });

        // Emit each group as a single many-to-many line
        function emitGroup(key) {
            if (emittedGroups[key]) return;
            emittedGroups[key] = true;
            var group = groups[key];
            if (!group) return;

            // Parent side: parent1:desc|parent2:desc
            var parentTokens = group.map(function (e) {
                var tag = (e.tag || "").trim();
                emittedTags[tag] = true;
                var t = getDesc(entList, tag);
                return t ? tag + ":" + t : tag;
            });

            // Child side: child1:desc|child2:desc
            var childTokens = group[0].childTags.map(function (ct) {
                var child = entList.find(function (e) { return (e.tag || "").trim() === ct; });
                if (!child) return ct;
                var d = getDesc(entList, ct);
                return d ? ct + ":" + d : ct;
            });

            lines.push(parentTokens.join("|") + ">" + childTokens.join("|"));

            // Recurse into children that themselves have childTags
            group[0].childTags.forEach(function (ct) {
                var child = entList.find(function (e) { return (e.tag || "").trim() === ct; });
                if (child && child.childTags && child.childTags.length) {
                    var childKey = child.childTags.slice().sort().join("|");
                    emitGroup(childKey);
                }
            });
        }

        // Start from all groups
        Object.keys(groups).forEach(function (key) { emitGroup(key); });

        // Leaf entities (no childTags) branch to the next entity type level.
        // Group leaves that share the same parent set for compact output.
        if (nextLevelTags && nextLevelTags.length) {
            var leafTags = [];
            entList.forEach(function (e) {
                var tag = (e.tag || "").trim();
                if (!tag || (e.childTags && e.childTags.length)) return;
                if (emittedTags[tag]) return;
                leafTags.push(tag);
                _emittedLeaves[tag] = true;
            });
            if (leafTags.length) {
                var leafTokens = leafTags.map(function (tag) {
                    var t = getDesc(entList, tag);
                    return t ? tag + ":" + t : tag;
                });
                lines.push(leafTokens.join("|") + ">" + nextLevelTags.join("|"));
            }
        }
    }

    // ---- Level 1: Styles root -> style tags ----
    if (styleTags.length) {
        lines.push("Styles:" + baseQualityText + ">" + styleTags.concat(["nostyle"]).join("|"));
        lines.push(descTokens(styleTags, styles).join("|") + "|nostyle>" + COMPOSITIONS.join("|"));
    } else {
        lines.push("Styles:" + baseQualityText + ">nostyle");
        lines.push("nostyle>" + COMPOSITIONS.join("|"));
    }

    // ---- Level 2: Compositions -> Angles ----
    lines.push([
        "Full:full body in frame,", "portrait:portrait shot,", "negative:negative space,",
        "iso:isometric,:isometric view.", "diorama:diorama,:diorama view."
    ].join("|") + ">" + ANGLES.join("|"));

    // ---- Levels 3+: entity chain ----
    var chain = [];
    if (characterTags.length) chain.push({ tags: characterTags, rootTags: getRootTags(characters), ents: characters });
    if (actionTags.length)    chain.push({ tags: actionTags,    rootTags: getRootTags(actions),    ents: actions });
    if (locationTags.length)  chain.push({ tags: locationTags,  rootTags: getRootTags(locations),  ents: locations });

    var angleTokens = [
        "side:view from side,", "high:high angle, view from above,",
        "dutch:dutch angle,", "below:low angle, view from below,", "pov:pov,"
    ];

    if (!chain.length) {
        lines.push(angleTokens.join("|"));
    } else {
        var firstRoots = chain[0].rootTags.length ? chain[0].rootTags : chain[0].tags;
        if (chain.length === 1 && !chain[0].ents.some(function (e) { return e.childTags && e.childTags.length; })) {
            lines.push(angleTokens.join("|") + ">" + descTokens(firstRoots, chain[0].ents).join("|"));
        } else {
            lines.push(angleTokens.join("|") + ">" + firstRoots.join("|"));
        }

        for (var i = 0; i < chain.length; i++) {
            var cur = chain[i];
            var next = (i + 1 < chain.length) ? chain[i + 1] : null;
            var nextRoots = next ? (next.rootTags.length ? next.rootTags : next.tags) : null;

            emitChildBranching(cur.ents, nextRoots);

            if (next) {
                var nextDesc = descTokens(nextRoots, next.ents);
                cur.rootTags.forEach(function (tag) {
                    if (_emittedLeaves[tag]) return;
                    var ent = cur.ents.find(function (e) { return (e.tag || "").trim() === tag; });
                    if (ent && ent.childTags && ent.childTags.length) return;
                    var t = getDesc(cur.ents, tag);
                    lines.push((t ? tag + ":" + t : tag) + ">" + nextDesc.join("|"));
                });
            }
        }
    }

    return lines.filter(Boolean).join("\n");
};

/**
 * Build the wildcard preview snippet showing the full ancestor chain's combined
 * data — descriptions, image LoRAs, WAN LoRAs — accumulated from root to leaf.
 *
 * @param {object} entity   - The currently selected entity
 * @param {string} [type]   - Entity type (uses _entityNavPath for ancestor chain)
 */
SB.buildWildcardPreviewSnippet = function (entity, type) {
    const esc = SB.escapeHtml;

    // Build the chain of entities from root ancestor to selected entity
    var chain = [entity];
    if (type) {
        var navPath = SB._entityNavPath[type] || [];
        if (navPath.length) {
            var allEnts = SB.loadEntities(type);
            var idMap = {};
            allEnts.forEach(function (e) { idMap[e.id] = e; });
            var ancestors = [];
            for (var i = 0; i < navPath.length; i++) {
                var anc = idMap[navPath[i]];
                if (anc && anc.id !== entity.id) ancestors.push(anc);
            }
            chain = ancestors.concat([entity]);
        }
    }

    // Accumulate combined data across the chain
    var allDesc1 = [], allDesc2 = [];
    var allImageLoras = [], allWanLoras = [];
    var pathTags = [];

    chain.forEach(function (ent) {
        pathTags.push((ent.tag || "").trim());
        var d1 = (ent.desc1 || "").trim();
        var d2 = (ent.desc2 || "").trim();
        if (d1) allDesc1.push(d1);
        if (d2) allDesc2.push(d2);
        if (ent.imageLoras && ent.imageLoras.length) {
            ent.imageLoras.forEach(function (l) { allImageLoras.push(l); });
        }
        if (ent.wanLoras && ent.wanLoras.length) {
            ent.wanLoras.forEach(function (l) { allWanLoras.push(l); });
        }
    });

    var combinedDesc1 = allDesc1.join(", ");
    var combinedDesc2 = allDesc2.join(", ");
    var pathStr = pathTags.join(" > ");

    var lines = [];

    // Show the branching path if there are ancestors
    if (chain.length > 1) {
        lines.push("// branching path: " + pathStr);
    }

    // Show each entity's mapping line in the chain
    lines.push("// mapping (tag + two descriptions)");
    chain.forEach(function (ent) {
        var d1 = (ent.desc1 || "").trim();
        var d2 = (ent.desc2 || "").trim();
        var suffix = d1 || d2 ? ":" + d1 + (d2 ? ":" + d2 : "") : "";
        lines.push("  " + (ent.tag || "") + suffix);
    });

    // Combined descriptions
    lines.push("");
    lines.push("// combined prompt (all levels)");
    lines.push("  " + (combinedDesc1 || "(none)"));
    if (combinedDesc2) {
        lines.push("// combined video desc");
        lines.push("  " + combinedDesc2);
    }

    // Image LoRA mapping lines per entity
    lines.push("");
    lines.push("// image_lora_mapping lines");
    var hasImgLora = false;
    chain.forEach(function (ent) {
        if (ent.imageLoras && ent.imageLoras.length) {
            hasImgLora = true;
            var tokens = ent.imageLoras.map(function (l) {
                var s = (l.strength || l.strength === 0) ? "@" + l.strength : "";
                return l.path + s;
            }).join(", ");
            lines.push("  " + (ent.tag || "") + ": " + tokens);
        }
    });
    if (!hasImgLora) lines.push("  // (no image LoRAs)");

    // WAN LoRA mapping lines per entity (high-noise + low-noise pair)
    function wanTokens(ent, side) {
        return ent.wanLoras.map(function (l) {
            var path = side === "low" ? (l.lowPath || "") : (l.highPath || l.path || "");
            if (!path) return null;
            var str = side === "low" ? l.lowStrength : l.highStrength;
            if (str == null || str === "") str = l.strength;
            var s = (str != null && str !== "") ? "@" + str : "";
            var low = l.lowmem ? ":lowmem" : "";
            return path + s + low;
        }).filter(Boolean).join(", ");
    }
    lines.push("");
    lines.push("// lora_mapping HIGH (node 2313) lines");
    var hasWanHigh = false;
    chain.forEach(function (ent) {
        if (ent.wanLoras && ent.wanLoras.length) {
            var t = wanTokens(ent, "high");
            if (t) { hasWanHigh = true; lines.push("  " + (ent.tag || "") + ": " + t); }
        }
    });
    if (!hasWanHigh) lines.push("  // (no high-noise WAN LoRAs)");

    lines.push("");
    lines.push("// lora_mapping LOW (node 2314) lines");
    var hasWanLow = false;
    chain.forEach(function (ent) {
        if (ent.wanLoras && ent.wanLoras.length) {
            var t = wanTokens(ent, "low");
            if (t) { hasWanLow = true; lines.push("  " + (ent.tag || "") + ": " + t); }
        }
    });
    if (!hasWanLow) lines.push("  // (no low-noise WAN LoRAs)");

    // Resulting combined LoRA stacks
    lines.push("");
    lines.push("// Resulting LoRA stacks at runtime:");
    lines.push("// image_loras -> LORA_STACK");
    if (allImageLoras.length) {
        allImageLoras.forEach(function (l) { lines.push("  <lora:" + l.path + ":" + (l.strength || 1.0) + ">"); });
    } else { lines.push("  (none)"); }

    lines.push("// wan_loras -> WANVIDLORA list (high / low)");
    if (allWanLoras.length) {
        allWanLoras.forEach(function (l) {
            var hi = l.highPath || l.path || "";
            var lo = l.lowPath || "";
            var hs = (l.highStrength != null && l.highStrength !== "") ? l.highStrength : (l.strength || 1.0);
            var ls = (l.lowStrength != null && l.lowStrength !== "") ? l.lowStrength : (l.strength || 1.0);
            var lowmem = l.lowmem ? " (lowmem)" : "";
            if (hi) lines.push("  high: " + hi + "@" + hs + lowmem);
            if (lo) lines.push("  low:  " + lo + "@" + ls + lowmem);
        });
    } else { lines.push("  (none)"); }

    return lines.map(esc).join("\n");
};

// ---- Arch-aware resolution ----
//
// Image LoRAs and prompt dialect are base-model-architecture specific (see
// state.js render-profile docs). At generation the active style picks the arch;
// these resolvers turn each entity into the effective prompt + image-LoRA view
// for THAT arch, so the existing mapping builders can run on the resolved lists
// unchanged. Two rules, by "hardness":
//   - image LoRAs: HARD — only the matching-arch profile's LoRAs are ever used;
//     mismatched-arch LoRAs are excluded (they can't even load).
//   - prompt (desc1/desc2): SOFT — fall back profile -> canonical -> default
//     profile -> legacy flat fields, recording how it resolved so the UI can
//     warn. WAN LoRAs are a separate (video) axis and are NOT touched here.

/**
 * Resolve a single entity's effective prompt + image LoRAs for `arch`.
 * Returns { arch, profile, ready, promptSource, desc1, desc2, imageLoras,
 *           negativeAdd, lorasDropped }.
 *   ready        = a profile for `arch` exists.
 *   promptSource = "profile" | "canonical" | "default" | "legacy".
 *   lorasDropped = count of LoRAs excluded because no arch profile matched.
 */
SB.resolveEntityForArch = function (entity, arch) {
    entity = entity || {};
    var profiles = Array.isArray(entity.profiles) ? entity.profiles : [];

    // Match the arch; prefer a profile flagged default, else the first match.
    var match = null;
    for (var i = 0; i < profiles.length; i++) {
        var p = profiles[i];
        if (p && p.arch === arch) {
            if (p.default) { match = p; break; }
            if (!match) match = p;
        }
    }

    var result = { arch: arch, profile: match, ready: !!match, promptSource: null, lorasDropped: 0 };

    if (match) {
        result.desc1 = match.desc1 || "";
        result.desc2 = match.desc2 || "";
        result.imageLoras = Array.isArray(match.imageLoras) ? match.imageLoras : [];
        result.negativeAdd = match.negativeAdd || "";
        result.promptSource = "profile";
        return result;
    }

    // No matching-arch profile: image LoRAs are hard-excluded.
    result.imageLoras = [];
    result.negativeAdd = "";
    profiles.forEach(function (pr) {
        if (pr && Array.isArray(pr.imageLoras)) result.lorasDropped += pr.imageLoras.length;
    });

    // Prompt: soft fallback.
    var canonical = (entity.canonical || "").trim();
    if (canonical) {
        result.desc1 = canonical;
        result.desc2 = "";
        result.promptSource = "canonical";
        return result;
    }
    var def = null;
    for (var j = 0; j < profiles.length; j++) {
        if (profiles[j] && profiles[j].default) { def = profiles[j]; break; }
    }
    if (!def && profiles.length) def = profiles[0];
    if (def) {
        result.desc1 = def.desc1 || "";
        result.desc2 = def.desc2 || "";
        result.promptSource = "default";
        return result;
    }

    // Truly nothing (un-migrated entity) — fall back to legacy flat fields.
    result.desc1 = entity.desc1 || "";
    result.desc2 = entity.desc2 || "";
    result.promptSource = "legacy";
    return result;
};

/**
 * Resolve every entity in a libs bundle for `arch`. Returns
 * { libs, arch, warnings } where libs has the same {styles,characters,
 * locations,actions} shape but each entity is a shallow clone whose
 * desc1/desc2/imageLoras are the arch-resolved values (tag, childTags, id, …
 * preserved). warnings lists entities with no matching-arch profile.
 */
SB.resolveLibsForArch = function (libs, arch) {
    libs = libs || {};
    var types = ["styles", "characters", "locations", "actions"];
    var out = {};
    var warnings = [];
    types.forEach(function (type) {
        out[type] = (libs[type] || []).map(function (ent) {
            var r = SB.resolveEntityForArch(ent, arch);
            if (!r.ready) {
                warnings.push({
                    type: type,
                    id: ent.id || null,
                    name: ent.name || (ent.tag || "").trim(),
                    tag: (ent.tag || "").trim(),
                    arch: arch,
                    promptSource: r.promptSource,
                    lorasDropped: r.lorasDropped,
                });
            }
            return Object.assign({}, ent, {
                desc1: r.desc1,
                desc2: r.desc2,
                imageLoras: r.imageLoras,
                negativeAdd: r.negativeAdd || "",
            });
        });
    });
    return { libs: out, arch: arch, warnings: warnings };
};

/**
 * Human-readable summary of arch-readiness warnings (from resolveLibsForArch),
 * for display before/at generation. Pure; returns "" when there are none.
 */
SB.formatArchWarnings = function (warnings, arch) {
    if (!warnings || !warnings.length) return "";
    var archLabel = (SB.ARCH_LABELS && SB.ARCH_LABELS[arch]) || arch;
    var lines = warnings.map(function (w) {
        var bits = [];
        if (w.lorasDropped) bits.push(w.lorasDropped + " LoRA" + (w.lorasDropped > 1 ? "s" : "") + " skipped");
        bits.push("prompt via " + (w.promptSource || "fallback"));
        return "• " + (w.name || w.tag || "(unnamed)") + " [" + w.type + "]: " + bits.join(", ");
    });
    return lines.length + " entit" + (lines.length > 1 ? "ies have" : "y has") +
        " no " + archLabel + " profile:\n" + lines.join("\n");
};

// ---- Style / entity compatibility (selection-time gating + quick-gen) ----

/** The base-model arch a style renders in. */
SB.styleArch = function (style) {
    return (style && style.modelArch) || SB.DEFAULT_ARCH;
};

/** True if an entity has a render profile for the style's arch. */
SB.entityCompatibleWithStyle = function (entity, style) {
    return SB.entityReadyForArch(entity, SB.styleArch(style));
};

/** Filter an entity list to those with a profile for `arch`. */
SB.filterEntitiesForArch = function (list, arch) {
    return (list || []).filter(function (e) { return SB.entityReadyForArch(e, arch); });
};

/**
 * Resolve the checkpoint/UNET to send for a generation. Order: the style's own
 * checkpoint → the arch's per-arch settings checkpoint → (illustrious only) the
 * legacy global imgCheckpoint → null (let the per-arch workflow's built-in
 * loader default stand; sending an SDXL name would break e.g. the Z-Image
 * UNETLoader). `settings` is the loaded settings object.
 */
SB.resolveCheckpoint = function (style, arch, settings) {
    var styleCk = (style && style.checkpoint || "").trim();
    if (styleCk) return styleCk;
    var archCk = (SB.archSetting(settings, arch, "checkpoint") || "").toString().trim();
    if (archCk) return archCk;
    if (arch === SB.DEFAULT_ARCH && settings && settings.imgCheckpoint) return settings.imgCheckpoint;
    return null;
};

/**
 * Compute the output dimensions for an orientation, preserving the base's pixel
 * budget (≈megapixels) rather than just swapping width/height. Sides are rounded
 * to the /64 bucket grid (a superset of the /16 that Flux/Lumina2/Z-Image need):
 *   - portrait/landscape use the base's own aspect ratio when it's non-square, so
 *     the dimensions you typed are reproduced exactly (when /64-clean); a square
 *     base falls back to a 3:2 ratio so orientation still has an effect.
 *   - square always derives a true 1:1 at the same area (not the long side²).
 */
SB.applyOrientation = function (width, height, orientation) {
    var w = Number(width) || 0, h = Number(height) || 0;
    var target = w * h;
    if (!target) return { width: w, height: h };

    function snap(x) { return Math.max(64, Math.round(x / 64) * 64); }

    if (orientation === "square") {
        var s = snap(Math.sqrt(target));
        return { width: s, height: s };
    }

    var lo = Math.min(w, h), hi = Math.max(w, h);
    var longOverShort = (lo > 0 && hi !== lo) ? (hi / lo) : (3 / 2);  // square base → 3:2
    var shortSide = Math.sqrt(target / longOverShort);
    var shortPx = snap(shortSide);
    var longPx = snap(shortSide * longOverShort);

    if (orientation === "landscape") return { width: longPx, height: shortPx };
    return { width: shortPx, height: longPx };  // portrait (default)
};

/**
 * Candidate archs for a quick-gen, for the caller to pick from at random.
 * Quick-gen is entity-led and ignores ALL active selections: a non-style target
 * offers every arch it has a profile for (pick one at random); a style target
 * offers only its own arch.
 */
SB.quickGenArchCandidates = function (targetEntity, targetType) {
    if (targetType === "styles") return [SB.styleArch(targetEntity)];
    var archs = SB.entityProfileArchs(targetEntity);
    return archs.length ? archs : [SB.DEFAULT_ARCH];
};
