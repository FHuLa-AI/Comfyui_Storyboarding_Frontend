/**
 * storyboard-panels.js – Storyboard editor (left) and preview (right) panels.
 */
window.SB = window.SB || {};

// ---- Storyboard editor (left panel) ----

SB.renderStoryboardEditor = function () {
    var esc = SB.escapeHtml;
    var projects = SB.loadProjects();
    var activeProjectId = SB.getActiveProjectId();

    // Preserve current picker selections across re-renders
    var _prevSelections = {};
    ["styleId", "characterId", "characterIds", "locationId", "actionId"].forEach(function (name) {
        var h = document.querySelector('input[name="' + name + '"]');
        if (h && h.value) _prevSelections[name] = h.value;
    });
    var _prevScene = "";
    var prevSceneEl = document.querySelector('input[name="sceneLabel"]');
    if (prevSceneEl) _prevScene = prevSceneEl.value;

    // Known scene labels for the datalist
    var sceneLabels = SB.getSceneLabels();
    var sceneOptionsHtml = sceneLabels.map(function (s) {
        return '<option value="' + esc(s) + '">';
    }).join("");

    var projectOptions = projects.map(function (p) {
        var sel = p.id === activeProjectId ? ' selected' : '';
        return '<option value="' + p.id + '"' + sel + '>' + esc(p.name) + '</option>';
    }).join("");

    // Entity type config: { name, type, icon, label }
    var entityTypes = [
        { name: "styleId",     type: "styles",     icon: "palette",  label: "Style" },
        { name: "characterId", type: "characters",  icon: "user",     label: "Character" },
        { name: "locationId",  type: "locations",   icon: "map-pin",  label: "Location" },
        { name: "actionId",    type: "actions",     icon: "zap",      label: "Pose" },
    ];

    // Build picker sections — each is a container that will be populated by _refreshPickers
    var pickerSectionsHtml = entityTypes.map(function (et) {
        return '<div class="form-section-label">' +
                SB.icon(et.icon, 13) + ' ' + et.label +
                ' <button type="button" class="btn btn-ghost btn-xs scene-import-btn" data-import-type="' + et.type + '" title="Import ' + et.label + ' for this scene">' +
                    SB.icon("plus", 11) + ' Import' +
                '</button>' +
            '</div>' +
            '<div class="scene-picker-container" data-picker-for="' + et.name + '" data-picker-type="' + et.type + '"></div>';
    }).join("");

    SB.$("#controlPanel").innerHTML =
        '<div class="panel-header">' +
            '<div class="panel-title">Storyboard</div>' +
            '<div class="panel-subtitle">Projects &amp; shot definitions</div>' +
        '</div>' +
        '<div class="panel-body">' +
            '<div class="project-bar">' +
                '<select id="projectSelect" class="project-select">' + projectOptions + '</select>' +
                '<button type="button" class="btn btn-sm btn-icon" id="newProjectBtn" title="New project">' + SB.icon("plus", 14) + '</button>' +
                '<button type="button" class="btn btn-sm btn-ghost btn-icon" id="renameProjectBtn" title="Rename">' + SB.icon("edit", 14) + '</button>' +
                '<button type="button" class="btn btn-sm btn-danger btn-icon" id="deleteProjectBtn" title="Delete">' + SB.icon("trash", 14) + '</button>' +
            '</div>' +
            '<hr class="panel-divider">' +
            '<form class="entity-form" id="storyboardForm">' +
                /* ---- Scene & Shot ---- */
                '<div class="form-section-label">' + SB.icon("clapperboard", 13) + ' Scene</div>' +
                '<div class="entity-form-row">' +
                    '<input name="sceneLabel" type="text" list="sceneDatalist" placeholder="Scene label (e.g. classroom_day)" value="' + esc(_prevScene) + '" autocomplete="off" />' +
                    '<datalist id="sceneDatalist">' + sceneOptionsHtml + '</datalist>' +
                '</div>' +
                '<div class="entity-form-row"><input name="shotLabel" type="text" placeholder="Shot label (e.g. Shot 01)" /></div>' +
                /* ---- Entities (scene-filtered pickers) ---- */
                pickerSectionsHtml +
                /* ---- Ren'Py Dialogue ---- */
                '<div class="form-section-label">' + SB.icon("message-square", 13) + ' Dialogue</div>' +
                '<div class="entity-form-row"><input name="speaker" type="text" placeholder="Speaker name" /></div>' +
                '<div class="entity-form-row">' +
                    '<select name="expression">' +
                        '<option value="">— default —</option>' +
                        '<option value="happy">happy</option>' +
                        '<option value="sad">sad</option>' +
                        '<option value="angry">angry</option>' +
                        '<option value="surprised">surprised</option>' +
                        '<option value="thinking">thinking</option>' +
                        '<option value="embarrassed">embarrassed</option>' +
                        '<option value="serious">serious</option>' +
                        '<option value="crying">crying</option>' +
                        '<option value="laughing">laughing</option>' +
                    '</select>' +
                '</div>' +
                '<div class="entity-form-row"><textarea name="dialogue" rows="2" placeholder="Dialogue line..."></textarea></div>' +
                /* ---- Render Mode & Transition ---- */
                '<div class="form-section-label">' + SB.icon("monitor", 13) + ' Render</div>' +
                '<div class="entity-form-row-inline">' +
                    '<select name="renderMode">' +
                        '<option value="scene">Scene</option>' +
                        '<option value="sprite">Sprite</option>' +
                        '<option value="bg">BG only</option>' +
                    '</select>' +
                    '<select name="orientation" title="Output orientation">' +
                        '<option value="portrait">Portrait</option>' +
                        '<option value="landscape">Landscape</option>' +
                        '<option value="square">Square</option>' +
                    '</select>' +
                    '<select name="renpyTransition">' +
                        '<option value="">No transition</option>' +
                        '<option value="dissolve">dissolve</option>' +
                        '<option value="fade">fade</option>' +
                        '<option value="Dissolve(0.5)">Dissolve(.5)</option>' +
                        '<option value="Dissolve(1.0)">Dissolve(1)</option>' +
                        '<option value="Fade(0.5, 0.0, 0.5)">Fade</option>' +
                        '<option value="vpunch">vpunch</option>' +
                        '<option value="hpunch">hpunch</option>' +
                        '<option value="wipeleft">wipeleft</option>' +
                        '<option value="wiperight">wiperight</option>' +
                    '</select>' +
                '</div>' +
                '<div class="entity-form-row"><textarea name="notes" rows="1" placeholder="Extra notes..."></textarea></div>' +
                '<div class="entity-form-actions">' +
                    '<button type="submit" class="btn btn-primary btn-icon" title="Add shot">' + SB.icon("plus", 16) + '</button>' +
                    '<button type="button" class="btn btn-ghost btn-icon" id="exportRenpyBtn" title="Export .rpy">' + SB.icon("download", 16) + '</button>' +
                    '<button type="button" class="btn btn-ghost btn-icon" id="clearStoryboardBtn" title="Clear all shots">' + SB.icon("trash", 16) + '</button>' +
                '</div>' +
            '</form>' +
        '</div>';

    // ── Helper functions (shared across pickers) ──────────────────────────

    function _entityTypeForName(n) { return { styleId: "styles", characterId: "characters", locationId: "locations", actionId: "actions" }[n] || ""; }

    // Arch of the currently selected Style (the authority for entity gating), or
    // null if no style is selected.
    function _currentStyleArch() {
        var h = document.querySelector('input[name="styleId"]');
        if (!h || !h.value) return null;
        var st = SB.loadEntities("styles").find(function (e) { return e.id === h.value; });
        return st ? SB.styleArch(st) : null;
    }

    function _buildPickCardHtml(e, name, entityType, isChild) {
        var latestAsset = SB.assets.query({ entityId: e.id, type: "image" })[0];
        var latest = latestAsset ? latestAsset.url : null;
        var thumb = latest
            ? '<div class="pick-thumb"><img src="' + esc(SB.resolveThumbUrl(latest)) + '" alt="" loading="lazy" /></div>'
            : '<div class="pick-thumb pick-thumb--empty">' + esc(e.tag.slice(0, 2).toUpperCase()) + '</div>';
        var childCount = (e.childTags && e.childTags.length) || 0;
        var childBadge = (!isChild && childCount) ? '<span class="pick-child-badge">' + childCount + '</span>' : '';

        // Style-drives gating: a non-style entity is incompatible when it has no
        // render profile for the selected style's arch.
        var incompatible = false;
        var titleText = e.name;
        if (entityType !== "styles") {
            var arch = _currentStyleArch();
            if (arch && !SB.entityReadyForArch(e, arch)) {
                incompatible = true;
                titleText = e.name + " — no " + ((SB.ARCH_LABELS && SB.ARCH_LABELS[arch]) || arch) + " profile";
            }
        }

        // Multi-character: character cards get a "+" corner control to add the
        // character as an EXTRA on the shot (primary = normal tap, unchanged).
        var addBtn = (name === "characterId" && !incompatible)
            ? '<span class="pick-add" title="Add as extra character in this shot">+</span>'
            : '';

        return '<button type="button" class="pick-card' + (isChild ? ' pick-card--child' : '') +
                (incompatible ? ' pick-card--incompatible' : '') + '" data-pick-name="' + name +
                '" data-pick-id="' + e.id + '" data-pick-type="' + entityType +
                '" aria-disabled="' + (incompatible ? 'true' : 'false') + '" title="' + esc(titleText) + '">' +
            thumb + childBadge + addBtn +
            '<div class="pick-label">' + esc(e.tag) + '</div>' +
        '</button>';
    }

    // ── Multi-character extras (phase 5) ─────────────────────────────────
    // characterIds hidden input = [primary, ...extras] (CSV). Legacy
    // characterId keeps the primary so all existing code paths still work.

    function _charExtras() {
        var idsEl = document.querySelector('input[name="characterIds"]');
        var primEl = document.querySelector('input[name="characterId"]');
        var ids = (idsEl && idsEl.value ? idsEl.value.split(",") : []).filter(Boolean);
        var prim = primEl ? primEl.value : "";
        return ids.filter(function (id) { return id && id !== prim; });
    }

    function _syncCharIds(extras) {
        var idsEl = document.querySelector('input[name="characterIds"]');
        var primEl = document.querySelector('input[name="characterId"]');
        if (!idsEl) return;
        var prim = (primEl && primEl.value) ? [primEl.value] : [];
        idsEl.value = prim.concat(extras.filter(function (id) {
            return prim.indexOf(id) < 0;
        })).join(",");
        _paintCharExtras();
    }

    function _paintCharExtras() {
        var extras = _charExtras();
        document.querySelectorAll('.pick-card[data-pick-name="characterId"]').forEach(function (card) {
            var idx = extras.indexOf(card.dataset.pickId);
            card.classList.toggle("pick-card--extra", idx >= 0);
            var b = card.querySelector(".pick-extra-badge");
            if (idx >= 0) {
                if (!b) {
                    b = document.createElement("span");
                    b.className = "pick-extra-badge";
                    card.appendChild(b);
                }
                b.textContent = String(idx + 2); // primary is #1
            } else if (b) {
                b.remove();
            }
        });
    }

    function _toggleExtraChar(card) {
        if (card.classList.contains("pick-card--incompatible")) return;
        var id = card.dataset.pickId;
        var primEl = document.querySelector('input[name="characterId"]');
        if (primEl && primEl.value === id) return; // the star can't also be an extra
        var extras = _charExtras();
        var i = extras.indexOf(id);
        if (i >= 0) extras.splice(i, 1);
        else extras.push(id);
        _syncCharIds(extras);
    }

    function _onPickCardClick(card, event) {
        if (event && event.target && event.target.closest(".pick-add")) {
            event.stopPropagation();
            _toggleExtraChar(card);
            return;
        }
        _handlePickCard(card);
        // A USER pick of a style becomes the scene's style (auto-selection on
        // render goes through _handlePickCard directly and never persists).
        if (card.dataset.pickName === "styleId" && SB.setSceneStyle) {
            var scene = (document.querySelector('input[name="sceneLabel"]') || {}).value || "";
            if (scene.trim()) SB.setSceneStyle(scene.trim(), card.dataset.pickId);
        }
    }

    function _handlePickCard(card) {
        // Incompatible cards (no profile for the selected style's arch) are inert.
        if (card.classList.contains("pick-card--incompatible")) return;
        var name = card.dataset.pickName;
        var id = card.dataset.pickId;
        var entityType = card.dataset.pickType || _entityTypeForName(name);
        var hidden = document.querySelector('input[name="' + name + '"]');
        var ancestorHidden = document.querySelector('input[name="' + name + 'Ancestors"]');
        var entityList = SB.loadEntities(entityType);
        var entity = entityList.find(function (e) { return e.id === id; });

        if (hidden) hidden.value = id;
        // Primary changed → recompute the [primary, ...extras] list (and drop
        // the new primary from the extras if it was one).
        if (name === "characterId") _syncCharIds(_charExtras());

        var immediateStrip = card.closest(".pick-strip");
        if (immediateStrip) immediateStrip.querySelectorAll(".pick-card").forEach(function (c) { c.classList.remove("pick-card--active"); });
        card.classList.add("pick-card--active");

        if (name === "characterId" && entity) {
            var speakerInput = document.querySelector('input[name="speaker"]');
            if (speakerInput) speakerInput.value = entity.name;
        }

        var depth = 0;
        var parentEl = card.closest("[data-children-depth]");
        if (parentEl) depth = parseInt(parentEl.dataset.childrenDepth, 10) || 0;

        var ancestorIds = [];
        var rootStrip = document.querySelector('[data-pick-for="' + name + '"]');
        if (rootStrip) {
            var rootActive = rootStrip.querySelector(".pick-card--active");
            if (rootActive) ancestorIds.push(rootActive.dataset.pickId);
        }
        var childContainer = document.querySelector('[data-children-for="' + name + '"]');
        if (childContainer) {
            var levels = childContainer.querySelectorAll("[data-children-depth]");
            var sortedLevels = Array.prototype.slice.call(levels).sort(function (a, b) {
                return (parseInt(a.dataset.childrenDepth, 10) || 0) - (parseInt(b.dataset.childrenDepth, 10) || 0);
            });
            sortedLevels.forEach(function (lvl) {
                var lvlDepth = parseInt(lvl.dataset.childrenDepth, 10) || 0;
                if (lvlDepth <= depth) {
                    var activeChild = lvl.querySelector(".pick-card--active");
                    if (activeChild) ancestorIds.push(activeChild.dataset.pickId);
                }
            });
        }
        if (ancestorIds[ancestorIds.length - 1] !== id) ancestorIds.push(id);
        if (ancestorHidden) ancestorHidden.value = ancestorIds.join(",");

        var childContainer = document.querySelector('[data-children-for="' + name + '"]');
        if (childContainer) {
            var existingLevels = childContainer.querySelectorAll("[data-children-depth]");
            existingLevels.forEach(function (lvl) {
                var lvlDepth = parseInt(lvl.dataset.childrenDepth, 10) || 0;
                if (lvlDepth > depth) lvl.remove();
            });

            if (entity && entity.childTags && entity.childTags.length) {
                var newDepth = depth + 1;
                var childCards = entity.childTags.map(function (ct) {
                    var child = entityList.find(function (e) { return (e.tag || "").trim() === ct; });
                    if (!child) return '';
                    return _buildPickCardHtml(child, name, entityType, true);
                }).join('');
                var levelDiv = document.createElement("div");
                levelDiv.dataset.childrenDepth = newDepth;
                levelDiv.className = "pick-children-level";
                levelDiv.innerHTML = '<div class="pick-children-label">Children of ' + esc(entity.tag) + ' <span class="pick-children-hint">(or leave on parent for random)</span></div>' +
                    '<div class="pick-strip">' + childCards + '</div>';
                childContainer.appendChild(levelDiv);
                childContainer.style.display = "";
                levelDiv.querySelectorAll(".pick-card").forEach(function (cc) {
                    cc.addEventListener("click", function (e) { _onPickCardClick(cc, e); });
                });
            }

            if (!childContainer.querySelector("[data-children-depth]")) {
                childContainer.style.display = "none";
                childContainer.innerHTML = "";
            }
        }

        // Style is the authority: when it changes, re-render the entity pickers so
        // their cards re-gate against the new arch (and any now-incompatible
        // selection moves to a compatible card).
        if (name === "styleId") {
            ["characterId", "locationId", "actionId"].forEach(function (n) {
                var hh = document.querySelector('input[name="' + n + '"]');
                _renderPickerFor(n, _entityTypeForName(n), hh ? hh.value : null);
            });
        }
    }

    // ── Render a single picker container (scene-filtered) ────────────────

    function _renderPickerFor(name, type, prevSelectedId) {
        var container = document.querySelector('[data-picker-for="' + name + '"]');
        if (!container) return;

        var sceneLabel = (document.querySelector('input[name="sceneLabel"]') || {}).value || "";
        var allEntities = SB.loadEntities(type);
        var roster = sceneLabel ? SB.getSceneRoster(sceneLabel) : null;

        // Filter to scene roster if a scene is set and has a roster
        var filtered;
        if (roster && roster[type] && roster[type].length) {
            var ids = roster[type];
            filtered = allEntities.filter(function (e) { return ids.indexOf(e.id) >= 0; });
        } else if (sceneLabel) {
            // Scene set but no roster yet — show empty
            filtered = [];
        } else {
            // No scene — show all (legacy behaviour)
            filtered = allEntities;
        }

        if (!filtered.length) {
            // Empty state
            container.innerHTML =
                '<div class="pick-strip pick-strip--empty scene-empty-state">' +
                    (sceneLabel
                        ? 'No ' + type + ' imported for <strong>' + esc(sceneLabel) + '</strong>'
                        : 'Set a scene label to import ' + type) +
                '</div>' +
                '<input type="hidden" name="' + name + '" value="" />' +
                '<input type="hidden" name="' + name + 'Ancestors" value="" />' +
                (name === "characterId" ? '<input type="hidden" name="characterIds" value="" />' : '');
            return;
        }

        // Determine root entities
        var allChildTags = {};
        filtered.forEach(function (e) {
            if (e.childTags && e.childTags.length) {
                e.childTags.forEach(function (t) { allChildTags[t] = true; });
            }
        });
        var roots = filtered.filter(function (e) { return !allChildTags[(e.tag || "").trim()]; });
        if (!roots.length) roots = filtered;
        var sorted = roots.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });

        var cards = sorted.map(function (e) { return _buildPickCardHtml(e, name, type, false); }).join('');
        var needsMore = sorted.length > 12;
        var needsSearch = sorted.length > 6;

        container.innerHTML =
            '<div class="pick-grid-wrap" data-picker-wrap="' + name + '">' +
                (needsSearch ? '<input type="text" class="pick-search" data-search-for="' + name + '" placeholder="Search ' + type + '..." />' : '') +
                '<div class="pick-strip' + (needsMore ? ' pick-strip--collapsed' : '') + '" data-pick-for="' + name + '" data-children-depth="0">' + cards + '</div>' +
                (needsMore ? '<button type="button" class="pick-show-more pick-show-more--visible" data-expand-for="' + name + '">Show all (' + sorted.length + ')</button>' : '') +
            '</div>' +
            '<div class="pick-children-container" data-children-for="' + name + '" style="display:none;"></div>' +
            '<input type="hidden" name="' + name + '" value="' + sorted[0].id + '" />' +
            '<input type="hidden" name="' + name + 'Ancestors" value="" />' +
            (name === "characterId" ? '<input type="hidden" name="characterIds" value="" />' : '');

        // Wire card clicks ("+" corner = toggle extra character)
        container.querySelectorAll(".pick-card").forEach(function (card) {
            card.addEventListener("click", function (e) { _onPickCardClick(card, e); });
        });

        // Wire search
        container.querySelectorAll(".pick-search").forEach(function (input) {
            var strip = container.querySelector('[data-pick-for="' + name + '"]');
            if (!strip) return;
            input.addEventListener("input", function () {
                var q = input.value.toLowerCase().trim();
                var showMoreBtn = container.querySelector('[data-expand-for="' + name + '"]');
                if (q) {
                    strip.classList.remove("pick-strip--collapsed");
                    if (showMoreBtn) showMoreBtn.style.display = "none";
                } else {
                    var totalCards = strip.querySelectorAll(".pick-card").length;
                    if (totalCards > 12) {
                        strip.classList.add("pick-strip--collapsed");
                        if (showMoreBtn) { showMoreBtn.style.display = ""; showMoreBtn.textContent = "Show all (" + totalCards + ")"; }
                    }
                }
                strip.querySelectorAll(".pick-card").forEach(function (card) {
                    var tag = (card.title || "").toLowerCase();
                    var label = (card.querySelector(".pick-label") || {}).textContent || "";
                    label = label.toLowerCase();
                    card.style.display = (!q || tag.indexOf(q) !== -1 || label.indexOf(q) !== -1) ? "" : "none";
                });
            });
        });

        // Wire show-more
        container.querySelectorAll(".pick-show-more").forEach(function (btn) {
            var strip = container.querySelector('[data-pick-for="' + name + '"]');
            if (!strip) return;
            var expanded = false;
            btn.addEventListener("click", function () {
                expanded = !expanded;
                if (expanded) {
                    strip.classList.remove("pick-strip--collapsed");
                    btn.textContent = "Show less";
                } else {
                    strip.classList.add("pick-strip--collapsed");
                    btn.textContent = "Show all (" + strip.querySelectorAll(".pick-card").length + ")";
                }
            });
        });

        // Auto-select: scene style (styles only) → previous selection → first —
        // but never an arch-incompatible card. If nothing compatible exists,
        // clear selection.
        var preferId = prevSelectedId;
        if (name === "styleId" && SB.getSceneStyle) {
            var sceneStyleId = SB.getSceneStyle(sceneLabel.trim());
            if (sceneStyleId) preferId = sceneStyleId;
        }
        var target = preferId ? container.querySelector('.pick-card[data-pick-id="' + preferId + '"]:not(.pick-card--incompatible)') : null;
        if (!target) target = container.querySelector('.pick-card:not(.pick-card--incompatible)');
        if (target) {
            target.classList.add("pick-card--active");
            _handlePickCard(target);
        } else {
            var clearHidden = container.querySelector('input[name="' + name + '"]');
            if (clearHidden) clearHidden.value = "";
        }

        // Restore extra characters across re-renders (multi-character shots)
        if (name === "characterId" && _prevSelections.characterIds) {
            var idsEl = container.querySelector('input[name="characterIds"]');
            if (idsEl) idsEl.value = _prevSelections.characterIds;
            _syncCharIds(_charExtras());
        }
    }

    // ── Refresh all pickers for the current scene ────────────────────────

    function _refreshAllPickers() {
        entityTypes.forEach(function (et) {
            _renderPickerFor(et.name, et.type, _prevSelections[et.name] || null);
        });
    }

    // Initial render of all pickers
    _refreshAllPickers();

    // ── Scene label change → refresh pickers ─────────────────────────────

    var sceneLabelInput = document.querySelector('input[name="sceneLabel"]');
    if (sceneLabelInput) {
        var _sceneDebounce = null;
        sceneLabelInput.addEventListener("input", function () {
            clearTimeout(_sceneDebounce);
            _sceneDebounce = setTimeout(function () {
                // Save current selections before refresh
                ["styleId", "characterId", "locationId", "actionId"].forEach(function (n) {
                    var h = document.querySelector('input[name="' + n + '"]');
                    if (h && h.value) _prevSelections[n] = h.value;
                });
                _refreshAllPickers();
            }, 300);
        });
    }

    // ── Import buttons ──────────────────────────────────────────────────

    document.querySelectorAll(".scene-import-btn").forEach(function (btn) {
        btn.addEventListener("click", function (e) {
            e.preventDefault();
            var type = btn.dataset.importType;
            var sceneLabel = (document.querySelector('input[name="sceneLabel"]') || {}).value || "";
            if (!sceneLabel) {
                alert("Enter a scene label first.");
                return;
            }
            SB._showSceneImportDialog(sceneLabel, type, function () {
                _refreshAllPickers();
            });
        });
    });

    // ── Form + project wiring ────────────────────────────────────────────

    document.getElementById("storyboardForm").addEventListener("submit", SB.handleStoryboardSubmit);

    document.getElementById("clearStoryboardBtn").addEventListener("click", function () {
        if (confirm("Clear all shots in this project?")) {
            SB.state.storyboardShots = [];
            SB.saveStoryboardShots(SB.state.storyboardShots);
            SB.renderStoryboardPreview();
        }
    });

    document.getElementById("exportRenpyBtn").addEventListener("click", function () {
        SB.exportRenpy();
    });

    document.getElementById("projectSelect").addEventListener("change", function () {
        SB.setActiveProjectId(this.value);
        SB.state.storyboardShots = SB.loadStoryboardShots();
        SB.renderStoryboardPreview();
    });

    document.getElementById("newProjectBtn").addEventListener("click", function () {
        var name = prompt("New project name:");
        if (!name || !name.trim()) return;
        SB.createProject(name.trim());
        SB.state.storyboardShots = [];
        SB.renderStoryboardEditor();
        SB.renderStoryboardPreview();
    });

    document.getElementById("renameProjectBtn").addEventListener("click", function () {
        var pid = SB.getActiveProjectId();
        var proj = SB.loadProjects().find(function (p) { return p.id === pid; });
        if (!proj) return;
        var name = prompt("Rename project:", proj.name);
        if (!name || !name.trim()) return;
        SB.renameProject(pid, name.trim());
        SB.renderStoryboardEditor();
    });

    document.getElementById("deleteProjectBtn").addEventListener("click", function () {
        var projects = SB.loadProjects();
        if (projects.length <= 1) { alert("Cannot delete the last project."); return; }
        if (!confirm("Delete this project and all its shots?")) return;
        SB.deleteProject(SB.getActiveProjectId());
        SB.state.storyboardShots = SB.loadStoryboardShots();
        SB.renderStoryboardEditor();
        SB.renderStoryboardPreview();
    });
};

