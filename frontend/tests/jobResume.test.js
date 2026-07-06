/**
 * Node test for universal job-resume navigation context:
 *   jobs.js   — start() stamps job.meta._returnTo; _restore() rebuilds
 *               SB._activeEntityGen (incl. .returnTo) from it.
 *   quick-gen.js — _miniPreviewNavigate() drives off the returnTo descriptor.
 *
 * Run with:  node frontend/tests/jobResume.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.document = {
    getElementById: () => null,
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} } }),
    addEventListener: () => {},
};
window.SB = window.SB || {};

// ---- Minimal SB stubs needed to load + drive jobs.js / quick-gen.js ----
SB.activeJobs = {};
SB.comfyClientId = "test-client";
SB.comfyWs = { track() {}, untrack() {} };
SB.getApiBaseUrl = () => "";
(function () {
    const mem = {};
    SB.db = { get: (k) => (k in mem ? mem[k] : null), set: (k, v) => { mem[k] = v; }, _mem: mem };
})();

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(ROOT, "jobs.js"));
load(path.join(ROOT, "ui", "quick-gen.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (a === b) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

function persistedJob(jobId) {
    const blob = JSON.parse(SB.db.get("bw_active_jobs") || "{}");
    return blob[jobId] || null;
}

// ───────────────────────── Part A — start() stamps _returnTo ─────────────────────────
// Every gen path sets SB._activeEntityGen right before SB.jobs.start(); start()
// must capture the FULL nav context onto job.meta._returnTo, recovering entityId
// even for jobs whose start() opts omit it (showcase video, char-views, ref-sheet).
(function () {
    function startWith(gen, charRefMode, opts) {
        SB._activeEntityGen = gen;
        SB._charRefMode = charRefMode;
        const id = SB.jobs.start(Object.assign({ comfyUrl: "http://c", clientId: "cl", promptId: "pid_" + Math.random() }, opts));
        return persistedJob(id).meta._returnTo;
    }

    // Showcase video: start() gets type:"video", shotIdx:-1, NO entityId — but the
    // in-memory gen (from _startGenTracking) carries entityId + characters.
    let rt = startWith(
        { type: "characters", entityId: "char1", source: "entity", shotIdx: null, jobId: null },
        "showcase", { type: "video", shotIdx: -1 });
    eq(rt.entityId, "char1", "showcase: entityId recovered from gen");
    eq(rt.entityType, "characters", "showcase: entityType");
    eq(rt.source, "entity", "showcase: source");
    eq(rt.charRefMode, "showcase", "showcase: charRefMode captured from live _charRefMode");

    // Char-views: edit_camera, shotIdx:-1, entityId now fed via _startGenTracking.
    rt = startWith(
        { type: "characters", entityId: "char2", source: "entity", shotIdx: null, jobId: null },
        "charviews", { type: "edit_camera", shotIdx: -1 });
    eq(rt.entityId, "char2", "char-views: entityId");
    eq(rt.charRefMode, "charviews", "char-views: charRefMode");
    eq(rt.source, "entity", "char-views: source");

    // Shot video: source shot, real shotIdx, no entity, not in a char ref view.
    rt = startWith(
        { type: "job", entityId: null, source: "shot", shotIdx: 5, jobId: null },
        null, { type: "video", shotIdx: 5 });
    eq(rt.shotIdx, 5, "shot: shotIdx");
    eq(rt.source, "shot", "shot: source");
    eq(rt.charRefMode, null, "shot: no charRefMode");
    eq(rt.entityId, null, "shot: no entityId");

    // Quick-gen entity image: _activeEntityGen set directly (no source field).
    rt = startWith(
        { type: "styles", entityId: "sty1", jobId: null, percent: 0, previewUrl: null },
        null, { type: "image", entityId: "sty1", entityType: "styles" });
    eq(rt.entityId, "sty1", "quick-gen: entityId");
    eq(rt.entityType, "styles", "quick-gen: entityType");
    eq(rt.shotIdx, null, "quick-gen: no shotIdx");
})();

// ───────────────────────── Part B — _restore() rebuilds _activeEntityGen ─────────────────────────
(function () {
    function restoreFrom(job) {
        const blob = {}; blob[job.id] = job;
        SB.db.set("bw_active_jobs", JSON.stringify(blob));
        SB._activeEntityGen = null;
        SB.jobs.restore();
        return SB._activeEntityGen;
    }

    // Modern record (with _returnTo): showcase video, entityId only in returnTo.
    let g = restoreFrom({
        id: "job_sc", type: "video", shotIdx: -1, entityId: null, entityType: null,
        promptId: "p", comfyUrl: "http://c", percent: 42, previewUrl: "blob:abc",
        createdAt: Date.now(), completedAt: null,
        meta: { _genLabel: "Showcase", _genSource: "entity",
            _returnTo: { entityId: "char1", entityType: "characters", shotIdx: -1, source: "entity", charRefMode: "showcase" } },
    });
    ok(!!g, "restore: rebuilt _activeEntityGen exists");
    eq(g.entityId, "char1", "restore: entityId from returnTo");
    eq(g.type, "characters", "restore: type from returnTo.entityType");
    eq(g.source, "entity", "restore: source from returnTo");
    eq(g.jobId, "job_sc", "restore: jobId");
    eq(g.percent, 42, "restore: percent carried");
    eq(g.previewUrl, "blob:abc", "restore: previewUrl carried");
    ok(g.returnTo && g.returnTo.charRefMode === "showcase", "restore: returnTo attached");

    // Legacy record (no _returnTo): falls back to raw job fields.
    g = restoreFrom({
        id: "job_legacy", type: "video", shotIdx: 3, entityId: null, entityType: null,
        promptId: "p2", comfyUrl: "http://c", percent: 10, previewUrl: null,
        createdAt: Date.now(), completedAt: null,
        meta: { _genSource: "shot" },
    });
    eq(g.source, "shot", "restore-legacy: source from _genSource");
    eq(g.shotIdx, 3, "restore-legacy: shotIdx from job");
    eq(g.returnTo, null, "restore-legacy: returnTo null");
})();

// ───────────────────────── Part C — _miniPreviewNavigate dispatch ─────────────────────────
(function () {
    let rec;
    function reset() {
        rec = { feature: null, shotDetail: null, showcaseOpen: null, hidden: false };
        SB.state = { activeEntity: {} };
        SB._charRefMode = null;
        SB._charRefLastEntityId = null;
        SB._showcaseSession = null;
        SB._lastGenNav = null;
        SB.setActiveFeature = (f) => { rec.feature = f; };
        SB._showShotDetail = (i) => { rec.shotDetail = i; };
        SB._hideMiniPreview = () => { rec.hidden = true; };
        SB.loadEntities = () => [{ id: "char1", name: "C" }];
        SB.showcaseUI = { open: (e) => { rec.showcaseOpen = e.id; } };
    }
    function nav(gen) { reset(); SB._activeEntityGen = gen; SB._miniPreviewNavigate(); }

    // Showcase — returnTo carries charRefMode; must reconstruct via open().
    nav({ returnTo: { source: "entity", entityId: "char1", entityType: "characters", charRefMode: "showcase", shotIdx: -1 } });
    eq(rec.feature, "characters", "nav-showcase: feature");
    eq(SB._charRefMode, "showcase", "nav-showcase: _charRefMode");
    eq(SB._charRefLastEntityId, "char1", "nav-showcase: _charRefLastEntityId set (prevents reset)");
    eq(SB.state.activeEntity.characters, "char1", "nav-showcase: activeEntity");
    eq(rec.showcaseOpen, "char1", "nav-showcase: showcaseUI.open() called");

    // Char-views — inline sheet view, no session reconstruction needed.
    nav({ returnTo: { source: "entity", entityId: "char1", entityType: "characters", charRefMode: "charviews", shotIdx: -1 } });
    eq(rec.feature, "characters", "nav-charviews: feature");
    eq(SB._charRefMode, "charviews", "nav-charviews: _charRefMode");
    eq(SB._charRefLastEntityId, "char1", "nav-charviews: _charRefLastEntityId set");
    eq(rec.showcaseOpen, null, "nav-charviews: open() NOT called");

    // Ref-sheet.
    nav({ returnTo: { source: "entity", entityId: "char1", entityType: "characters", charRefMode: "refsheet", shotIdx: -1 } });
    eq(SB._charRefMode, "refsheet", "nav-refsheet: _charRefMode");
    eq(rec.showcaseOpen, null, "nav-refsheet: open() NOT called");

    // Shot — to storyboard + shot detail.
    nav({ returnTo: { source: "shot", shotIdx: 7 } });
    eq(rec.feature, "storyboard", "nav-shot: feature");
    eq(rec.shotDetail, 7, "nav-shot: shot detail opened");
    ok(rec.hidden, "nav-shot: mini-preview hidden");

    // Entity image — no returnTo, uses live gen fields; default panel.
    nav({ type: "styles", entityId: "sty1" });
    eq(rec.feature, "styles", "nav-entity-image: feature");
    eq(SB.state.activeEntity.styles, "sty1", "nav-entity-image: activeEntity");
    eq(SB._charRefMode, null, "nav-entity-image: no charRefMode");
    eq(rec.showcaseOpen, null, "nav-entity-image: open() NOT called");

    // Showcase via live session fallback (returnTo has no charRefMode).
    reset();
    SB._showcaseSession = { entityId: "char1" };
    SB._activeEntityGen = { returnTo: { source: "entity", entityId: "char1", entityType: "characters", charRefMode: null, shotIdx: -1 } };
    SB._miniPreviewNavigate();
    eq(SB._charRefMode, "showcase", "nav-showcase-fallback: _charRefMode from live session");
    eq(rec.showcaseOpen, "char1", "nav-showcase-fallback: open() called");

    // Unknown — just dismiss.
    nav({ returnTo: { source: null }, type: "job" });
    ok(rec.hidden, "nav-unknown: dismissed");
    eq(rec.feature, null, "nav-unknown: no navigation");

    // Fallback: gen state cleared (e.g. between showcase passes / done overlay)
    // but the overlay is still up — navigate using the preserved SB._lastGenNav.
    reset();
    SB._activeEntityGen = null;
    SB._lastGenNav = { returnTo: { source: "entity", entityId: "char1", entityType: "characters", charRefMode: "showcase", shotIdx: -1 } };
    SB._miniPreviewNavigate();
    eq(rec.feature, "characters", "nav-lastGenNav: navigates from preserved target");
    eq(rec.showcaseOpen, "char1", "nav-lastGenNav: showcase reopened");
})();

// ───────────────────────── Part D — _applyRestoredResult saves results ─────────────────────────
(function () {
    let calls;
    function resetSaveMocks() {
        calls = { saveShots: 0, addVideo: [], addEdit: [], addApose: [], add: [], renderShot: 0, autoSaveEdit: [] };
        SB._autoSaveEditResult = (url, idx, type, prompt) => calls.autoSaveEdit.push([url, idx, type, prompt]);
        SB._mediaStep = (shot, step) => {
            shot.media = shot.media || {};
            return shot.media[String(step)] || (shot.media[String(step)] = {});
        };
        SB._ensureMedia = (shot) => { shot.media = shot.media || {}; };
        SB._currentStepImage = (shot) => null;
        SB.saveStoryboardShots = () => { calls.saveShots++; };
        SB.renderStoryboardPreview = () => { calls.renderShot++; };
        SB.assets = {
            addVideo: (img, vid, p) => calls.addVideo.push([img, vid, p]),
            addEdit: (src, out, stage, prompt) => calls.addEdit.push([src, out, stage, prompt]),
            addApose: (src, out) => calls.addApose.push([src, out]),
            add: (o) => calls.add.push(o),
        };
        calls.savedChars = null;
        SB._entityMedia = { aposes: [], activeAPoseIdx: -1 };
        SB.loadEntities = () => [{ id: "char1", name: "C", tag: "c" }];
        SB._ensureEntityMedia = () => SB._entityMedia;
        SB.saveEntities = (t, list) => { calls.savedChars = list; };
        SB.entityKey = (t, id) => t + ":" + id;
        SB.lastStepOutputs = {};
        SB.getPreviewTitleForType = () => "";
        SB.renderEntityGallery = () => {};
        SB.state = { storyboardShots: [], activeEntity: {} };
    }

    // Item 1 — wan_svi / ltx_chain save their videoUrl into the shot media step.
    ["wan_svi", "ltx_chain"].forEach(function (type) {
        resetSaveMocks();
        const shot = { _viewStep: 2, media: { "2": { imageUrl: "img2.png" } } };
        SB.state.storyboardShots = [shot];
        SB.jobs._applyRestoredResult({ shotIdx: 0, type: type, meta: {} }, { videoUrl: "vid_" + type + ".mp4" });
        eq(shot.media["2"].videoUrl, "vid_" + type + ".mp4", type + ": videoUrl saved to current step");
        ok(calls.saveShots > 0, type + ": shots persisted");
        eq(JSON.stringify(calls.addVideo[0]), JSON.stringify(["img2.png", "vid_" + type + ".mp4", ""]), type + ": addVideo called with step image");
        ok(calls.renderShot > 0, type + ": preview re-rendered");
    });

    // regression: plain video still saves (unchanged path)
    resetSaveMocks();
    const vshot = { _viewStep: 1, media: { "1": { imageUrl: "i.png" } } };
    SB.state.storyboardShots = [vshot];
    SB.jobs._applyRestoredResult({ shotIdx: 0, type: "video", meta: {} }, { videoUrl: "v.mp4" });
    eq(vshot.media["1"].videoUrl, "v.mp4", "video: still saves (regression)");

    // Item 1b — SVI extend (wan_svi + meta.sviExtend) delegates to its own resume
    // driver and SKIPS the generic media-step save (the driver owns writing the
    // node + the combined clip). Fixes the refresh desync that re-rendered the base.
    resetSaveMocks();
    let sviResumeArgs = null;
    SB._resumeSviExtendChain = (job, result) => { sviResumeArgs = [job, result]; return true; };
    const sviShot = { _viewStep: 1, media: { "1": { imageUrl: "i.png" } } };
    SB.state.storyboardShots = [sviShot];
    SB.jobs._applyRestoredResult(
        { shotIdx: 0, type: "wan_svi", promptId: "p", meta: { sviExtend: true, segmentIndex: 0, segId: "s1" } },
        { videoUrl: "should_not_save.mp4" });
    ok(sviResumeArgs !== null, "sviExtend: delegated to _resumeSviExtendChain");
    ok(sviShot.media["1"].videoUrl == null, "sviExtend: generic step save skipped (driver owns it)");
    eq(calls.addVideo.length, 0, "sviExtend: generic addVideo skipped");

    // When the hook declines (returns false), fall back to the generic save.
    resetSaveMocks();
    SB._resumeSviExtendChain = () => false;
    const sviShot2 = { _viewStep: 1, media: { "1": { imageUrl: "i.png" } } };
    SB.state.storyboardShots = [sviShot2];
    SB.jobs._applyRestoredResult(
        { shotIdx: 0, type: "wan_svi", promptId: "p", meta: { sviExtend: true } },
        { videoUrl: "fallback.mp4" });
    eq(sviShot2.media["1"].videoUrl, "fallback.mp4", "sviExtend fallback: generic save runs when hook declines");
    SB._resumeSviExtendChain = undefined;  // don't leak into later items

    // Item 2 — shot edits delegate to _autoSaveEditResult with the stripped type.
    const editCases = [
        ["edit_inpaint", "inpaint"],
        ["edit_instruct", "instruct"],
        ["edit_color_paint", "color_paint"],
        ["edit_outpaint", "outpaint"],
        ["edit_camera", "camera"],
        ["sam_segment", "sam_segment"],
        ["bg_remove", "bg_remove"],
    ];
    editCases.forEach(function (pair) {
        resetSaveMocks();
        SB.state.storyboardShots = [{ _viewStep: 1, media: { "1": { imageUrl: "i.png", edits: [] } } }];
        SB.jobs._applyRestoredResult(
            { shotIdx: 0, type: pair[0], meta: { editPrompt: "do it" } },
            { editUrl: "edit_" + pair[1] + ".png" });
        eq(calls.autoSaveEdit.length, 1, pair[0] + ": auto-saved exactly once");
        eq(JSON.stringify(calls.autoSaveEdit[0]),
            JSON.stringify(["edit_" + pair[1] + ".png", 0, pair[1], "do it"]),
            pair[0] + ": delegated with stripped editType + prompt");
        ok(calls.renderShot > 0, pair[0] + ": preview re-rendered");
    });

    // edit with no editUrl → no save (defensive)
    resetSaveMocks();
    SB.state.storyboardShots = [{ _viewStep: 1, media: { "1": { imageUrl: "i.png", edits: [] } } }];
    SB.jobs._applyRestoredResult({ shotIdx: 0, type: "edit_inpaint", meta: {} }, { editUrl: null });
    eq(calls.autoSaveEdit.length, 0, "edit with no editUrl: nothing saved");

    // Item 2b — shot resolution by STABLE ID (meta.shotId): the storyboard can
    // be reordered while a job runs, so the recorded index may point at the
    // WRONG shot on restore. shotId wins; index is the legacy fallback.
    resetSaveMocks();
    const shotA = { id: "shot_a", _viewStep: 1, media: {} };
    const shotB = { id: "shot_b", _viewStep: 1, media: {} };
    SB.state.storyboardShots = [shotB, shotA];   // reordered since the job started at idx 0
    SB.jobs._applyRestoredResult(
        { shotIdx: 0, type: "image", meta: { shotId: "shot_a", _regional: true } },
        { outputs: ["regional.png"] });
    eq(shotA.media["1"] && shotA.media["1"].imageUrl, "regional.png",
        "shotId: restored result lands on the RIGHT shot after reorder");
    ok(!shotB.media["1"], "shotId: the shot now sitting at the stale index untouched");
    eq(shotA._regionalDone, true, "regional pass: _regionalDone set on restore");
    // Legacy job without shotId still resolves by index.
    resetSaveMocks();
    const shotC = { id: "shot_c", _viewStep: 1, media: {} };
    SB.state.storyboardShots = [shotC];
    SB.jobs._applyRestoredResult({ shotIdx: 0, type: "image", meta: {} },
        { outputs: ["legacy.png"] });
    eq(shotC.media["1"] && shotC.media["1"].imageUrl, "legacy.png",
        "no shotId: index fallback still saves");
    ok(!shotC._regionalDone, "no _regional flag → _regionalDone untouched");
    // Edits resolve by shotId too — _autoSaveEditResult gets the EFFECTIVE index.
    resetSaveMocks();
    SB.state.storyboardShots = [shotB, { id: "shot_e", _viewStep: 1, media: { "1": { imageUrl: "i.png", edits: [] } } }];
    SB.jobs._applyRestoredResult(
        { shotIdx: 0, type: "edit_inpaint", meta: { shotId: "shot_e", editPrompt: "p" } },
        { editUrl: "e.png" });
    eq(JSON.stringify(calls.autoSaveEdit[0]), JSON.stringify(["e.png", 1, "inpaint", "p"]),
        "shotId: edit delegated with the EFFECTIVE (current) index");

    // Item 3 — A-Pose (entity edit_instruct w/ meta._apose) saves as an apose
    // asset + into media.aposes, NOT as a generic edit.
    resetSaveMocks();
    SB.jobs._applyRestoredResult(
        { entityId: "char1", entityType: "characters", type: "edit_instruct",
          meta: { _apose: true, sourceUrl: "src.png", editPrompt: "<sks> front" } },
        { editUrl: "apose.png" });
    eq(SB._entityMedia.aposes.length, 1, "apose: pushed into media.aposes");
    eq(SB._entityMedia.aposes[0].url, "apose.png", "apose: url");
    eq(SB._entityMedia.aposes[0].sourceUrl, "src.png", "apose: sourceUrl carried from meta");
    eq(SB._entityMedia.activeAPoseIdx, 0, "apose: becomes active");
    ok(calls.savedChars, "apose: characters persisted");
    eq(calls.add.length, 1, "apose: one asset added");
    eq(calls.add[0].type, "apose", "apose: asset type is apose (not edit)");
    eq(calls.add[0].parentUrl, "src.png", "apose: asset parentUrl = source image");
    eq(calls.addEdit.length, 0, "apose: NOT routed through addEdit");

    // A-Pose with output (no editUrl) falls back to outputs[0]
    resetSaveMocks();
    SB.jobs._applyRestoredResult(
        { entityId: "char1", entityType: "characters", type: "edit_instruct",
          meta: { _apose: true, sourceUrl: "src2.png" } },
        { outputs: ["apose2.png"] });
    eq(SB._entityMedia.aposes[0].url, "apose2.png", "apose: uses outputs[0] when no editUrl");

    // Item 4 — refine image (meta._refine) saves into THAT step, preserving the
    // step's existing video/edits and NOT clobbering step 1.
    [2, 3].forEach(function (stepNum) {
        resetSaveMocks();
        const rshot = {
            _viewStep: 1,
            media: {
                "1": { imageUrl: "base.png", videoUrl: null, edits: [] },
                [String(stepNum)]: { imageUrl: null, videoUrl: "keep.mp4", edits: [{ url: "e" }] },
            },
        };
        SB.state.storyboardShots = [rshot];
        SB.jobs._applyRestoredResult(
            { shotIdx: 0, type: "image", meta: { _refine: stepNum, refineStep: "Step " + stepNum } },
            { outputs: ["refined" + stepNum + ".png"] });
        eq(rshot.media[String(stepNum)].imageUrl, "refined" + stepNum + ".png", "refine step " + stepNum + ": image saved into its step");
        eq(rshot.media[String(stepNum)].videoUrl, "keep.mp4", "refine step " + stepNum + ": existing step video preserved");
        eq(rshot.media[String(stepNum)].edits.length, 1, "refine step " + stepNum + ": existing step edits preserved");
        eq(rshot.media["1"].imageUrl, "base.png", "refine step " + stepNum + ": step 1 NOT clobbered");
        eq(rshot._viewStep, stepNum, "refine step " + stepNum + ": view advanced to step");
        ok(calls.saveShots > 0, "refine step " + stepNum + ": shots persisted");
    });

    // Initial shot image (no _refine) still replaces step 1 (regression).
    resetSaveMocks();
    const ishot = { _viewStep: 3, media: { "3": { imageUrl: "old3.png" } } };
    SB.state.storyboardShots = [ishot];
    SB.jobs._applyRestoredResult({ shotIdx: 0, type: "image", meta: {} }, { outputs: ["fresh.png"] });
    eq(ishot.media["1"].imageUrl, "fresh.png", "initial image: writes step 1");
    eq(ishot._viewStep, 1, "initial image: view reset to step 1");

    // Item 4 (entity refine) — entity image refine saves into its step, not step 1.
    [2, 3].forEach(function (stepNum) {
        resetSaveMocks();
        SB.jobs._applyRestoredResult(
            { entityId: "sty1", entityType: "styles", type: "image", meta: { _refine: stepNum } },
            { outputs: ["er" + stepNum + ".png"] });
        eq(JSON.stringify(SB.lastStepOutputs["styles:sty1"][String(stepNum)]),
            JSON.stringify(["er" + stepNum + ".png"]),
            "entity refine " + stepNum + ": lastStepOutputs keyed to step");
        eq(calls.add.length, 1, "entity refine " + stepNum + ": asset added");
        eq(calls.add[0].params._step, stepNum, "entity refine " + stepNum + ": asset _step = step");
        eq(calls.add[0].type, "image", "entity refine " + stepNum + ": asset type image");
    });

    // Initial entity image (no _refine) lands in step 1 (regression).
    resetSaveMocks();
    SB.jobs._applyRestoredResult(
        { entityId: "sty1", entityType: "styles", type: "image", meta: {} },
        { outputs: ["e1.png"] });
    eq(JSON.stringify(SB.lastStepOutputs["styles:sty1"]["1"]), JSON.stringify(["e1.png"]),
        "entity initial image: lastStepOutputs step 1");
    eq(calls.add[0].params._step, 1, "entity initial image: asset _step = 1");
})();

// ───────────────────────── Part E — isInProgress gates "generating" UI ─────────────────────────
// shot-detail's restoreActiveJob reads SB.activeJobs[...] directly as a fallback.
// A finished job lingers there ~1s before _cleanup deletes it, so restore must
// use isInProgress to avoid re-disabling the WAN buttons (incl. the Extend
// launcher) on the rebuild fired from onComplete.
(function () {
    ok(SB.jobs.isInProgress({ createdAt: Date.now() }) === true, "isInProgress: running job (no completedAt/error)");
    ok(SB.jobs.isInProgress({ completedAt: Date.now() }) === false, "isInProgress: completed job is not in progress");
    ok(SB.jobs.isInProgress({ error: "boom" }) === false, "isInProgress: errored job is not in progress");
    ok(SB.jobs.isInProgress(null) === false, "isInProgress: null job is not in progress");
    ok(SB.jobs.isInProgress(undefined) === false, "isInProgress: undefined job is not in progress");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — jobResume: ${passed} assertions passed`);
    process.exit(0);
}
