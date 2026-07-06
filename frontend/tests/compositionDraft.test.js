/**
 * Node test for the composition-builder DRAFT PERSISTENCE (survives refresh).
 *
 *   state.js:
 *     - saveCompositionDraft / loadCompositionDraft / clearCompositionDraft
 *       round-trip through SB.db (IndexedDB KV), project-scoped
 *     - saveCompositionDraft(null) removes the draft
 *     - drafts are isolated per active project
 *     - no active project → all three are no-ops (no throw, load → null)
 *     - malformed stored JSON → load returns null (never throws)
 *
 *   composition-builder.js:
 *     - _sanitizeDraft strips transient UI flags (activeActor, searchQ) and
 *       clears every `extracting` spinner (charPoses, depthMap, cannyMap) so a
 *       snapshot taken mid-extraction doesn't restore stuck
 *
 * Run with:  node frontend/tests/compositionDraft.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};
global.document = {
    getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
        style: {}, addEventListener() {}, classList: { add() {}, remove() {} },
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        toDataURL: () => "data:image/png;base64,x",
    }),
    addEventListener: () => {}, body: { appendChild() {} },
};
global.Image = function () {};
window.SB = window.SB || {};

// SB.db: Map-backed stand-in for the IndexedDB KV store (sync, like the real one)
const store = new Map();
SB.db = {
    get: (k) => (store.has(k) ? store.get(k) : null),
    set: (k, v) => { store.set(k, v); },
    remove: (k) => { store.delete(k); },
};
// Minimal stubs so composition-builder.js evaluates
SB.loadEntities = () => [];
SB.assets = { query: () => [] };
SB.escapeHtml = (s) => String(s);
SB.craftIcon = () => "";
SB.icon = () => "";
SB.resolveImageUrl = (u) => u;
SB.applyOrientation = (w, h) => ({ width: w, height: h });

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
indirectEval(fs.readFileSync(path.join(ROOT, "state.js"), "utf8"));
indirectEval(fs.readFileSync(path.join(ROOT, "ui", "composition-builder.js"), "utf8"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ── state.js: draft persistence, project-scoped ─────────────────────
(function () {
    // No active project → safe no-ops
    SB.setActiveProjectId(null);
    eq(SB.loadCompositionDraft(), null, "no project → load null");
    SB.saveCompositionDraft({ a: 1 });                 // must not throw
    ok(store.size === 0, "no project → save is a no-op");
    SB.clearCompositionDraft();                         // must not throw
    ok(true, "no project → clear is a no-op");

    // Round-trip under a project
    SB.setActiveProjectId("p1");
    const draft = { characterIds: ["c1"], placements: [{ characterId: "c1", x: 0.5 }], attentionCouple: true };
    SB.saveCompositionDraft(draft);
    eq(SB.loadCompositionDraft(), draft, "round-trip returns the saved draft");
    ok(store.has("bw_compdraft_p1"), "stored under the project-scoped key");

    // null removes
    SB.saveCompositionDraft(null);
    eq(SB.loadCompositionDraft(), null, "save(null) removes the draft");
    ok(!store.has("bw_compdraft_p1"), "key removed on save(null)");

    // Per-project isolation
    SB.setActiveProjectId("p1"); SB.saveCompositionDraft({ who: "one" });
    SB.setActiveProjectId("p2"); SB.saveCompositionDraft({ who: "two" });
    eq(SB.loadCompositionDraft(), { who: "two" }, "p2 sees its own draft");
    SB.setActiveProjectId("p1");
    eq(SB.loadCompositionDraft(), { who: "one" }, "p1 draft untouched by p2");

    // clear removes only the active project's draft
    SB.clearCompositionDraft();
    eq(SB.loadCompositionDraft(), null, "clear removed p1 draft");
    SB.setActiveProjectId("p2");
    eq(SB.loadCompositionDraft(), { who: "two" }, "clear left p2 draft intact");

    // Malformed JSON never throws
    store.set("bw_compdraft_p2", "{ not json");
    eq(SB.loadCompositionDraft(), null, "malformed stored JSON → null");
})();

// ── composition-builder.js: _sanitizeDraft ──────────────────────────
(function () {
    const CB = SB.compositionBuilder;
    ok(typeof CB._sanitizeDraft === "function", "_sanitizeDraft exported");

    const st = {
        activeActor: "c2",
        searchQ: "kael",
        characterIds: ["c1", "c2"],
        charPoses: {
            c1: { poseUrl: "/p1.png", extracting: true },
            c2: { refPreview: "data:x", extracting: false },
        },
        depthMap: { url: "/d.png", extracting: true },
        cannyMap: { url: "/c.png", extracting: true },
    };
    const out = CB._sanitizeDraft(st);
    eq(out.activeActor, null, "activeActor cleared");
    eq(out.searchQ, "", "searchQ cleared");
    eq(out.charPoses.c1.extracting, false, "charPose extracting spinner cleared");
    eq(out.charPoses.c1.poseUrl, "/p1.png", "charPose real data preserved");
    eq(out.depthMap.extracting, false, "depthMap spinner cleared");
    eq(out.cannyMap.extracting, false, "cannyMap spinner cleared");
    eq(out.characterIds, ["c1", "c2"], "layout data preserved");

    // null/undefined safe
    eq(CB._sanitizeDraft(null), null, "null input safe");
    eq(CB._sanitizeDraft(undefined), undefined, "undefined input safe");
})();

// ── _resolveSceneStyle: style tracks the scene, never a frozen draft ─
(function () {
    const CB = SB.compositionBuilder;
    ok(typeof CB._resolveSceneStyle === "function", "_resolveSceneStyle exported");

    function setDom(sceneLabel, styleIdVal) {
        global.document.querySelector = function (sel) {
            if (sel.indexOf("sceneLabel") >= 0) return sceneLabel == null ? null : { value: sceneLabel };
            if (sel.indexOf("styleId") >= 0) return styleIdVal == null ? null : { value: styleIdVal };
            return null;
        };
    }
    SB.getSceneStyle = function (scene) { return scene === "forest" ? "watercolor" : null; };

    setDom("forest", "anime_soft");
    ok(CB._resolveSceneStyle() === "watercolor", "scene style wins over side-form styleId");
    setDom("  ", "anime_soft");
    ok(CB._resolveSceneStyle() === "anime_soft", "blank scene → side-form styleId fallback");
    setDom("unknownscene", "anime_soft");
    ok(CB._resolveSceneStyle() === "anime_soft", "scene without a mapped style → styleId fallback");
    setDom("", null);
    ok(CB._resolveSceneStyle() === null, "nothing set → null (chip shows 'no scene style')");

    global.document.querySelector = () => null;   // reset
})();

// ── report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.error("FAIL compositionDraft.test.js");
    failures.forEach(function (f) { console.error("  ✗ " + f); });
    process.exit(1);
}
console.log("PASS compositionDraft.test.js — " + passed + " assertions");