// ---- Storyboard preview (right panel) — polaroid card layout ----

// Polaroid rotation angles for organic feel
SB._polRotations = [-2.4, 1.7, -1.1, 2.0, -0.7, 1.4, -1.8, 0.8, -2.1, 1.3];

SB.renderStoryboardPreview = function () {
    var esc = SB.escapeHtml;
    var styles = SB.loadEntities("styles");
    var characters = SB.loadEntities("characters");
    var locations = SB.loadEntities("locations");
    var actions = SB.loadEntities("actions");
    function lookup(list, id) { return list.find(function (e) { return e.id === id; }) || null; }

    var shots = SB.state.storyboardShots;
    var projectName = "";
    var proj = SB.loadProjects().find(function (p) { return p.id === SB.getActiveProjectId(); });
    if (proj) projectName = proj.name;

    // "+ New shot" card — opens the composition builder (the primary way to
    // create shots; the side form remains for power users).
    var newShotCard =
        '<div class="card-pol card-pol--new" id="sbNewShotCard" title="Compose a new shot">' +
            '<div class="card-pol-img card-pol-new-inner">' +
                '<div class="card-pol-new-plus">+</div>' +
                '<div class="card-pol-new-label">New shot</div>' +
            '</div>' +
        '</div>';

    var cards = "";
    if (!shots.length) {
        cards = newShotCard;
    } else {
        cards = shots.map(function (shot, i) {
            var style = lookup(styles, shot.styleId);
            var shotChars = SB.shotCharacterIds(shot).map(function (id) {
                return lookup(characters, id);
            }).filter(Boolean);
            var location = lookup(locations, shot.locationId);
            var action = lookup(actions, shot.actionId);

            // Build tag chips (one per character — multi-character shots)
            function chipTag(entity) {
                return entity ? entity.tag : '';
            }
            var tagChips =
                (style     ? '<span class="chip chip--sty">' + esc(chipTag(style)) + '</span>' : '') +
                shotChars.map(function (character) {
                    return '<span class="chip chip--chr">' + esc(chipTag(character)) + '</span>';
                }).join('') +
                (action    ? '<span class="chip chip--pos">' + esc(chipTag(action)) + '</span>' : '') +
                (location  ? '<span class="chip chip--loc">' + esc(chipTag(location)) + '</span>' : '');

            // Render mode badge
            var modeBadge = '';
            if (shot.renderMode === 'sprite') modeBadge = '<span class="chip" style="background:rgba(140,80,200,.2);color:var(--purple);font-size:.5rem;">SPRITE</span>';
            else if (shot.renderMode === 'bg') modeBadge = '<span class="chip" style="background:rgba(140,80,200,.2);color:var(--purple);font-size:.5rem;">BG</span>';

            // Polaroid rotation
            var rot = SB._polRotations[i % SB._polRotations.length];

            var thumbHtml;
            // Any active job for this shot (image, video, edit, …) — painting
            // job state on mount is what makes progress survive navigation.
            var activeJob = SB.jobs.getForShot(i);
            var shotThumbUrl = SB._bestImage(shot);
            if (shotThumbUrl) {
                var busy = activeJob
                    ? ' style="animation:sb-pulse 1.5s ease-in-out infinite;position:relative;"'
                    : '';
                thumbHtml = '<div class="card-pol-img card-pol-img--click" data-shot-idx="' + i + '"' + busy + '>' +
                    '<img src="' + esc(SB.resolveImageUrl(shotThumbUrl)) + '" alt="" />' +
                    (activeJob
                        ? '<span class="sb-gen-pct-overlay">' + (activeJob.percent || 0) + '%</span>' +
                          '<button class="card-pol-cancel" data-job-id="' + esc(activeJob.id) + '" title="Cancel">&times;</button>'
                        : '') +
                '</div>';
            } else if (activeJob) {
                var pv = activeJob.previewUrl;
                var pct = activeJob.percent || 0;
                thumbHtml = '<div class="card-pol-img" data-shot-idx="' + i + '" style="animation:sb-pulse 1.5s ease-in-out infinite;">';
                if (pv) {
                    thumbHtml += '<img src="' + esc(pv) + '" alt="" style="opacity:.7;" />';
                } else {
                    thumbHtml += '<div class="img-placeholder">' + pct + '%</div>';
                }
                thumbHtml += '<button class="card-pol-cancel" data-job-id="' + esc(activeJob.id) + '" title="Cancel">&times;</button>';
                thumbHtml += '</div>';
            } else {
                thumbHtml = '<div class="card-pol-img card-pol-create" data-shot-idx="' + i + '">' +
                    '<div class="img-placeholder">+</div>' +
                '</div>';
            }

            // Dialogue preview
            var dialogueHtml = '';
            if (shot.dialogue) {
                var spkr = shot.speaker ? esc(shot.speaker) : 'Narrator';
                var expr = shot.expression ? ' (' + esc(shot.expression) + ')' : '';
                var line = shot.dialogue.length > 60 ? shot.dialogue.slice(0, 57) + '...' : shot.dialogue;
                dialogueHtml = '<div class="card-pol-dialogue">' +
                    '<strong>' + spkr + expr + ':</strong> ' + esc(line) +
                '</div>';
            }

            // Scene label header — shown only when scene changes
            var sceneHeader = '';
            var prevShot = i > 0 ? shots[i - 1] : null;
            if (shot.sceneLabel && (!prevShot || prevShot.sceneLabel !== shot.sceneLabel)) {
                sceneHeader = '<div class="scene-header" data-scene="' + esc(shot.sceneLabel) + '">' +
                    'Scene ' + esc(shot.sceneLabel) +
                    (shot.renpyTransition ? ' — <em style="font-weight:400;">' + esc(shot.renpyTransition) + '</em>' : '') +
                '</div>';
            }

            return sceneHeader +
            '<div class="card-pol" data-shot-idx="' + i + '" draggable="true" style="transform:rotate(' + rot + 'deg);">' +
                thumbHtml +
                '<div class="card-pol-body">' +
                    '<div class="card-pol-label">' + esc(shot.label || ("Shot " + (i + 1))) + '</div>' +
                    '<div class="card-pol-chips">' + tagChips + modeBadge + '</div>' +
                '</div>' +
                dialogueHtml +
                '<button class="card-del" data-shot-idx="' + i + '" title="Remove shot">&times;</button>' +
            '</div>';
        });

        // Interleave arrows between cards — arrows have video generation buttons
        var cards_arr = cards;  // cards is an array from .map()
        var interleaved = [];

        // Detect SVI group: active selection or persisted SVI groups
        var sviIndices = (SB._wanSvi && SB._wanSvi.active) ? SB._wanSvi.selectedIndices : [];
        var sviSet = {};
        for (var si = 0; si < sviIndices.length; si++) sviSet[sviIndices[si]] = true;

        var inGroup = false;
        for (var ci = 0; ci < cards_arr.length; ci++) {
            var isInSvi = !!sviSet[ci];
            var nextInSvi = !!sviSet[ci + 1];

            // Open SVI group wrapper
            if (isInSvi && !inGroup) {
                var hasGroupVideo = shots[ci].wanSviVideoUrl ? true : false;
                interleaved.push('<div class="svi-group' + (hasGroupVideo ? ' svi-group--has-video' : '') + '" data-svi-start="' + ci + '">');
                interleaved.push('<div class="svi-group-shots">');
                inGroup = true;
            }

            interleaved.push(cards_arr[ci]);

            if (ci < cards_arr.length - 1) {
                // Arrow between this card and the next
                var shotA = shots[ci];
                var shotB = shots[ci + 1];
                var hasVideo = shotA.transitionVideoUrl ? true : false;
                var canGenerate = SB._bestImage(shotA) && SB._bestImage(shotB);

                // Inside SVI group: show frame slider instead of arrow
                if (isInSvi && nextInSvi) {
                    var segFrames = (shotA._wanSviFrames && shotA._wanSviFrames[ci + 1]) || 33;
                    interleaved.push(
                        '<div class="svi-frame-connector" data-from="' + ci + '" data-to="' + (ci + 1) + '">' +
                            '<div class="svi-frame-line"></div>' +
                            '<div class="svi-frame-count" title="Intermediate frames">' + segFrames + 'f</div>' +
                        '</div>'
                    );
                } else {
                    // Normal arrow
                    var arrowHtml = '<div class="sb-arrow" data-arrow-from="' + ci + '" data-arrow-to="' + (ci + 1) + '">' +
                        '<div class="sb-arrow-line"></div>';
                    if (canGenerate) {
                        arrowHtml += '<button class="sb-arrow-video-btn' + (hasVideo ? ' sb-arrow-video-btn--done' : '') + '" ' +
                            'data-from-idx="' + ci + '" data-to-idx="' + (ci + 1) + '" title="' +
                            (hasVideo ? 'Re-generate transition video' : 'Generate transition video') + '">' +
                            (hasVideo ? '&#9654;' : '&#9654;') + '</button>';
                    }
                    arrowHtml += '</div>';
                    interleaved.push(arrowHtml);
                }
            }

            // Close SVI group wrapper
            if (isInSvi && !nextInSvi && inGroup) {
                interleaved.push('</div>'); // close .svi-group-shots
                // Placeholder for inline editor (populated by _showChainEditor)
                interleaved.push('<div class="svi-group-editor-slot"></div>');
                interleaved.push('</div>'); // close .svi-group
                inGroup = false;
            }
        }
        // Safety: close if still open
        if (inGroup) {
            interleaved.push('</div></div>');
        }
        interleaved.push(newShotCard);
        cards = interleaved.join('');
    }

    // Preserve shot detail overlay if open (it has live event handlers / video previews)
    var _savedOverlay = document.getElementById("shotDetailOverlay");
    if (_savedOverlay) _savedOverlay.remove();

    SB.$("#generationPanel").innerHTML =
        '<div class="generation-header" style="display:flex;justify-content:space-between;align-items:baseline;gap:1rem;padding:0 .4rem .5rem;">' +
            '<div><div class="generation-title" style="font-family:var(--font-h);font-size:1.1rem;">' + esc(projectName) + '</div>' +
            '<div class="generation-subtitle" style="font-size:.75rem;color:var(--muted);">Storyboard</div></div>' +
            '<div class="generation-header-actions" style="display:flex;gap:.4rem;align-items:center;">' +
                '<button class="p-btn" id="wanSviModeBtn" title="Wan SVI select mode">' +
                    SB.craftIcon("video", 14) + ' SVI' +
                '</button>' +
                '<span class="shot-badge">' + shots.length + ' shot' + (shots.length !== 1 ? 's' : '') + '</span>' +
            '</div>' +
        '</div>' +
        '<div class="board">' + cards + '</div>';

    // Re-attach shot detail overlay if it was open
    if (_savedOverlay) SB.$("#generationPanel").appendChild(_savedOverlay);

    // Wire the "+ New shot" card → composition builder
    var newCard = document.getElementById("sbNewShotCard");
    if (newCard) {
        newCard.addEventListener("click", function () {
            if (SB.compositionBuilder) SB.compositionBuilder.open();
        });
    }

    // Wire (+) create buttons — generate shot image
    SB.$("#generationPanel").querySelectorAll(".card-pol-create").forEach(function (el) {
        el.addEventListener("click", function (e) {
            e.stopPropagation();
            var idx = parseInt(el.dataset.shotIdx, 10);
            SB.generateShotImage(idx, el);
        });
    });

    // Wire thumbnail click — open detail overlay
    SB.$("#generationPanel").querySelectorAll(".card-pol-img--click").forEach(function (el) {
        el.addEventListener("click", function (e) {
            e.stopPropagation();
            var idx = parseInt(el.dataset.shotIdx, 10);
            SB._showShotDetail(idx);
        });
    });

    // Wire arrow video buttons — open transition prompt editor
    SB.$("#generationPanel").querySelectorAll(".sb-arrow-video-btn").forEach(function (btn) {
        btn.addEventListener("click", function (e) {
            e.stopPropagation();
            var fromIdx = parseInt(btn.dataset.fromIdx, 10);
            var toIdx = parseInt(btn.dataset.toIdx, 10);
            SB._showTransitionDetail(fromIdx, toIdx);
        });
    });

    // Wire cancel buttons
    SB.$("#generationPanel").querySelectorAll(".card-pol-cancel").forEach(function (btn) {
        btn.addEventListener("click", function (e) {
            e.stopPropagation();
            var jobId = btn.dataset.jobId;
            if (jobId) SB.jobs.cancel(jobId).then(function () {
                SB.renderStoryboardPreview();
            });
        });
    });

    // Wire delete buttons
    SB.$("#generationPanel").querySelectorAll(".card-del").forEach(function (btn) {
        btn.addEventListener("click", function (e) {
            e.stopPropagation();
            var idx = parseInt(btn.dataset.shotIdx, 10);
            SB.state.storyboardShots.splice(idx, 1);
            SB.saveStoryboardShots(SB.state.storyboardShots);
            SB.renderStoryboardPreview();
        });
    });

    // ── Wan SVI mode button ─────────────────────────────────────────────
    var sviBtn = SB.$("#generationPanel").querySelector("#wanSviModeBtn");
    if (sviBtn) {
        sviBtn.addEventListener("click", function (e) {
            e.stopPropagation();
            SB._toggleWanSviMode();
        });
    }

    // ── SVI group video playback (click completed groups) ────────────────
    SB.$("#generationPanel").querySelectorAll(".svi-group--has-video").forEach(function (group) {
        group.addEventListener("click", function (e) {
            // Don't trigger if clicking inside the editor or on a card
            if (e.target.closest(".wan-chain-editor") || e.target.closest(".card-pol")) return;
            var startIdx = parseInt(group.dataset.sviStart, 10);
            var shot = shots[startIdx];
            if (!shot || !shot.wanSviVideoUrl) return;

            // Toggle: close if already open
            var existingModal = group.querySelector(".svi-video-modal");
            if (existingModal) { existingModal.remove(); return; }

            var videoSrc = SB.resolveVideoUrl(shot.wanSviVideoUrl);
            var modalDiv = document.createElement("div");
            modalDiv.className = "svi-video-modal";
            modalDiv.innerHTML =
                '<video src="' + SB.escapeHtml(videoSrc) + '" controls loop autoplay muted></video>' +
                '<div class="svi-video-modal-actions">' +
                    '<button class="svi-video-close">Close</button>' +
                '</div>';

            // Insert into the editor slot
            var slot = group.querySelector(".svi-group-editor-slot");
            if (slot) {
                slot.appendChild(modalDiv);
            } else {
                group.appendChild(modalDiv);
            }

            modalDiv.querySelector(".svi-video-close").addEventListener("click", function (ev) {
                ev.stopPropagation();
                modalDiv.remove();
            });

            // Prevent the click from re-firing on the group
            modalDiv.addEventListener("click", function (ev) { ev.stopPropagation(); });
        });
    });

    // ── Drag-and-drop reordering ──────────────────────────────────────────
    (function () {
        var board = SB.$("#generationPanel").querySelector(".board");
        if (!board) return;
        var cards = board.querySelectorAll(".card-pol[draggable]");
        var dragSrcIdx = null;

        cards.forEach(function (card) {
            card.addEventListener("dragstart", function (e) {
                dragSrcIdx = parseInt(card.dataset.shotIdx, 10);
                card.classList.add("card-pol--dragging");
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", String(dragSrcIdx));
                setTimeout(function () { card.style.opacity = "0.4"; }, 0);
            });

            card.addEventListener("dragend", function () {
                card.classList.remove("card-pol--dragging");
                card.style.opacity = "";
                board.querySelectorAll(".card-pol--drag-over-left,.card-pol--drag-over-right").forEach(function (c) {
                    c.classList.remove("card-pol--drag-over-left");
                    c.classList.remove("card-pol--drag-over-right");
                });
                dragSrcIdx = null;
            });

            card.addEventListener("dragover", function (e) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                var targetIdx = parseInt(card.dataset.shotIdx, 10);
                if (targetIdx === dragSrcIdx) return;

                board.querySelectorAll(".card-pol--drag-over-left,.card-pol--drag-over-right").forEach(function (c) {
                    c.classList.remove("card-pol--drag-over-left");
                    c.classList.remove("card-pol--drag-over-right");
                });

                if (dragSrcIdx < targetIdx) {
                    card.classList.add("card-pol--drag-over-right");
                } else {
                    card.classList.add("card-pol--drag-over-left");
                }
            });

            card.addEventListener("dragleave", function () {
                card.classList.remove("card-pol--drag-over-left");
                card.classList.remove("card-pol--drag-over-right");
            });

            card.addEventListener("drop", function (e) {
                e.preventDefault();
                e.stopPropagation();
                var targetIdx = parseInt(card.dataset.shotIdx, 10);
                if (dragSrcIdx === null || dragSrcIdx === targetIdx) return;

                var shots = SB.state.storyboardShots;
                var moved = shots.splice(dragSrcIdx, 1)[0];
                shots.splice(targetIdx, 0, moved);
                SB.saveStoryboardShots(shots);
                SB.renderStoryboardPreview();
            });
        });
    })();
};

