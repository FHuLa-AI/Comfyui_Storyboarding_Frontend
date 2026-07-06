/**
 * workshop.js — the Reference Workshop (Shot Workshop plan, phase A).
 *
 * Any image opens on a bench with a VERB toolbar — Change, Re-angle, Erase,
 * Extend, Cut out, Split people — plus one-tap structure extraction (pose /
 * depth / lineart / canny). Every verb is a tracked job through the existing
 * routes; every result becomes a step in a filmstrip history you can tap to
 * rewind. "Use this image" hands the current step back to wherever the
 * workshop was opened from (e.g. a composition-builder character slot).
 *
 * Verbs are model-agnostic: they call the app's verb routes, which resolve
 * to whatever workflow the user has bound (runtime switch) or the bundled
 * default. The UI never names a model.
 *
 * State lives in a module map (SB._workshop); DOM is a projection.
 */
window.SB = window.SB || {};

SB.workshop = (function () {

    var _s = null;   // open state

    var VERBS = [
        { id: "change",  icon: "wand",   label: "Change",   hint: "tell it what to do" },
        { id: "reangle", icon: "camera", label: "Re-angle", hint: "new camera position" },
        { id: "erase",   icon: "brush",  label: "Erase",    hint: "paint over what should go" },
        { id: "extend",  icon: "frame",  label: "Extend",   hint: "grow the canvas" },
        { id: "cutout",  icon: "select", label: "Cut out",  hint: "subject on transparent" },
        { id: "split",   icon: "person", label: "Split",    hint: "segment people/objects" },
    ];

    var EXTRACTS = [
        { kind: "pose",    icon: "pose",   label: "Pose" },
        { kind: "depth",   icon: "layers", label: "Depth" },
        { kind: "lineart", icon: "pencil", label: "Lines" },
        { kind: "canny",   icon: "bolt",   label: "Edges" },
    ];

    var ANGLES = [
        "front view", "back view", "left side view", "right side view",
        "high angle shot", "low angle shot", "close-up shot", "wide shot",
    ];

    // ---- Pure helpers (unit tested) ----

    /**
     * History step push: drops any redo-tail, appends, moves the cursor.
     * Returns the new index.
     */
    function pushStep(state, step) {
        state.history = state.history.slice(0, state.idx + 1);
        state.history.push(step);
        state.idx = state.history.length - 1;
        return state.idx;
    }

    /**
     * Map a client-space tap to SOURCE-image pixels (clamped). rect is the
     * displayed image's bounding rect. Pure — unit tested.
     */
    function clientPointToImage(cx, cy, rect, nw, nh) {
        var x = (cx - rect.left) / rect.width * nw;
        var y = (cy - rect.top) / rect.height * nh;
        return {
            x: Math.min(Math.max(0, Math.round(x)), Math.max(0, nw - 1)),
            y: Math.min(Math.max(0, Math.round(y)), Math.max(0, nh - 1)),
        };
    }

    /**
     * Split request body. Pins select ONE subject and OVERRIDE the prompt
     * (SAM3 unions text + point masks instead of refining, so sending both
     * would add everyone back). Pure — unit tested.
     */
    function splitBody(prompt, pts) {
        var body = {};
        var pos = (pts && pts.pos) || [], neg = (pts && pts.neg) || [];
        if (!pos.length && !neg.length) {
            body.prompt = (prompt || "").trim() || "person";
        }
        if (pos.length) body.positive_points = pos.map(function (p) { return { x: p.x, y: p.y }; });
        if (neg.length) body.negative_points = neg.map(function (p) { return { x: p.x, y: p.y }; });
        return body;
    }

    /**
     * Expansion geometry for the Extend verb: where the original lands on the
     * grown canvas. amounts = fraction of ORIGINAL size added per side.
     */
    function expandRect(w, h, dirs, amount) {
        var left = dirs.left ? Math.round(w * amount) : 0;
        var right = dirs.right ? Math.round(w * amount) : 0;
        var top = dirs.top ? Math.round(h * amount) : 0;
        var bottom = dirs.bottom ? Math.round(h * amount) : 0;
        return {
            W: w + left + right, H: h + top + bottom,
            x: left, y: top,
            grew: !!(left || right || top || bottom),
        };
    }

    // ---- Open / close ----

    /**
     * @param {string} imageUrl - /view URL or data URL
     * @param {object} [opts]   - { onUse(url), label }
     */
    function open(imageUrl, opts) {
        if (!imageUrl) return;
        _s = {
            history: [{ url: imageUrl, verb: null, label: (opts && opts.label) || "original",
                        extracts: {} }],
            idx: 0,
            busy: null,          // { label, pct } while a verb job runs
            verb: null,          // open verb panel id
            viewExtract: null,   // which attached map is being viewed (null = photo)
            dirs: { left: false, right: true, top: false, bottom: false },
            onUse: (opts && opts.onUse) || null,
            // Optional map consumer: when set, an extracted DEPTH layer gets
            // a "use depth" action (e.g. lock a shot's composition to it).
            onUseDepth: (opts && opts.onUseDepth) || null,
            _maskCanvas: null,   // offscreen mask (natural size) for Erase
            // Split (SAM3): concept prompt + point pins + resulting cutouts
            splitPrompt: "person",
            splitPts: { pos: [], neg: [] },  // [{x,y,nx,ny}] source px + normalized
            cutouts: [],                      // RGBA cutout URLs from the last split
        };
        _render();
    }

    function close() {
        _s = null;
        var el = document.getElementById("wsOverlay");
        if (el) el.remove();
    }

    function _cur() { return _s.history[_s.idx]; }

    function _src(url) {
        if (!url) return "";
        if (url.indexOf("data:") === 0) return url;
        return SB.resolveImageUrl ? SB.resolveImageUrl(url) : url;
    }

    // ---- Render ----

    function _render() {
        if (!_s) return;
        var esc = SB.escapeHtml;

        var overlay = document.getElementById("wsOverlay");
        if (!overlay) {
            overlay = document.createElement("div");
            overlay.id = "wsOverlay";
            overlay.className = "fwf-binder-overlay";
            document.body.appendChild(overlay);
        }

        var verbsHtml = VERBS.map(function (v) {
            return '<button type="button" class="ws-verb' + (_s.verb === v.id ? ' ws-verb--on' : '') +
                '" data-ws-verb="' + v.id + '" title="' + esc(v.hint) + '">' +
                SB.craftIcon(v.icon, 17) + '<span>' + v.label + '</span></button>';
        }).join("");

        var curExtracts = _cur().extracts || {};
        var extractsHtml = EXTRACTS.map(function (x) {
            var has = !!curExtracts[x.kind];
            return '<button type="button" class="ws-verb ws-verb--x' + (has ? ' ws-verb--has' : '') +
                '" data-ws-extract="' + x.kind + '" title="Extract ' + x.label.toLowerCase() +
                (has ? ' (again)' : '') + '">' +
                SB.craftIcon(x.icon, 15) + '<span>' + x.label + '</span></button>';
        }).join("");

        // Attached map chips — extracts live ALONGSIDE the photo (all four can
        // coexist); tap to view a map, tap "photo" to return.
        var mapChips = "";
        var exKinds = Object.keys(curExtracts);
        if (exKinds.length) {
            mapChips = '<div class="ws-extracts">' +
                '<button type="button" class="ws-exchip' + (!_s.viewExtract ? ' ws-exchip--on' : '') + '" data-ws-viewx="">' +
                    '<img src="' + esc(_src(_cur().url)) + '" alt="" /><span>photo</span></button>' +
                exKinds.map(function (k) {
                    return '<button type="button" class="ws-exchip' + (_s.viewExtract === k ? ' ws-exchip--on' : '') +
                        '" data-ws-viewx="' + k + '">' +
                        '<img src="' + esc(_src(curExtracts[k])) + '" alt="" /><span>' + k + '</span></button>';
                }).join("") +
            '</div>';
        }

        var viewUrl = (_s.viewExtract && curExtracts[_s.viewExtract])
            ? curExtracts[_s.viewExtract] : _cur().url;

        // Verb panel (under the toolbar)
        var panel = "";
        if (_s.verb === "change") {
            panel = '<div class="ws-panel">' +
                '<input type="text" id="wsChangeText" class="cb-seg-input" placeholder="raise his sword · make it night · turn her towards us" />' +
                '<button type="button" class="btn btn-primary btn-small" id="wsChangeGo">' + SB.craftIcon("wand", 13) + ' Go</button>' +
            '</div>';
        } else if (_s.verb === "reangle") {
            panel = '<div class="ws-panel ws-panel--wrap">' +
                ANGLES.map(function (a) {
                    return '<button type="button" class="ws-chip" data-ws-angle="' + esc(a) + '">' + esc(a) + '</button>';
                }).join("") +
            '</div>';
        } else if (_s.verb === "erase") {
            panel = '<div class="ws-panel">' +
                '<span class="cb-hint">paint over it, then</span>' +
                '<input type="text" id="wsEraseText" class="cb-seg-input" style="max-width:280px;" placeholder="what fills the space? (blank = background)" />' +
                '<button type="button" class="btn btn-primary btn-small" id="wsEraseGo">' + SB.craftIcon("brush", 13) + ' Erase</button>' +
                '<button type="button" class="btn btn-ghost btn-small" id="wsEraseClear">clear</button>' +
            '</div>';
        } else if (_s.verb === "extend") {
            var d = _s.dirs;
            panel = '<div class="ws-panel">' +
                ["left", "top", "bottom", "right"].map(function (k) {
                    return '<button type="button" class="ws-chip' + (d[k] ? ' ws-chip--on' : '') + '" data-ws-dir="' + k + '">' + k + '</button>';
                }).join("") +
                '<button type="button" class="btn btn-primary btn-small" id="wsExtendGo">' + SB.craftIcon("frame", 13) + ' Extend</button>' +
            '</div>';
        } else if (_s.verb === "split") {
            var np = _s.splitPts.pos.length, nn = _s.splitPts.neg.length;
            panel = '<div class="ws-panel">' +
                '<input type="text" id="wsSplitText" class="cb-seg-input" style="max-width:240px;' +
                    ((np || nn) ? 'opacity:.4;' : '') + '" ' +
                    'value="' + esc(_s.splitPrompt) + '" placeholder="person · cat, person:3" />' +
                '<span class="cb-hint">' +
                    ((np || nn)
                        ? 'pins pick ONE subject — prompt ignored (' + np + '+ / ' + nn + '−)'
                        : 'what to find — or tap a subject to pick it (alt-tap = exclude)') + '</span>' +
                ((np || nn) ? '<button type="button" class="btn btn-ghost btn-small" id="wsSplitClear">clear pins</button>' : '') +
                '<button type="button" class="btn btn-primary btn-small" id="wsSplitGo">' + SB.craftIcon("person", 13) + ' Split</button>' +
            '</div>';
        }

        // Point pins (split) — positioned over the displayed image by JS;
        // tap a pin to remove it.
        var pinsHtml = "";
        if (_s.verb === "split") {
            var pin = function (p, cls, i, neg) {
                return '<span class="ws-pin ' + cls + '" data-ws-pin ' +
                    'data-i="' + i + '" data-neg="' + (neg ? 1 : 0) + '" ' +
                    'data-nx="' + p.nx + '" data-ny="' + p.ny + '" title="Tap to remove"></span>';
            };
            pinsHtml = _s.splitPts.pos.map(function (p, i) { return pin(p, "ws-pin--pos", i, false); }).join("") +
                       _s.splitPts.neg.map(function (p, i) { return pin(p, "ws-pin--neg", i, true); }).join("");
        }

        // Cutout strip (split results): use / open as a new step / dismiss
        var cutsHtml = "";
        if (_s.cutouts.length) {
            cutsHtml = '<div class="ws-cuts">' +
                '<span class="ws-cuts-label">' + _s.cutouts.length + ' found</span>' +
                _s.cutouts.map(function (u, i) {
                    return '<div class="ws-cut">' +
                        '<img src="' + esc(_src(u)) + '" alt="" loading="lazy" />' +
                        '<div class="ws-cut-acts">' +
                            (_s.onUse ? '<button type="button" class="ws-cut-act" data-ws-cutuse="' + i + '" title="Crop to the subject and use it">use</button>' : '') +
                            '<button type="button" class="ws-cut-act" data-ws-cutopen="' + i + '" title="Crop and keep working on it here">open</button>' +
                        '</div>' +
                    '</div>';
                }).join("") +
                '<button type="button" class="ws-cut-x" id="wsCutsClear" title="Dismiss">&times;</button>' +
            '</div>';
        }

        var stripHtml = _s.history.map(function (h, i) {
            return '<div class="ws-step' + (i === _s.idx ? ' ws-step--on' : '') + '" data-ws-step="' + i + '" title="' + esc(h.label) + '">' +
                '<img src="' + esc(_src(h.url)) + '" alt="" loading="lazy" />' +
                '<span class="ws-step-label">' + esc(h.label) + '</span>' +
            '</div>';
        }).join("");

        overlay.innerHTML =
            '<div class="fwf-binder ws-panel-shell">' +
                '<div class="fwf-binder-head">' +
                    '<div>' +
                        '<div class="fwf-binder-title">' + SB.craftIcon("wand", 16) + ' Workshop</div>' +
                        '<div class="fwf-binder-sub">' +
                            (_s.busy ? esc(_s.busy.label) + ' — ' + (_s.busy.pct || 0) + '%'
                                     : 'Fix the picture, then use it — every step can be rewound') +
                        '</div>' +
                    '</div>' +
                    '<button type="button" class="btn btn-ghost training-close-btn" id="wsClose">&times;</button>' +
                '</div>' +
                '<div class="ws-verbs">' + verbsHtml + '<span class="ws-verbs-sep"></span>' + extractsHtml + '</div>' +
                panel +
                mapChips +
                '<div class="ws-view' + (_s.busy ? ' ws-view--busy' : '') + '">' +
                    '<img id="wsImage" src="' + esc(_src(viewUrl)) + '" alt="" />' +
                    pinsHtml +
                    '<canvas id="wsMask" class="ws-mask" style="display:' + (_s.verb === "erase" ? 'block' : 'none') + ';"></canvas>' +
                    (_s.busy ? '<div class="ws-busy">' + SB.craftIcon("sparkle", 22) + '<span id="wsBusyPct">' + (_s.busy.pct || 0) + '%</span></div>' : '') +
                '</div>' +
                cutsHtml +
                '<div class="ws-strip">' + stripHtml + '</div>' +
                '<div class="fwf-binder-foot">' +
                    '<span class="settings-hint">' + _s.history.length + ' step' + (_s.history.length !== 1 ? 's' : '') +
                        (_s.idx < _s.history.length - 1 ? ' · editing from step ' + (_s.idx + 1) : '') + '</span>' +
                    (_s.onUseDepth && curExtracts.depth
                        ? '<button type="button" class="btn btn-ghost" id="wsUseDepthBtn" ' +
                              'title="Lock the shot\'s composition to this depth map">' +
                              SB.craftIcon("layers", 14) + ' Use depth</button>'
                        : '') +
                    (_s.onUse
                        ? '<button type="button" class="btn btn-primary" id="wsUseBtn">' + SB.icon("check", 14) + ' Use this image</button>'
                        : '') +
                '</div>' +
            '</div>';

        _wire(overlay);
    }

    // ---- Wiring ----

    function _wire(overlay) {
        overlay.querySelector("#wsClose").addEventListener("click", close);
        overlay.addEventListener("click", function (e) { if (e.target === overlay) close(); });

        overlay.querySelectorAll("[data-ws-verb]").forEach(function (b) {
            b.addEventListener("click", function () {
                var v = b.dataset.wsVerb;
                if (v === "cutout") { _runVerb("cutout"); return; }
                _s.verb = (_s.verb === v) ? null : v;
                _render();
                if (_s.verb === "erase") _setupMask();
                var inp = document.getElementById("wsChangeText");
                if (inp) inp.focus();
            });
        });

        overlay.querySelectorAll("[data-ws-extract]").forEach(function (b) {
            b.addEventListener("click", function () { _runExtract(b.dataset.wsExtract); });
        });

        overlay.querySelectorAll("[data-ws-step]").forEach(function (s) {
            s.addEventListener("click", function () {
                _s.idx = parseInt(s.dataset.wsStep, 10);
                _s.verb = null;
                _s.viewExtract = null;
                _render();
            });
        });

        overlay.querySelectorAll("[data-ws-viewx]").forEach(function (c) {
            c.addEventListener("click", function () {
                _s.viewExtract = c.dataset.wsViewx || null;
                _render();
            });
        });

        var changeGo = overlay.querySelector("#wsChangeGo");
        if (changeGo) {
            var run = function () {
                var t = (document.getElementById("wsChangeText") || {}).value || "";
                if (t.trim()) _runVerb("change", { instruction: t.trim() });
            };
            changeGo.addEventListener("click", run);
            var ct = overlay.querySelector("#wsChangeText");
            if (ct) ct.addEventListener("keydown", function (e) { if (e.key === "Enter") run(); });
        }

        overlay.querySelectorAll("[data-ws-angle]").forEach(function (b) {
            b.addEventListener("click", function () {
                _runVerb("reangle", { angle: b.dataset.wsAngle });
            });
        });

        overlay.querySelectorAll("[data-ws-dir]").forEach(function (b) {
            b.addEventListener("click", function () {
                _s.dirs[b.dataset.wsDir] = !_s.dirs[b.dataset.wsDir];
                _render();
            });
        });
        var extendGo = overlay.querySelector("#wsExtendGo");
        if (extendGo) extendGo.addEventListener("click", function () { _runVerb("extend"); });

        var eraseGo = overlay.querySelector("#wsEraseGo");
        if (eraseGo) eraseGo.addEventListener("click", function () {
            var t = (document.getElementById("wsEraseText") || {}).value || "";
            _runVerb("erase", { instruction: t.trim() });
        });
        var eraseClear = overlay.querySelector("#wsEraseClear");
        if (eraseClear) eraseClear.addEventListener("click", function () {
            _s._maskCanvas = null;
            _setupMask();
        });

        // ── Split: prompt sync, tap-pins on the image, go/clear, cutouts ──
        var splitText = overlay.querySelector("#wsSplitText");
        if (splitText) {
            splitText.addEventListener("input", function () {
                _s.splitPrompt = splitText.value;
            });
            splitText.addEventListener("keydown", function (e) {
                if (e.key === "Enter") _runVerb("split");
            });
        }
        var splitGo = overlay.querySelector("#wsSplitGo");
        if (splitGo) splitGo.addEventListener("click", function () { _runVerb("split"); });
        var splitClear = overlay.querySelector("#wsSplitClear");
        if (splitClear) splitClear.addEventListener("click", function () {
            _s.splitPts = { pos: [], neg: [] };
            _render();
        });

        if (_s.verb === "split") {
            var imgEl = document.getElementById("wsImage");
            if (imgEl) {
                imgEl.style.cursor = "crosshair";
                var addPin = function (e, negative) {
                    var rect = imgEl.getBoundingClientRect();
                    var pt = clientPointToImage(e.clientX, e.clientY, rect,
                        imgEl.naturalWidth || rect.width, imgEl.naturalHeight || rect.height);
                    pt.nx = (e.clientX - rect.left) / rect.width;
                    pt.ny = (e.clientY - rect.top) / rect.height;
                    (negative ? _s.splitPts.neg : _s.splitPts.pos).push(pt);
                    _render();
                };
                imgEl.addEventListener("click", function (e) {
                    addPin(e, e.altKey || e.ctrlKey);
                });
                imgEl.addEventListener("contextmenu", function (e) {
                    e.preventDefault();
                    addPin(e, true);
                });
                var place = function () { _positionSplitPins(); };
                if (imgEl.complete) place(); else imgEl.addEventListener("load", place);
            }

            // Tap a pin to remove it (the pin is the click target, so this
            // never falls through to the image's add-pin handler).
            overlay.querySelectorAll("[data-ws-pin]").forEach(function (pin) {
                pin.addEventListener("click", function (e) {
                    e.stopPropagation();
                    var list = pin.dataset.neg === "1" ? _s.splitPts.neg : _s.splitPts.pos;
                    list.splice(parseInt(pin.dataset.i, 10), 1);
                    _render();
                });
            });
        }

        overlay.querySelectorAll("[data-ws-cutuse]").forEach(function (b) {
            b.addEventListener("click", function () {
                var u = _s.cutouts[parseInt(b.dataset.wsCutuse, 10)];
                if (!u) return;
                _cropAlpha(u).then(function (cropped) {
                    if (!_s) return;
                    var cb = _s.onUse;
                    close();
                    if (cb) cb(cropped);
                });
            });
        });
        overlay.querySelectorAll("[data-ws-cutopen]").forEach(function (b) {
            b.addEventListener("click", function () {
                var i = parseInt(b.dataset.wsCutopen, 10);
                var u = _s.cutouts[i];
                if (!u) return;
                _cropAlpha(u).then(function (cropped) {
                    if (!_s) return;
                    pushStep(_s, { url: cropped, verb: "split",
                                   label: "cutout " + (i + 1), extracts: {} });
                    _s.viewExtract = null;
                    _s.verb = null;
                    _render();
                });
            });
        });
        var cutsClear = overlay.querySelector("#wsCutsClear");
        if (cutsClear) cutsClear.addEventListener("click", function () {
            _s.cutouts = [];
            _render();
        });

        var useBtn = overlay.querySelector("#wsUseBtn");
        if (useBtn) useBtn.addEventListener("click", function () {
            var cb = _s.onUse;
            var url = _cur().url;
            close();
            if (cb) cb(url);
        });

        // "Use depth" keeps the Workshop OPEN — the user often wants to keep
        // fixing the photo after locking the composition to its depth.
        var useDepthBtn = overlay.querySelector("#wsUseDepthBtn");
        if (useDepthBtn) useDepthBtn.addEventListener("click", function () {
            var u = (_cur().extracts || {}).depth;
            if (u && _s.onUseDepth) {
                _s.onUseDepth(u);
                if (SB.toast) SB.toast("Depth map sent");
            }
        });

        if (_s.verb === "erase") _setupMask();
    }

    /** Pins sit over the letterboxed image — position from its actual rect. */
    function _positionSplitPins() {
        var img = document.getElementById("wsImage");
        var view = img && img.parentElement;
        if (!img || !view) return;
        var vr = view.getBoundingClientRect();
        var ir = img.getBoundingClientRect();
        view.querySelectorAll("[data-ws-pin]").forEach(function (pin) {
            var nx = parseFloat(pin.dataset.nx), ny = parseFloat(pin.dataset.ny);
            pin.style.left = (ir.left - vr.left + nx * ir.width) + "px";
            pin.style.top = (ir.top - vr.top + ny * ir.height) + "px";
            pin.style.display = "block";
        });
    }

    /** Crop an RGBA cutout to its subject's alpha bounding box (+4% pad). */
    function _cropAlpha(url) {
        return new Promise(function (resolve) {
            var img = new Image();
            img.onload = function () {
                try {
                    var W = img.naturalWidth, H = img.naturalHeight;
                    var c = document.createElement("canvas");
                    c.width = W; c.height = H;
                    var ctx = c.getContext("2d");
                    ctx.drawImage(img, 0, 0);
                    var px = ctx.getImageData(0, 0, W, H).data;
                    var ab = SB.compositionBuilder && SB.compositionBuilder.alphaBounds;
                    var b = ab ? ab(px, W, H, 8) : null;
                    if (!b) { resolve(url); return; }
                    var pad = Math.round(Math.max(b.w, b.h) * 0.04);
                    var x0 = Math.max(0, b.x - pad), y0 = Math.max(0, b.y - pad);
                    var w = Math.min(W, b.x + b.w + pad) - x0;
                    var h = Math.min(H, b.y + b.h + pad) - y0;
                    var c2 = document.createElement("canvas");
                    c2.width = w; c2.height = h;
                    c2.getContext("2d").drawImage(c, x0, y0, w, h, 0, 0, w, h);
                    resolve(c2.toDataURL("image/png"));
                } catch (e) {
                    resolve(url);   // tainted canvas etc. — full frame still works
                }
            };
            img.onerror = function () { resolve(url); };
            img.src = _src(url);
        });
    }

    // ---- Erase mask drawing ----

    function _setupMask() {
        var img = document.getElementById("wsImage");
        var cv = document.getElementById("wsMask");
        if (!img || !cv) return;

        function fit() {
            cv.width = img.clientWidth;
            cv.height = img.clientHeight;
            cv.style.width = img.clientWidth + "px";
            cv.style.height = img.clientHeight + "px";
            // repaint existing strokes scaled
            if (_s._maskCanvas) {
                var ctx = cv.getContext("2d");
                ctx.clearRect(0, 0, cv.width, cv.height);
                ctx.globalAlpha = 0.55;
                ctx.drawImage(_s._maskCanvas, 0, 0, cv.width, cv.height);
                ctx.globalAlpha = 1;
            }
        }
        if (img.complete) fit(); else img.onload = fit;

        var drawing = false;
        function _natural() {
            if (!_s._maskCanvas) {
                var m = document.createElement("canvas");
                m.width = img.naturalWidth || 1024;
                m.height = img.naturalHeight || 1024;
                var mctx = m.getContext("2d");
                mctx.fillStyle = "#000";
                mctx.fillRect(0, 0, m.width, m.height);
                _s._maskCanvas = m;
            }
            return _s._maskCanvas;
        }
        function stroke(e) {
            var r = cv.getBoundingClientRect();
            var x = (e.clientX - r.left) / r.width;
            var y = (e.clientY - r.top) / r.height;
            var m = _natural();
            var mctx = m.getContext("2d");
            mctx.fillStyle = "#fff";
            mctx.beginPath();
            mctx.arc(x * m.width, y * m.height, Math.max(14, m.width * 0.035), 0, Math.PI * 2);
            mctx.fill();
            var ctx = cv.getContext("2d");
            ctx.fillStyle = "rgba(248,113,113,.5)";
            ctx.beginPath();
            ctx.arc(x * cv.width, y * cv.height, Math.max(6, cv.width * 0.035), 0, Math.PI * 2);
            ctx.fill();
        }
        cv.onpointerdown = function (e) { drawing = true; cv.setPointerCapture(e.pointerId); stroke(e); };
        cv.onpointermove = function (e) { if (drawing) stroke(e); };
        cv.onpointerup = function () { drawing = false; };
    }

    // ---- Verb execution (every verb = one tracked job) ----

    function _busy(label) {
        _s.busy = { label: label, pct: 0 };
        _render();
    }

    function _jobDone(label, url) {
        if (!_s) return;
        _s.busy = null;
        if (url) {
            var prev = _cur().url;
            pushStep(_s, { url: url, verb: label, label: label, extracts: {} });
            _s.viewExtract = null;
            // Lineage into the asset registry (originals that are data URLs
            // aren't registry entries — skip those)
            if (prev && prev.indexOf("data:") !== 0 && SB.assets && SB.assets.addEdit) {
                try { SB.assets.addEdit(prev, url, label, label); } catch (e) {}
            }
            _s.verb = null;
            _s._maskCanvas = null;
        }
        _render();
    }

    function _track(stageType, promptId, clientId, label) {
        SB.jobs.start({
            type: stageType,
            comfyUrl: SB.getComfyUrl(),
            clientId: clientId,
            promptId: promptId,
            meta: { _genLabel: "Workshop: " + label },
            onProgress: function (job, info) {
                if (!_s || !_s.busy) return;
                _s.busy.pct = info.percent || 0;
                var el = document.getElementById("wsBusyPct");
                if (el) el.textContent = _s.busy.pct + "%";
            },
            onComplete: function (job, result) {
                var url = result.editUrl ||
                    (result.outputs && result.outputs[0]) || null;
                _jobDone(label, url);
                if (!url) alert("The " + label + " step returned nothing — try again.");
            },
            onError: function (job) {
                if (_s) { _s.busy = null; _render(); }
                alert(label + " failed: " + (job.error || "unknown error"));
            },
        });
    }

    /**
     * Split completion keeps ALL outputs (one RGBA cutout per detected
     * instance) — they land in the cutout strip, not the history.
     */
    function _trackSplit(promptId, clientId) {
        SB.jobs.start({
            type: "sam_segment",
            comfyUrl: SB.getComfyUrl(),
            clientId: clientId,
            promptId: promptId,
            meta: { _genLabel: "Workshop: split" },
            onProgress: function (job, info) {
                if (!_s || !_s.busy) return;
                _s.busy.pct = info.percent || 0;
                var el = document.getElementById("wsBusyPct");
                if (el) el.textContent = _s.busy.pct + "%";
            },
            onComplete: function (job, result) {
                if (!_s) return;
                _s.busy = null;
                var outs = (result.outputs || []).filter(Boolean);
                if (!outs.length && result.editUrl) outs = [result.editUrl];
                _s.cutouts = outs;
                _render();
                if (!outs.length) {
                    alert("Split found nothing — adjust the prompt, add pins, or lower the threshold.");
                }
            },
            onError: function (job) {
                if (_s) { _s.busy = null; _render(); }
                alert("Split failed: " + (job.error || "unknown error"));
            },
        });
    }

    async function _post(path, body) {
        var res = await fetch(SB.getApiBaseUrl() + path, {
            method: "POST",
            headers: SB.comfyHeaders(),
            body: JSON.stringify(body),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Request failed");
        return data;
    }

    async function _runVerb(verb, opts) {
        if (!_s || _s.busy) return;
        opts = opts || {};
        var url = _cur().url;
        try {
            if (verb === "change") {
                _busy("changing");
                var d1 = await _post("/api/edit/instruct",
                    { image_url: url, edit_instruction: opts.instruction });
                _track("edit_instruct", d1.prompt_id, d1.client_id, opts.instruction.slice(0, 24));

            } else if (verb === "reangle") {
                _busy("re-angling");
                var d2 = await _post("/api/edit/camera",
                    { image_url: url, camera_prompt: "<sks> " + opts.angle });
                _track("edit_camera", d2.prompt_id, d2.client_id, opts.angle);

            } else if (verb === "erase") {
                if (!_s._maskCanvas) { alert("Paint over what should go first."); return; }
                _busy("erasing");
                var d3 = await _post("/api/edit/inpaint", {
                    image_url: url,
                    mask: _s._maskCanvas.toDataURL("image/png"),
                    positive_prompt: opts.instruction ||
                        "remove it, fill with the surrounding background naturally",
                });
                _track("edit_inpaint", d3.prompt_id, d3.client_id, "erase");

            } else if (verb === "extend") {
                var comp = await _composeExtend(url, _s.dirs, 0.5);
                if (!comp) { alert("Pick at least one direction."); return; }
                _busy("extending");
                var d4 = await _post("/api/edit/outpaint", {
                    composited_image: comp.dataUrl,
                    edit_instruction: "extend the scene naturally into the gray area",
                    original_width: comp.ow, original_height: comp.oh,
                });
                _track("edit_outpaint", d4.prompt_id, d4.client_id, "extend");

            } else if (verb === "cutout") {
                _busy("cutting out");
                var d5 = await _post("/api/edit/remove-bg", { image_url: url });
                _track("bg_remove", d5.prompt_id, d5.client_id, "cutout");

            } else if (verb === "split") {
                _busy("splitting");
                var body = splitBody(_s.splitPrompt, _s.splitPts);
                body.image_url = url;
                var d6 = await _post("/api/sam/segment", body);
                _trackSplit(d6.prompt_id, d6.client_id);
            }
        } catch (e) {
            if (_s) { _s.busy = null; _render(); }
            alert(e.message);
        }
    }

    async function _runExtract(kind) {
        if (!_s || _s.busy) return;
        try {
            _busy("extracting " + kind);
            var d = await _post("/api/preprocess/" + kind, { image_url: _cur().url });
            // Extractions ATTACH to the current step (photo stays the working
            // image; pose+depth+lines+edges can all coexist) — they are not
            // history steps.
            SB.jobs.start({
                type: "preprocess",
                comfyUrl: SB.getComfyUrl(),
                clientId: d.client_id,
                promptId: d.prompt_id,
                meta: { _genLabel: "Extract " + kind },
                onProgress: function (job, info) {
                    if (!_s || !_s.busy) return;
                    _s.busy.pct = info.percent || 0;
                    var el = document.getElementById("wsBusyPct");
                    if (el) el.textContent = _s.busy.pct + "%";
                },
                onComplete: function (job, result) {
                    if (!_s) return;
                    _s.busy = null;
                    var url = (result.outputs && result.outputs[0]) || null;
                    if (url) {
                        _cur().extracts = _cur().extracts || {};
                        _cur().extracts[kind] = url;
                        _s.viewExtract = kind;
                    } else {
                        alert("Extraction returned nothing — try again.");
                    }
                    _render();
                },
                onError: function (job) {
                    if (_s) { _s.busy = null; _render(); }
                    alert("Extract " + kind + " failed: " + (job.error || "unknown error"));
                },
            });
        } catch (e) {
            if (_s) { _s.busy = null; _render(); }
            alert(e.message);
        }
    }

    /** Build the expanded canvas for the Extend verb (gray fill = new area). */
    function _composeExtend(url, dirs, amount) {
        return new Promise(function (resolve) {
            var img = new Image();
            img.onload = function () {
                var r = expandRect(img.naturalWidth, img.naturalHeight, dirs, amount);
                if (!r.grew) { resolve(null); return; }
                var c = document.createElement("canvas");
                c.width = r.W; c.height = r.H;
                var ctx = c.getContext("2d");
                ctx.fillStyle = "#808080";
                ctx.fillRect(0, 0, r.W, r.H);
                ctx.drawImage(img, r.x, r.y);
                resolve({ dataUrl: c.toDataURL("image/png"),
                          ow: img.naturalWidth, oh: img.naturalHeight });
            };
            img.onerror = function () { resolve(null); };
            img.src = _src(url);
        });
    }

    return {
        open: open,
        close: close,
        // exposed for tests
        pushStep: pushStep,
        expandRect: expandRect,
        clientPointToImage: clientPointToImage,
        splitBody: splitBody,
    };
})();
