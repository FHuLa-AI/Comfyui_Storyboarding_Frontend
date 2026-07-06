/**
 * Node test for showcase pass-resume seams (showcase.js):
 *   _persistSession / _loadPersisted — in-progress phase round-trip
 *   _finishResumedPass — advance + save when a resumed pass's video appears
 *
 * Run with:  node frontend/tests/showcaseResume.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.document = { getElementById: () => null, createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {} }) };
window.SB = window.SB || {};

// ---- stubs ----
(function () {
    const mem = {};
    SB.db = {
        get: (k) => (k in mem ? mem[k] : null),
        set: (k, v) => { mem[k] = v; },
        remove: (k) => { delete mem[k]; },
        _mem: mem,
    };
})();
SB.escapeHtml = (s) => String(s == null ? "" : s);
SB.getSetting = () => "neg-default";
SB.loadEntities = () => [{ id: "char1", name: "Lyra", tag: "lyra" }];
SB._activeSheet = () => ({ sheetUrl: "sheet.png", source: "sheet.png" });
let addedAssets = [];
SB.assets = { add: (o) => addedAssets.push(o), getByUrl: () => null };
SB.state = { activeEntity: {}, activeFeature: "characters" };
SB._charRefMode = null;   // keeps _maybeRender a no-op
SB.showcase = { listPresets: () => [{ id: "mage", label: "Mage" }], presets: { mage: { gender: "female" } }, buildPrompt: () => "p" };
SB.getApiBaseUrl = () => "";
SB.getComfyUrl = () => "http://c";
SB.comfyClientId = "c";
SB._endGenTracking = () => {};

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
indirectEval(fs.readFileSync(path.join(ROOT, "ui", "showcase.js"), "utf8"));

let passed = 0;
const failures = [];
function eq(a, b, msg) { if (a === b) passed++; else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`); }
function ok(c, msg) { if (c) passed++; else failures.push(msg || "assertion failed"); }

const UI = SB.showcaseUI;

// ───────── persist / load: in-progress phase round-trip ─────────
(function () {
    // pass 2 in progress → load returns phase pass2 + active markers
    SB._showcaseSession = {
        entityId: "char1", name: "Lyra", imageUrl: "s.png", preset: "mage", gender: "female",
        prompt: "p", neg: "n", phase: "pass2", lowresUrl: "low.mp4", finalUrl: null,
        _activePromptId: "pid2", _activeNodeId: "883", _activePass: 2,
    };
    UI._persistSession();
    let d = UI._loadPersisted("char1");
    eq(d.phase, "pass2", "load: in-progress pass2 keeps phase");
    eq(d._activePromptId, "pid2", "load: active promptId carried");
    eq(d._activePass, 2, "load: active pass carried");

    // pass 1 in progress (no lowres yet) → phase pass1
    SB._showcaseSession = { entityId: "char1", lowresUrl: null, _activePromptId: "pid1", _activeNodeId: "96", _activePass: 1 };
    UI._persistSession();
    d = UI._loadPersisted("char1");
    ok(d && d.phase === "pass1", "load: in-progress pass1 keeps phase (no lowres required)");

    // finished pass 1, nothing active → review
    SB._showcaseSession = { entityId: "char1", lowresUrl: "low.mp4", _activePromptId: null, _activeNodeId: null, _activePass: null };
    UI._persistSession();
    d = UI._loadPersisted("char1");
    eq(d.phase, "review", "load: reviewable pass1 → review");

    // nothing usable (no lowres, no active) → null
    SB._showcaseSession = { entityId: "char1", lowresUrl: null, _activePromptId: null, _activePass: null };
    UI._persistSession();
    d = UI._loadPersisted("char1");
    eq(d, null, "load: nothing reviewable/active → null");

    // finished pass 2 (finalUrl present) → done, survives reload/view switch
    SB._showcaseSession = { entityId: "char1", lowresUrl: "low.mp4", finalUrl: "final.mp4", _activePromptId: null, _activePass: null };
    UI._persistSession();
    d = UI._loadPersisted("char1");
    eq(d.phase, "done", "load: finished pass2 → done");
    eq(d.finalUrl, "final.mp4", "load: finalUrl restored");

    // per-sheet independence: sheet 0 and sheet 1 keep separate videos
    SB._showcaseSession = { entityId: "char1", sheetIdx: 0, lowresUrl: "sheet0.mp4" };
    UI._persistSession();
    SB._showcaseSession = { entityId: "char1", sheetIdx: 1, lowresUrl: "sheet1.mp4" };
    UI._persistSession();
    eq(UI._loadPersisted("char1", 0).lowresUrl, "sheet0.mp4", "per-sheet: sheet 0 keeps its own video");
    eq(UI._loadPersisted("char1", 1).lowresUrl, "sheet1.mp4", "per-sheet: sheet 1 keeps its own video");
})();

// ───────── _finishResumedPass: advance + save ─────────
(function () {
    // pass 2 → final saved, phase done, gallery clip registered, persisted (survives reload)
    addedAssets = [];
    SB._showcaseSession = { entityId: "char1", prompt: "p", phase: "pass2", _activePromptId: "x", _activeNodeId: "883", _activePass: 2 };
    UI._persistSession();
    UI._finishResumedPass({ pass: 2, nodeId: "883" }, "final.mp4");
    eq(SB._showcaseSession.finalUrl, "final.mp4", "finish pass2: finalUrl set");
    eq(SB._showcaseSession.phase, "done", "finish pass2: phase done");
    eq(SB._showcaseSession._activePromptId, null, "finish pass2: active markers cleared");
    eq(addedAssets.length, 1, "finish pass2: one gallery clip registered");
    eq(addedAssets[0].type, "video", "finish pass2: registered as video");
    eq(addedAssets[0].meta.showcase, "final", "finish pass2: meta kind final");
    ok(SB.db.get("bw_showcase_char1_0"), "finish pass2: done state persisted (survives reload)");
    eq(UI._loadPersisted("char1", 0).phase, "done", "finish pass2: reload restores done view");

    // pass 1 → lowres saved, phase review, persisted (resumable), pass1 clip registered
    addedAssets = [];
    SB._showcaseSession = { entityId: "char1", prompt: "p", phase: "pass1", _activePromptId: "y", _activeNodeId: "96", _activePass: 1 };
    UI._finishResumedPass({ pass: 1, nodeId: "96" }, "low.mp4");
    eq(SB._showcaseSession.lowresUrl, "low.mp4", "finish pass1: lowresUrl set");
    eq(SB._showcaseSession.phase, "review", "finish pass1: phase review");
    eq(addedAssets[0].meta.showcase, "pass1", "finish pass1: meta kind pass1");
    eq(addedAssets[0].meta.lowres, true, "finish pass1: marked lowres");
    ok(SB.db.get("bw_showcase_char1_0"), "finish pass1: session persisted (resumable)");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — showcaseResume: ${passed} assertions passed`);
    process.exit(0);
}