// ---- Scene import dialog ----

SB._showSceneImportDialog = function (sceneLabel, type, callback) {
    var esc = SB.escapeHtml;
    var allEntities = SB.loadEntities(type);
    if (!allEntities.length) {
        alert("No " + type + " in the library yet. Create some first.");
        return;
    }

    var roster = SB.getSceneRoster(sceneLabel);
    var importedIds = (roster && roster[type]) ? roster[type].slice() : [];

    // Build overlay
    var overlay = document.createElement("div");
    overlay.className = "scene-import-overlay";

    var typeLabel = { styles: "Styles", characters: "Characters", locations: "Locations", actions: "Poses" }[type] || type;

    var listHtml = allEntities.slice().sort(function (a, b) {
        return a.name.localeCompare(b.name);
    }).map(function (e) {
        var checked = importedIds.indexOf(e.id) >= 0 ? " checked" : "";
        var latestAsset = SB.assets.query({ entityId: e.id, type: "image" })[0];
        var latest = latestAsset ? latestAsset.url : null;
        var thumbHtml = latest
            ? '<img src="' + esc(SB.resolveImageUrl(latest)) + '" alt="" class="scene-import-thumb" />'
            : '<span class="scene-import-thumb scene-import-thumb--empty">' + esc(e.tag.slice(0, 2).toUpperCase()) + '</span>';
        return '<label class="scene-import-item">' +
            '<input type="checkbox" value="' + esc(e.id) + '"' + checked + ' />' +
            thumbHtml +
            '<span class="scene-import-name">' + esc(e.name) + '</span>' +
            '<span class="scene-import-tag">' + esc(e.tag) + '</span>' +
        '</label>';
    }).join("");

    overlay.innerHTML =
        '<div class="scene-import-modal">' +
            '<div class="scene-import-header">' +
                '<h3>Import ' + typeLabel + ' → ' + esc(sceneLabel) + '</h3>' +
                '<button type="button" class="btn btn-ghost scene-import-close">&times;</button>' +
            '</div>' +
            '<div class="scene-import-search-bar">' +
                '<input type="text" class="scene-import-search" placeholder="Search..." />' +
                '<button type="button" class="btn btn-ghost btn-xs scene-import-toggle-all">Select All</button>' +
            '</div>' +
            '<div class="scene-import-body">' + listHtml + '</div>' +
            '<div class="scene-import-footer">' +
                '<span class="scene-import-count">' + importedIds.length + ' selected</span>' +
                '<div class="scene-import-actions">' +
                    '<button type="button" class="btn btn-ghost scene-import-cancel">Cancel</button>' +
                    '<button type="button" class="btn btn-primary scene-import-confirm">Import</button>' +
                '</div>' +
            '</div>' +
        '</div>';

    document.body.appendChild(overlay);

    // ── Wiring ──

    var modal = overlay.querySelector(".scene-import-modal");
    var countEl = overlay.querySelector(".scene-import-count");

    function updateCount() {
        var n = overlay.querySelectorAll('.scene-import-body input[type="checkbox"]:checked').length;
        countEl.textContent = n + " selected";
    }

    // Checkbox changes
    overlay.querySelectorAll('.scene-import-body input[type="checkbox"]').forEach(function (cb) {
        cb.addEventListener("change", updateCount);
    });

    // Search filter
    var searchInput = overlay.querySelector(".scene-import-search");
    searchInput.addEventListener("input", function () {
        var q = searchInput.value.toLowerCase().trim();
        overlay.querySelectorAll(".scene-import-item").forEach(function (item) {
            var name = (item.querySelector(".scene-import-name") || {}).textContent || "";
            var tag = (item.querySelector(".scene-import-tag") || {}).textContent || "";
            item.style.display = (!q || name.toLowerCase().indexOf(q) >= 0 || tag.toLowerCase().indexOf(q) >= 0) ? "" : "none";
        });
    });

    // Select all / deselect all toggle
    var toggleBtn = overlay.querySelector(".scene-import-toggle-all");
    toggleBtn.addEventListener("click", function () {
        var boxes = overlay.querySelectorAll('.scene-import-body input[type="checkbox"]');
        var allChecked = Array.from(boxes).every(function (cb) { return cb.checked; });
        boxes.forEach(function (cb) { cb.checked = !allChecked; });
        toggleBtn.textContent = allChecked ? "Select All" : "Deselect All";
        updateCount();
    });

    // Close helpers
    function closeDialog() {
        overlay.remove();
    }

    overlay.querySelector(".scene-import-close").addEventListener("click", closeDialog);
    overlay.querySelector(".scene-import-cancel").addEventListener("click", closeDialog);
    overlay.addEventListener("click", function (e) {
        if (e.target === overlay) closeDialog();
    });

    // Confirm
    overlay.querySelector(".scene-import-confirm").addEventListener("click", function () {
        var selected = [];
        overlay.querySelectorAll('.scene-import-body input[type="checkbox"]:checked').forEach(function (cb) {
            selected.push(cb.value);
        });

        // Build or update roster for this scene + type
        var rosters = SB.loadSceneRosters();
        if (!rosters[sceneLabel]) rosters[sceneLabel] = { styles: [], characters: [], locations: [], actions: [] };
        rosters[sceneLabel][type] = selected;
        SB.saveSceneRosters(rosters);

        closeDialog();
        if (callback) callback();
    });

    // Focus the search
    setTimeout(function () { searchInput.focus(); }, 50);
};
