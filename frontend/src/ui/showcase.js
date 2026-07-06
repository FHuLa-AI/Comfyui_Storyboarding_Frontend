/**
 * showcase.js — "Character Showcase" generation, rendered INLINE in the
 * char-ref panel (#charRefPanel), not a modal.
 *
 * Two-stage WAN pipeline from the multi-view contact sheet:
 *   pass 1 → low-res 257-frame video   (POST /api/video/showcase/pass1, node 96)
 *   pass 2 → split/upscale/RTX final   (POST /api/video/showcase/pass2, node 883)
 *
 * Run state lives in SB._showcaseSession (NOT the DOM) so it survives panel
 * re-renders and navigation: the generation keeps polling, the floating
 * mini-preview tracks it when you leave the panel, and clicking that preview
 * re-opens this view exactly where it was. Entry point: SB.showcaseUI.open(entity).
 */
window.SB = window.SB || {};

SB.showcaseUI = (function () {

    var esc = function (s) { return SB.escapeHtml ? SB.escapeHtml(String(s == null ? "" : s)) : String(s); };
    function vurl(u) { return esc(SB.resolveVideoUrl ? SB.resolveVideoUrl(u) : u); }
    // Render target: the char-ref tab content area (falls back to the whole
    // panel for safety). Keeps the persistent tab bar from being wiped.
    function _panel() { return document.getElementById("charRefContent") || document.getElementById("charRefPanel"); }
    function _entity() {
        var s = SB._showcaseSession;
        if (!s) return null;
        return SB.loadEntities("characters").find(function (e) { return e.id === s.entityId; }) || null;
    }
    function _negDefault() {
        return (SB.getSetting && SB.getSetting("showcaseNegativePrompt")) ||
            "deformed, contortion, cripple, broken, grotesque, weird, horror, conjoined, twins, talking, chattering";
    }
    function _safeName(s) { return String((s && s.name) || "character").replace(/[^\w-]+/g, "_"); }

    // Infer gender from a character's canonical traits text (for prompt pronouns).
    // Defaults to female to match the historical default.
    function _inferGender(canonical) {
        var t = String(canonical || "").toLowerCase();
        if (/\b(male|man|men|boy|masculine|he|him|his|guy|gentleman)\b/.test(t)) {
            // but let an explicit female cue win if both appear
            if (!/\b(female|woman|women|girl|feminine|she|her|hers|lady)\b/.test(t)) return "male";
        }
        if (/\b(female|woman|women|girl|feminine|she|her|hers|lady)\b/.test(t)) return "female";
        return "female";
    }

    // Gather canonical traits from the character AND its ancestors — a child
    // entity (e.g. "Kael (Battle)") often only repeats the variant details and
    // inherits its core traits (incl. gender cues) from a parent.
    function _collectCanonical(entity) {
        if (!entity) return "";
        var list = SB.loadEntities("characters") || [];
        var byId = {};
        list.forEach(function (e) { byId[e.id] = e; });
        var parts = [], cur = entity, guard = 0, seen = {};
        while (cur && guard++ < 12 && !seen[cur.id]) {
            seen[cur.id] = true;
            if (cur.canonical && String(cur.canonical).trim()) parts.push(String(cur.canonical).trim());
            cur = cur.parentId ? byId[cur.parentId] : null;
        }
        return parts.join(". ");
    }

    function _newSession(entity) {
        var sheet = SB._activeSheet(entity, "charviews");
        var list = (SB.showcase && SB.showcase.listPresets) ? SB.showcase.listPresets() : [{ id: "mage", label: "Mage" }];
        var pid = list[0] ? list[0].id : "mage";
        var p = (SB.showcase && SB.showcase.presets && SB.showcase.presets[pid]) || {};
        var gender = p.gender || "female";
        return {
            entityId: entity.id,
            sheetIdx: _sheetIdxOf(entity).idx,
            name: entity.name || "Character",
            imageUrl: (sheet && sheet.sheetUrl) || null,
            preset: pid,
            gender: gender,
            prompt: (SB.showcase && SB.showcase.buildPrompt) ? SB.showcase.buildPrompt(pid, { gender: gender }) : "",
            actionPhrase: "",
            neg: _negDefault(),
            phase: "idle",       // idle | pass1 | review | pass2 | done
            lowresUrl: null,
            finalUrl: null,
            pct: 0,
            statusText: "",
            error: null,
            anim: null,          // PreviewAnimator (transient; retargeted on re-render)
        };
    }

    /* ---- persistence: resume a finished pass 1 across reloads, keyed per
       (character, contact-sheet) — bw_showcase_<id>_<sheetIdx> — so each
       multi-view sheet keeps its OWN showcase video. Persist once pass 1 is
       reviewable so a reload can pick it up; cleared once pass 2 finishes. */
    function _sessionKey(id, idx) { return "bw_showcase_" + id + "_" + (idx || 0); }
    // Active contact-sheet index (+ count) for a character.
    function _sheetIdxOf(entity) {
        try {
            var fresh = (SB.loadEntities("characters") || []).find(function (e) { return e.id === entity.id; }) || entity;
            var media = (fresh && fresh.media) || {};
            var ck = SB._sheetCollKey ? SB._sheetCollKey("charviews") : { list: "charViewsSheets", idx: "activeCharViewsIdx" };
            var list = media[ck.list] || [];
            var idx = media[ck.idx] || 0;
            if (idx >= list.length) idx = list.length ? list.length - 1 : 0;
            return { idx: idx, count: list.length };
        } catch (e) { return { idx: 0, count: 0 }; }
    }
    function _persistSession() {
        var s = SB._showcaseSession;
        if (!s || !SB.db || !SB.db.set) return;
        try {
            SB.db.set(_sessionKey(s.entityId, s.sheetIdx), JSON.stringify({
                entityId: s.entityId, sheetIdx: s.sheetIdx || 0, name: s.name, imageUrl: s.imageUrl,
                preset: s.preset, gender: s.gender, prompt: s.prompt, neg: s.neg,
                actionPhrase: s.actionPhrase || "",
                phase: s.phase, lowresUrl: s.lowresUrl, finalUrl: s.finalUrl,
                // In-progress pass markers — let a refresh reconnect to the live job.
                _activePromptId: s._activePromptId || null,
                _activeNodeId: s._activeNodeId || null,
                _activePass: s._activePass || null,
                createdAt: Date.now(),
            }));
        } catch (e) {}
    }
    function _clearActivePass() {
        var s = SB._showcaseSession;
        if (s) { s._activePromptId = null; s._activeNodeId = null; s._activePass = null; }
    }
    function _loadPersisted(entityId, idx) {
        if (!SB.db || !SB.db.get) return null;
        try {
            var raw = SB.db.get(_sessionKey(entityId, idx));
            if (!raw && (idx || 0) === 0) raw = SB.db.get("bw_showcase_" + entityId); // legacy (pre per-sheet)
            var d = JSON.parse(raw);
            if (!d || !d.entityId) return null;
            if (d.sheetIdx == null) d.sheetIdx = idx || 0;
            d.pct = 0; d.statusText = ""; d.error = null; d.previewUrl = null; d.anim = null;
            if (!d.neg) d.neg = _negDefault();
            // An in-progress pass was persisted — keep its phase so resume can
            // reconnect to the live job (resumeActive validates it's still active).
            if (d._activePromptId && d._activePass) {
                d.phase = d._activePass === 2 ? "pass2" : "pass1";
                return d;
            }
            // A finished pass 2 persists its final video — restore the done view.
            if (d.finalUrl) { d.phase = "done"; return d; }
            if (!d.lowresUrl) return null;   // otherwise only a reviewable pass 1
            d.phase = "review";
            return d;
        } catch (e) { return null; }
    }
    function _clearPersisted(entityId, idx) {
        if (SB.db && SB.db.remove) try { SB.db.remove(_sessionKey(entityId, idx)); } catch (e) {}
    }

    /* ---- register a generated clip in the character's gallery ---- */
    function _registerVideo(url, kind) {
        try {
            if (!url || !SB.assets || !SB.assets.add) return;
            var s = SB._showcaseSession;
            var ent = _entity();
            var sheet = ent && SB._activeSheet(ent, "charviews");
            var parentImg = (sheet && sheet.source) || (s && s.imageUrl);
            var parentAsset = SB.assets.getByUrl ? SB.assets.getByUrl(parentImg) : null;
            SB.assets.add({
                url: url, type: "video", parentUrl: parentImg,
                sourceEntity: (parentAsset && parentAsset.sourceEntity) ||
                    (ent ? { style: null, character: { id: ent.id, name: ent.name, tag: ent.tag }, action: null, location: null } : null),
                prompt: s ? s.prompt : "",
                meta: { showcase: kind, lowres: kind === "pass1" },
            });
        } catch (e) { console.warn("[showcase] register video failed", e); }
    }

    /* ---- ComfyUI history → video URL for a specific output node ---- */
    async function _videoUrlForNode(promptId, nodeId) {
        var apiBase = SB.getApiBaseUrl();
        var headers = { "x-comfyui-url": SB.getComfyUrl(), "x-comfyui-client-id": SB.comfyClientId };
        try {
            var r = await fetch(apiBase + "/api/history/" + promptId + "?by_node=true", { headers: headers });
            var hist = await r.json();
            var entry = (hist.raw || {})[promptId] || {};
            var nodeOut = (entry.outputs || {})[nodeId];
            if (!nodeOut) return null;
            function viewUrl(f) {
                if (!f || !f.filename) return null;
                return "/view?filename=" + encodeURIComponent(f.filename) +
                    "&subfolder=" + encodeURIComponent(f.subfolder || "") +
                    "&type=" + (f.type || "output");
            }
            var vids = nodeOut.videos || nodeOut.gifs || nodeOut.video || [];
            if (!Array.isArray(vids)) vids = [vids];
            for (var i = 0; i < vids.length; i++) { var u = viewUrl(vids[i]); if (u) return u; }
            var imgs = nodeOut.images || [];
            if (!Array.isArray(imgs)) imgs = [imgs];
            for (var j = 0; j < imgs.length; j++) {
                if (imgs[j].filename && /\.(mp4|webm|mov|mkv|avi)$/i.test(imgs[j].filename)) return viewUrl(imgs[j]);
            }
            return null;
        } catch (e) { return null; }
    }

    /* ---- live updaters (query the DOM fresh so they survive re-renders) ---- */
    function _ensureAnim() {
        var s = SB._showcaseSession; if (!s) return null;
        // The session animator exists and accumulates the current clip even when
        // the panel <img> is absent (navigated away) — so the mini-preview can be
        // seeded with the whole clip, and returning resumes it.
        if (!s.anim && SB.PreviewAnimator) s.anim = new SB.PreviewAnimator(null, { fps: 12 });
        var img = document.getElementById("scPreview");
        if (s.anim && img && s.anim._img !== img) {
            s.anim._img = img;
            img.style.display = "block";
            if (s.previewUrl) img.src = s.previewUrl;
            if (!s.anim._running && (s.anim._frames || []).length >= 2) s.anim._startLoop();
        }
        return s.anim;
    }
    function _setProgress(pct) {
        var s = SB._showcaseSession; if (!s) return;
        s.pct = pct;
        var fill = document.getElementById("scFill"); if (fill) fill.style.width = pct + "%";
        if (SB._updateMiniPreviewProgress) SB._updateMiniPreviewProgress(pct, s.statusText);
        if (SB._activeEntityGen) SB._activeEntityGen.percent = pct;
    }
    function _setStatus(t) {
        var s = SB._showcaseSession; if (!s) return;
        s.statusText = t;
        var st = document.getElementById("scStatus"); if (st) st.textContent = t;
    }
    function _addPreviewFrame(url) {
        var s = SB._showcaseSession; if (!s || !url) return;
        s.previewUrl = url;
        var a = _ensureAnim(); if (a) a.addFrame(url);
        if (SB._updateMiniPreviewImage) SB._updateMiniPreviewImage(url, true);
        if (SB._activeEntityGen) SB._activeEntityGen.previewUrl = url;
    }
    function _resetPreview() {
        var s = SB._showcaseSession; if (!s) return;
        if (s.anim) { try { s.anim.destroy(); } catch (e) {} s.anim = null; }
        s.previewUrl = null;
        var img = document.getElementById("scPreview");
        if (img) { img.style.display = "none"; img.removeAttribute("src"); }
    }
    // Hand the floating mini-preview the panel animator's accumulated frames so
    // it loops the WHOLE current clip, not just the last frame, the moment it
    // appears. Frames are shared (no longer revoked), so this is just a reference
    // copy. Only seeds once per appearance.
    function _seedMiniFromPanel() {
        var s = SB._showcaseSession;
        var img = document.getElementById("miniPreviewImg");
        if (!s || !s.anim || !img || !SB.PreviewAnimator) return;
        var frames = s.anim._frames || [];
        if (!frames.length) return;
        if (SB._miniPreviewAnimator && SB._miniPreviewAnimator._img === img &&
            (SB._miniPreviewAnimator._frames || []).length) return;   // already animating
        if (SB._miniPreviewAnimator) { try { SB._miniPreviewAnimator.stop(); } catch (e) {} }
        SB._miniPreviewAnimator = new SB.PreviewAnimator(img, { fps: 12 });
        SB._miniPreviewAnimator._frames = frames.slice();
        img.src = frames[frames.length - 1];
        if (frames.length >= 2) SB._miniPreviewAnimator._startLoop();
    }

    /* ---- Wait for a pass to finish, resolving with its output video URL.
       Completion = the output node appearing in ComfyUI history (the WS
       complete/error signal is unreliable across the multi-sampler passes).
       The WS is used only for live progress/preview, and an idle-based timeout
       (reset on any server event) handles the very long ~450s/step runs. ---- */
    function _waitForVideo(promptId, clientId, nodeId, label, entityId, passNum, onPct, onPreview) {
        return new Promise(function (resolve, reject) {
            var settled = false;
            var execErr = null;
            var startedAt = Date.now();
            var lastSeen = startedAt;
            function seen() { lastSeen = Date.now(); }

            if (SB._startGenTracking) SB._startGenTracking(label, { type: "characters", entityId: entityId, source: "entity" });
            SB.jobs.start({
                type: "video", shotIdx: -1, comfyUrl: SB.getComfyUrl(),
                clientId: clientId, promptId: promptId,
                // _showcase lets a refresh identify this as a showcase pass and
                // reconnect the live view to it (see resumeActive).
                meta: { label: label, _showcase: { entityId: entityId, pass: passNum, nodeId: nodeId, sheetIdx: (SB._showcaseSession && SB._showcaseSession.sheetIdx) || 0 } },
                onNode: function () { seen(); if (onPct) onPct(0); },
                onProgress: function (job, info) { seen(); if (onPct && (info.totalSteps || 0) > 1) onPct(info.percent || 0); },
                onPreview: function (job, pv) { seen(); if (onPreview && pv && pv.url) onPreview(pv); },
                onComplete: function () {},
                onError: function (job) { if (job && job._executionError) execErr = (job._executionError.message || "execution error"); },
            });

            // Persist the in-progress pass so a page refresh can reconnect to this
            // job (phase + active prompt/node), not just resume the pass-1 review.
            (function () {
                var _s = SB._showcaseSession;
                if (_s) { _s._activePromptId = promptId; _s._activeNodeId = nodeId; _s._activePass = passNum; _persistSession(); }
            })();

            var interval = 3000, graceMs = 12000;
            var IDLE_MS = 25 * 60 * 1000;      // 25 min of total silence → assume dead
            var HARD_MS = 6 * 60 * 60 * 1000;  // absolute safety ceiling
            var timer = setInterval(function () {
                if (settled) return;
                _videoUrlForNode(promptId, nodeId).then(function (url) {
                    if (settled) return;
                    if (url) {
                        settled = true; clearInterval(timer);
                        _clearActivePass();
                        if (SB._endGenTracking) SB._endGenTracking();
                        resolve(url); return;
                    }
                    var now = Date.now();
                    if (execErr && (now - startedAt) > graceMs) {
                        settled = true; clearInterval(timer);
                        _clearActivePass();
                        if (SB._endGenTracking) SB._endGenTracking();
                        reject(new Error(label + " failed: " + execErr)); return;
                    }
                    if ((now - lastSeen) > IDLE_MS || (now - startedAt) > HARD_MS) {
                        settled = true; clearInterval(timer);
                        _clearActivePass();
                        if (SB._endGenTracking) SB._endGenTracking();
                        reject(new Error(label + " stalled (no activity for " + Math.round((now - lastSeen) / 60000) + " min)")); return;
                    }
                }).catch(function () {});
            }, interval);
        });
    }

    /* ---- passes (operate on the session) ---- */
    async function _runPass1(seed) {
        var s = SB._showcaseSession;
        var apiBase = SB.getApiBaseUrl();
        _resetPreview();
        _setStatus("Pass 1 — generating low-res preview…");
        var body = { image_url: s.imageUrl, positive_prompt: s.prompt, negative_prompt: s.neg };
        if (seed != null && seed !== "") body.seed = seed;
        var r1 = await fetch(apiBase + "/api/video/showcase/pass1", { method: "POST", headers: SB.comfyHeaders(), body: JSON.stringify(body) });
        var d1 = await r1.json();
        if (!r1.ok) throw new Error(d1.error || "Pass 1 request failed");
        return await _waitForVideo(d1.prompt_id, d1.client_id, d1.output_node || "96", "Showcase — pass 1", s.entityId, 1,
            function (p) { _setProgress(p); _setStatus("Pass 1 — low-res preview " + p + "%"); },
            function (pv) { _addPreviewFrame(pv.url); });
    }
    async function _runPass2() {
        var s = SB._showcaseSession;
        var apiBase = SB.getApiBaseUrl();
        _resetPreview();
        _setStatus("Pass 2 — upscaling & refining…");
        var r2 = await fetch(apiBase + "/api/video/showcase/pass2", {
            method: "POST", headers: SB.comfyHeaders(),
            body: JSON.stringify({ image_url: s.imageUrl, video_url: s.lowresUrl, positive_prompt: s.prompt, negative_prompt: s.neg }),
        });
        var d2 = await r2.json();
        if (!r2.ok) throw new Error(d2.error || "Pass 2 request failed");
        var finalUrl = await _waitForVideo(d2.prompt_id, d2.client_id, d2.output_node || "883", "Showcase — pass 2", s.entityId, 2,
            function (p) { _setProgress(p); _setStatus("Pass 2 — upscaling " + p + "%"); },
            function (pv) { _addPreviewFrame(pv.url); });
        _registerVideo(finalUrl, "final");
        return finalUrl;
    }

    // Re-render the panel ONLY when the showcase view is the active one for this
    // character — so a phase change while the user is elsewhere (sheet view,
    // another feature) updates the session silently instead of hijacking the
    // panel. They'll see the new state when they return (open / mini-preview).
    function _maybeRender() {
        var s = SB._showcaseSession;
        if (!s || SB._charRefMode !== "showcase") return;
        var ent = _entity(), panel = _panel();
        if (panel && ent && SB.state && SB.state.activeEntity && SB.state.activeEntity.characters === ent.id) {
            _render(panel, ent);
        }
    }

    /* ---- orchestration: advance phase, re-render, keep the run alive ---- */
    async function _startPass1(seed) {
        var s = SB._showcaseSession; if (!s) return;
        s.phase = "pass1"; s.error = null; s.pct = 0;
        _maybeRender();
        try {
            var lowres = await _runPass1(seed);
            if (SB._showcaseSession !== s) return;   // session replaced/cleared meanwhile
            s.lowresUrl = lowres; s.phase = "review"; s.pct = 100;
            _registerVideo(lowres, "pass1");   // draft clip → gallery
            _persistSession();                 // resumable after reload
        } catch (err) {
            if (SB._showcaseSession !== s) return;
            console.error("[showcase] pass1 error", err);
            s.error = err.message; s.phase = "idle";
        }
        _maybeRender();
    }
    async function _startPass2() {
        var s = SB._showcaseSession; if (!s) return;
        s.phase = "pass2"; s.error = null; s.pct = 0;
        _maybeRender();
        try {
            var finalUrl = await _runPass2();
            if (SB._showcaseSession !== s) return;
            s.finalUrl = finalUrl; s.phase = "done"; s.pct = 100;
            _persistSession();   // finished — persist the done state so it survives reload/view switch
        } catch (err) {
            if (SB._showcaseSession !== s) return;
            console.error("[showcase] pass2 error", err);
            s.error = err.message; s.phase = "review";   // back to review so they can retry
        }
        _maybeRender();
    }

    /* ---- LLM slot-fill (vision model fills the dynamic prompt parts) ---- */
    function _parseSlots(text) {
        if (!text) return null;
        var t = String(text).trim().replace(/```json/gi, "```").replace(/```/g, "");
        var a = t.indexOf("{"), b = t.lastIndexOf("}");
        if (a < 0 || b < 0 || b < a) return null;
        try {
            var o = JSON.parse(t.slice(a, b + 1));
            var actions = Array.isArray(o.actions) ? o.actions
                : (typeof o.actions === "string" ? o.actions.split(/\s*[,;\n]\s*/) : []);
            return {
                gender: (/^(male|female)$/i.test(String(o.gender || "")) ? String(o.gender).toLowerCase() : ""),
                attire: o.attire || o.outfit || "",
                leadAction: o.leadAction || o.lead_action || o.lead || "",
                actions: actions.filter(Boolean),
                environment: o.environment || o.env || o.background || o.setting || "",
            };
        } catch (e) { return null; }
    }
    async function _generateSlotsFromImage(imageUrl, hint) {
        var apiBase = SB.getApiBaseUrl();
        var body = {
            image_url: imageUrl,
            keywords: hint || "",
            system_prompt: (SB.getSetting && SB.getSetting("showcaseSystemPrompt")) || "",
        };
        if (SB.getSetting) {
            body.ollama_url = SB.getSetting("ollamaUrl");
            body.ollama_model = SB.getSetting("ollamaModel");
            body.ollama_temperature = SB.getSetting("ollamaTemperature");
        }
        body.ollama_seed = -1;   // fresh random seed per call (see seed memory)
        var res = await fetch(apiBase + "/api/video/prompt", { method: "POST", headers: SB.comfyHeaders(), body: JSON.stringify(body) });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "LLM request failed");
        var text = await new Promise(function (resolve, reject) {
            SB.jobs.start({
                type: "video_prompt", shotIdx: -1, comfyUrl: SB.getComfyUrl(),
                clientId: data.client_id, promptId: data.prompt_id, meta: { label: "Showcase prompt" },
                onComplete: function (job, result) { resolve(result && result.text); },
                onError: function () { reject(new Error("LLM generation failed")); },
            });
        });
        var slots = _parseSlots(text);
        if (!slots) throw new Error("Could not parse the model's output as JSON. Raw: " + String(text || "").slice(0, 160));
        return slots;
    }

    /* ---- render the showcase into #charRefPanel from the session ---- */
    function _render(panel, entity) {
        var s = SB._showcaseSession;
        if (!panel || !s) return;
        var phase = s.phase;
        var hasSheet = !!s.imageUrl;

        var detailsOpen = (SB._scDetailsOpen != null) ? SB._scDetailsOpen : (phase === "idle");
        var info = _sheetIdxOf(entity);
        var running = (phase === "pass1" || phase === "pass2");

        var html = '<div style="display:flex;flex-direction:column;height:100%;min-height:0;position:relative;">' +
            '<div style="display:flex;align-items:center;gap:0.5rem;padding:0.5rem 0.6rem;flex:0 0 auto;">' +
                '<span style="font-weight:600;">Showcase — ' + esc(s.name) + '</span>' +
                (info.count > 1
                    ? '<span style="display:inline-flex;align-items:center;gap:2px;">' +
                        '<button type="button" class="btn btn-ghost btn-small" id="scPrevSheet"' + (running ? ' disabled title="Finish the current pass first"' : ' title="Previous sheet"') + '>' + SB.icon("chevron-left", 13) + '</button>' +
                        '<span style="font-size:0.76rem;opacity:0.8;">' + (info.idx + 1) + '/' + info.count + '</span>' +
                        '<button type="button" class="btn btn-ghost btn-small" id="scNextSheet"' + (running ? ' disabled title="Finish the current pass first"' : ' title="Next sheet"') + '>' + SB.icon("chevron-right", 13) + '</button>' +
                      '</span>'
                    : '') +
                '<span style="flex:1;"></span>' +
                (hasSheet ? '<button type="button" class="btn btn-ghost btn-small" id="scEditViews" title="Open the multi-view contact sheet to make quick edits">' + SB.icon("grid", 12) + ' Views</button>' : '') +
            '</div>';

        // ---- Result area (top, focused): the generated showcase / live pass.
        // Bottom padding leaves room for the collapsed details handle. ----
        html += '<div style="flex:1;min-height:0;overflow-y:auto;padding:0 0.6rem 42px;display:flex;flex-direction:column;gap:0.55rem;">';

        if (phase === "pass1" || phase === "pass2") {
            html +=
                '<img id="scPreview" alt="" style="' + (s.previewUrl ? "" : "display:none;") + 'width:100%;max-height:360px;object-fit:contain;border-radius:8px;background:#000;"' + (s.previewUrl ? ' src="' + esc(s.previewUrl) + '"' : "") + ' />' +
                '<div class="shot-video-progress-track"><div class="shot-video-progress-fill" id="scFill" style="width:' + (s.pct || 0) + '%"></div></div>' +
                '<div id="scStatus" style="font-size:0.8rem;">' + esc(s.statusText) + '</div>' +
                '<div style="font-size:0.78rem;opacity:0.7;">Running — you can leave this panel; a mini-preview tracks it and clicking it brings you back.</div>';
        } else if (phase === "review" && s.lowresUrl) {
            html +=
                '<div style="font-size:0.82rem;font-weight:600;">Pass 1 preview (low-res)</div>' +
                '<video src="' + vurl(s.lowresUrl) + '" controls loop autoplay muted style="width:100%;border-radius:8px;"></video>' +
                '<div style="display:flex;gap:0.4rem;flex-wrap:wrap;">' +
                    '<button type="button" class="btn btn-ghost btn-small" id="scRegen">' + SB.icon("refresh-cw", 12) + ' Regenerate pass 1</button>' +
                    '<button type="button" class="btn btn-primary btn-small" id="scContinue">' + SB.icon("arrow-right", 12) + ' Continue to pass 2</button>' +
                '</div>';
        } else if (phase === "done" && s.finalUrl) {
            html +=
                '<div style="font-size:0.82rem;font-weight:600;">Final showcase</div>' +
                '<video src="' + vurl(s.finalUrl) + '" controls loop autoplay muted style="width:100%;border-radius:8px;"></video>' +
                '<div style="display:flex;gap:0.4rem;flex-wrap:wrap;">' +
                    '<a class="btn btn-ghost btn-small" href="' + vurl(s.finalUrl) + '" download="' + esc(_safeName(s)) + '_showcase.mp4">' + SB.icon("download", 12) + ' Download</a>' +
                    '<button type="button" class="btn btn-ghost btn-small" id="scNew">' + SB.icon("plus", 12) + ' New showcase</button>' +
                '</div>';
        } else if (!hasSheet) {
            // No contact sheet yet — offer to build it (the showcase is generated
            // from the multi-view contact sheet).
            html +=
                '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.6rem;padding:1.4rem 0.6rem;text-align:center;opacity:0.9;">' +
                    (SB.icon ? SB.icon("user", 28) : "") +
                    '<div style="font-size:0.82rem;max-width:280px;">Build the multi-view contact sheet first — the showcase video is generated from it.</div>' +
                    '<button type="button" class="btn btn-primary btn-small" id="scBuildSheet">' + SB.icon("grid", 13) + ' Build contact sheet</button>' +
                '</div>';
        } else {
            // Idle, contact sheet ready — show it as the focus.
            html +=
                '<img alt="contact sheet" src="' + esc(SB.resolveImageUrl(s.imageUrl)) + '" style="width:100%;max-height:300px;object-fit:contain;border-radius:8px;background:#000;" />' +
                '<div style="font-size:0.78rem;opacity:0.7;">Set the action/type below, generate a prompt, then Generate Showcase.</div>';
        }

        if (s.error) html += '<div style="font-size:0.8rem;color:#f87171;">Error: ' + esc(s.error) + '</div>';
        html += '</div>';   // result area

        // ---- Details: pull-up drawer (collapsed shows only the handle, so the
        // showcase result stays fully visible without scrolling). ----
        html += '<div class="sc-details-drawer' + (detailsOpen ? ' sc-open' : '') + '" id="scDrawer">' +
            '<button type="button" class="sc-details-handle" id="scDetailsToggle">' +
                '<span class="sc-caret">▲</span><span>Details</span>' +
            '</button>' +
            '<div class="sc-details-body">' +
                '<div style="display:flex;gap:0.4rem;align-items:flex-end;">' +
                    '<label class="sc-field" style="flex:1;">' +
                        '<span>Action / type</span>' +
                        '<input type="text" id="scAction" class="sc-input" placeholder="e.g. fighting with a sword in a forest" value="' + esc(s.actionPhrase || "") + '" />' +
                    '</label>' +
                    '<button type="button" class="btn btn-primary btn-small" id="scGenPrompt"' + (hasSheet ? "" : ' disabled title="Build the contact sheet first"') + '>' + SB.icon("sparkles", 12) + ' Generate prompt</button>' +
                '</div>' +
                '<label class="sc-field"><span>Showcase prompt</span>' +
                    '<textarea id="scPrompt" rows="5" class="sc-input">' + esc(s.prompt) + '</textarea></label>' +
                '<label class="sc-field"><span>Negative prompt</span>' +
                    '<textarea id="scNeg" rows="2" class="sc-input">' + esc(s.neg) + '</textarea></label>' +
                (phase === "idle"
                    ? '<div><button type="button" class="btn btn-primary btn-small" id="scGenerate"' + (hasSheet ? "" : ' disabled title="Build the contact sheet first"') + '>' + SB.icon("video", 13) + ' Generate Showcase</button></div>'
                    : '') +
            '</div>' +
        '</div>';

        html += '</div>';

        panel.classList.add("char-ref-panel--visible");
        panel.innerHTML = html;

        var byId = function (id) { return panel.querySelector("#" + id); };

        // (Navigation between Showcase / Ref Sheet / Training is handled by the
        // persistent tab bar above this content area — no per-view Back button.)

        // Controls → write straight to the session so edits survive re-renders.
        var promptEl = byId("scPrompt"), negEl = byId("scNeg"), actionEl = byId("scAction");
        if (actionEl) actionEl.addEventListener("input", function () { s.actionPhrase = actionEl.value; });
        if (promptEl) promptEl.addEventListener("input", function () { s.prompt = promptEl.value; });
        if (negEl) negEl.addEventListener("input", function () { s.neg = negEl.value; });

        // Build the multi-view contact sheet when none exists yet.
        var buildSheet = byId("scBuildSheet");
        if (buildSheet) buildSheet.addEventListener("click", function () {
            if (SB._openCharRefSheet) SB._openCharRefSheet(_entity() || entity, "charviews");
        });

        // "Views" — jump to the multi-view contact sheet for quick edits.
        var editViews = byId("scEditViews");
        if (editViews) editViews.addEventListener("click", function () {
            if (SB._openCharRefSheet) SB._openCharRefSheet(_entity() || entity, "charviews");
        });

        // Pull-up details drawer toggle (remembered across re-renders).
        var drawerToggle = byId("scDetailsToggle");
        if (drawerToggle) drawerToggle.addEventListener("click", function () {
            var drawer = byId("scDrawer");
            if (!drawer) return;
            var nowOpen = !drawer.classList.contains("sc-open");
            drawer.classList.toggle("sc-open", nowOpen);
            SB._scDetailsOpen = nowOpen;
        });

        // Generate the showcase prompt from the contact sheet + the free-text
        // action phrase + the character's canonical traits (gender inferred).
        var genPromptBtn = byId("scGenPrompt");
        if (genPromptBtn) genPromptBtn.addEventListener("click", async function () {
            if (!s.imageUrl) { alert("Build the contact sheet first."); return; }
            var orig = genPromptBtn.innerHTML;
            genPromptBtn.disabled = true; genPromptBtn.textContent = "Generating…";
            genPromptBtn.classList.add("btn-pulse");
            try {
                var ent = _entity();
                var canonical = _collectCanonical(ent);
                var hint = "";
                if (s.actionPhrase && s.actionPhrase.trim()) hint += "Desired actions / type: " + s.actionPhrase.trim() + ". ";
                if (canonical) hint += "Character canonical traits: " + canonical + ". ";
                hint += 'Also include a "gender" field ("male" or "female") for the subject, judged from the image and traits.';
                var slots = await _generateSlotsFromImage(s.imageUrl, hint);
                // Prefer the vision model's gender; fall back to the traits text.
                var g = (slots.gender === "male" || slots.gender === "female") ? slots.gender : _inferGender(canonical);
                s.gender = g;
                s.prompt = SB.showcase.buildPrompt(s.preset || "mage", {
                    gender: g, attire: slots.attire, leadAction: slots.leadAction,
                    actions: slots.actions, environment: slots.environment,
                });
                if (promptEl) promptEl.value = s.prompt;
                if (SB.toast) SB.toast("Prompt generated");
            } catch (err) {
                console.error("[showcase] prompt gen error", err);
                alert("Couldn't generate prompt: " + err.message);
            } finally {
                if (genPromptBtn.isConnected) { genPromptBtn.disabled = false; genPromptBtn.innerHTML = orig; genPromptBtn.classList.remove("btn-pulse"); }
            }
        });

        var gen = byId("scGenerate");
        if (gen) gen.addEventListener("click", function () {
            if (!s.prompt || !s.prompt.trim()) { alert("Prompt is empty — generate or write one first."); return; }
            _startPass1();
        });
        var regen = byId("scRegen");
        if (regen) regen.addEventListener("click", function () {
            _startPass1(SB._randomSeed ? SB._randomSeed() : -1);   // fresh seed
        });
        var cont = byId("scContinue");
        if (cont) cont.addEventListener("click", function () { _startPass2(); });
        var newBtn = byId("scNew");
        if (newBtn) newBtn.addEventListener("click", function () {
            var ent = _entity();
            if (!ent) return;
            var idx = (SB._showcaseSession && SB._showcaseSession.sheetIdx) || 0;
            _clearPersisted(ent.id, idx);
            SB._showcaseSession = _newSession(ent);
            SB._showcaseSession.sheetIdx = idx;
            SB._showcaseSession._key = ent.id + "::" + idx;
            _render(panel, ent);
        });

        // Switch which contact sheet's showcase is shown — each sheet keeps its
        // own video. Disabled mid-pass (a running result isn't orphaned).
        function _switchShowcaseSheet(delta) {
            if (!SB._switchSheet || !SB._switchSheet(s.entityId, "charviews", delta)) return;
            var fresh = (SB.loadEntities("characters") || []).find(function (e) { return e.id === s.entityId; }) || entity;
            var info2 = _sheetIdxOf(fresh);
            SB._showcaseSession = _loadPersisted(fresh.id, info2.idx) || _newSession(fresh);
            SB._showcaseSession.sheetIdx = info2.idx;
            SB._showcaseSession._key = fresh.id + "::" + info2.idx;
            if (!SB._showcaseSession.name) SB._showcaseSession.name = fresh.name || "Character";
            var sheet2 = SB._activeSheet(fresh, "charviews");
            if (sheet2 && sheet2.sheetUrl) SB._showcaseSession.imageUrl = sheet2.sheetUrl;
            _render(panel, fresh);
        }
        var prevSheet = byId("scPrevSheet");
        if (prevSheet) prevSheet.addEventListener("click", function () { _switchShowcaseSheet(-1); });
        var nextSheet = byId("scNextSheet");
        if (nextSheet) nextSheet.addEventListener("click", function () { _switchShowcaseSheet(1); });

        // Restore the streaming preview frame immediately after a re-render.
        if ((phase === "pass1" || phase === "pass2") && s.previewUrl) _ensureAnim();
    }

    /* ---- entry point: open the showcase view in the panel ---- */
    function open(entity) {
        if (!entity) return;
        var panel = _panel();
        if (!panel) return;
        // Reuse a live session for this character+sheet (e.g. a run in progress);
        // else resume a persisted finished pass 1 if there is one; else fresh.
        // Read fresh — the passed entity can carry a stale active-sheet index.
        var fresh = (SB.loadEntities("characters") || []).find(function (e) { return e.id === entity.id; }) || entity;
        var info = _sheetIdxOf(fresh);
        var key = fresh.id + "::" + info.idx;
        if (!SB._showcaseSession || SB._showcaseSession._key !== key) {
            SB._showcaseSession = _loadPersisted(fresh.id, info.idx) || _newSession(fresh);
            SB._showcaseSession.sheetIdx = info.idx;
            SB._showcaseSession._key = key;
            if (!SB._showcaseSession.name) SB._showcaseSession.name = fresh.name || "Character";
        }
        // refresh the contact-sheet source in case it changed
        var sheet = SB._activeSheet(fresh, "charviews");
        if (sheet && sheet.sheetUrl) SB._showcaseSession.imageUrl = sheet.sheetUrl;
        if (!SB._showcaseSession.imageUrl) {
            alert("Build the multi-view contact sheet first — the showcase is generated from it.");
            return;
        }
        SB._charRefMode = "showcase";
        _render(panel, fresh);
    }

    // Keep a preview visible whenever a showcase run is active: the inline panel
    // when the showcase view is on screen, otherwise the floating mini-preview.
    // Called after every panel/feature render.
    function syncMiniPreview() {
        var g = SB._activeEntityGen, s = SB._showcaseSession;
        if (!g || !s || g.entityId !== s.entityId) return;   // only manage showcase runs
        var live = SB.state && SB.state.activeFeature === "characters" &&
            SB._charRefMode === "showcase" &&
            SB.state.activeEntity && SB.state.activeEntity.characters === s.entityId;
        if (live) { if (SB._hideMiniPreview) SB._hideMiniPreview(); }
        else { if (SB._showMiniPreview) SB._showMiniPreview(); _seedMiniFromPanel(); }
    }

    /* ---- resume: reconnect the live view to an in-flight showcase pass after a
       page refresh. Called on boot (main.js) AFTER SB.jobs.restore() so the job
       is already re-tracked and emitting preview/progress events. ---- */
    function resumeActive() {
        if (!SB.jobs || !SB.jobs.getActive) return;
        var active = SB.jobs.getActive() || [];
        var job = null;
        for (var i = 0; i < active.length; i++) {
            if (active[i].meta && active[i].meta._showcase) { job = active[i]; break; }
        }
        if (!job) return;
        var sc = job.meta._showcase;   // { entityId, pass, nodeId }
        var ent = (SB.loadEntities("characters") || []).find(function (e) { return e.id === sc.entityId; });
        if (!ent) return;

        // Reconstruct the session in the in-progress phase (not pass-1 review),
        // for the specific contact sheet the pass was started from.
        var scIdx = sc.sheetIdx || 0;
        var sess = _loadPersisted(sc.entityId, scIdx) || _newSession(ent);
        sess.entityId = sc.entityId;
        sess.sheetIdx = scIdx;
        sess._key = sc.entityId + "::" + scIdx;
        if (!sess.name) sess.name = ent.name || "Character";
        sess.phase = sc.pass === 2 ? "pass2" : "pass1";
        sess.pct = job.percent || 0;
        var sheet = SB._activeSheet(ent, "charviews");
        if (sheet && sheet.sheetUrl) sess.imageUrl = sheet.sheetUrl;
        sess._activePromptId = job.promptId;
        sess._activeNodeId = sc.nodeId;
        sess._activePass = sc.pass;
        SB._showcaseSession = sess;
        SB._charRefMode = SB._charRefMode || "showcase";

        _adoptJob(job, sc);
    }

    // Attach the reconstructed session to an already-tracked job: stream its
    // preview/progress into the inline view + mini, and poll history for reliable
    // completion (the WS "complete" signal is unreliable across showcase passes).
    function _adoptJob(job, sc) {
        var settled = false;
        var lastSeen = Date.now();
        var startedAt = job.createdAt || Date.now();
        var offP, offPr;
        function cleanup() { try { if (offPr) offPr(); } catch (e) {} try { if (offP) offP(); } catch (e) {} }

        offPr = SB.jobs.on("progress", function (j, info) {
            if (!j || j.id !== job.id || settled) return;
            lastSeen = Date.now();
            if (info && (info.totalSteps || 0) > 1) _setProgress(info.percent || 0);
        });
        offP = SB.jobs.on("preview", function (j, data) {
            if (!j || j.id !== job.id || settled) return;
            lastSeen = Date.now();
            if (data && data.url) _addPreviewFrame(data.url);
        });

        var IDLE_MS = 25 * 60 * 1000, HARD_MS = 6 * 60 * 60 * 1000;
        var timer = setInterval(function () {
            if (settled) return;
            _videoUrlForNode(job.promptId, sc.nodeId).then(function (url) {
                if (settled) return;
                if (url) {
                    settled = true; clearInterval(timer); cleanup();
                    _finishResumedPass(sc, url);
                    return;
                }
                var now = Date.now();
                if ((now - lastSeen) > IDLE_MS || (now - startedAt) > HARD_MS) {
                    settled = true; clearInterval(timer); cleanup();
                    var s = SB._showcaseSession;
                    if (s) { s.error = "Resume timed out"; s.phase = (sc.pass === 2 ? "review" : "idle"); }
                    _clearActivePass();
                    if (SB._endGenTracking) SB._endGenTracking();
                    _maybeRender();
                }
            }).catch(function () {});
        }, 3000);
    }

    // Advance the reconstructed session once the resumed pass's video appears.
    function _finishResumedPass(sc, url) {
        var s = SB._showcaseSession; if (!s) return;
        _clearActivePass();
        if (sc.pass === 1) {
            s.lowresUrl = url; s.phase = "review"; s.pct = 100;
            _registerVideo(url, "pass1");
            _persistSession();
        } else {
            s.finalUrl = url; s.phase = "done"; s.pct = 100;
            _registerVideo(url, "final");
            _persistSession();
        }
        if (SB._endGenTracking) SB._endGenTracking();
        _maybeRender();
    }

    /* ---- render the Showcase tab into a container (the char-ref content area).
       Like open() but targets the given element and never alerts — the entry /
       empty state is shown by _render itself. ---- */
    function renderInto(container, entity) {
        if (!container || !entity) return;
        // Always read fresh — the passed entity can be a stale closure copy with
        // an out-of-date active-sheet index.
        var fresh = (SB.loadEntities("characters") || []).find(function (e) { return e.id === entity.id; }) || entity;
        var info = _sheetIdxOf(fresh);
        var key = fresh.id + "::" + info.idx;
        if (!SB._showcaseSession || SB._showcaseSession._key !== key) {
            SB._showcaseSession = _loadPersisted(fresh.id, info.idx) || _newSession(fresh);
            SB._showcaseSession.sheetIdx = info.idx;
            SB._showcaseSession._key = key;
            if (!SB._showcaseSession.name) SB._showcaseSession.name = fresh.name || "Character";
        }
        var sheet = SB._activeSheet(fresh, "charviews");
        if (sheet && sheet.sheetUrl) SB._showcaseSession.imageUrl = sheet.sheetUrl;
        SB._charRefMode = "showcase";
        _render(container, fresh);
    }

    return {
        open: open, render: _render, renderInto: renderInto, syncMiniPreview: syncMiniPreview,
        resumeActive: resumeActive,
        // exposed for tests
        _loadPersisted: _loadPersisted, _persistSession: _persistSession,
        _finishResumedPass: _finishResumedPass,
    };

})();
