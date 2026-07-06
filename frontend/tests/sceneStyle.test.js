/**
 * Node test for per-scene style (increment 1 of the shelf+stage builder):
 *   - SB.getSceneStyle / SB.setSceneStyle (state.js): explicit styleId,
 *     legacy styles[0] fallback, roster creation + preservation, no-ops,
 *     db persistence round-trip
 *   - krea2 arch declarations (ARCH_LABELS / defaults / draft prompt)
 *   - compile gates for storyboard-panels.js, composition-builder.js,
 *     entity-panels.js, settings.js, feature-workflows.js
 *
 * Run with:  node frontend/tests/sceneStyle.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};
global.document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} } }),
    addEventListener: () => {},
};
window.SB = window.SB || {};

const SRC = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(SRC, "state.js"));

// In-memory db + fixed project — AFTER load so we override the real ones.
const mem = {};
SB.db = { get: (k) => (k in mem ? mem[k] : null), set: (k, v) => { mem[k] = String(v); } };
SB.getActiveProjectId = () => "p1";

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ── getSceneStyle on nothing ────────────────────────────────────────
(function () {
    eq(SB.getSceneStyle("nope"), null, "unknown scene → null");
    eq(SB.getSceneStyle(""), null, "empty label → null");
    eq(SB.getSceneStyle(null), null, "null label → null");
})();

// ── setSceneStyle creates the roster ────────────────────────────────
(function () {
    SB.setSceneStyle("forest_day", "s1");
    eq(SB.getSceneStyle("forest_day"), "s1", "explicit pick returned");
    const roster = SB.getSceneRoster("forest_day");
    eq(roster.styleId, "s1", "styleId stored on roster");
    ok(roster.styles.indexOf("s1") >= 0, "style imported into roster list");
    eq(roster.characters, [], "fresh roster has empty characters");

    SB.setSceneStyle("forest_day", "s1");
    const again = SB.getSceneRoster("forest_day");
    eq(again.styles.filter(function (s) { return s === "s1"; }).length, 1,
        "re-pick does not duplicate in styles list");

    SB.setSceneStyle("forest_day", "s2");
    eq(SB.getSceneStyle("forest_day"), "s2", "changing the pick wins");
    const changed = SB.getSceneRoster("forest_day");
    ok(changed.styles.indexOf("s1") >= 0 && changed.styles.indexOf("s2") >= 0,
        "both styles remain importable");
})();

// ── legacy fallback + roster preservation ───────────────────────────
(function () {
    SB.setSceneRoster("tavern", { styles: ["s9", "s8"], characters: ["c1"], locations: [], actions: [] });
    eq(SB.getSceneStyle("tavern"), "s9", "legacy roster falls back to first imported style");

    SB.setSceneStyle("tavern", "s8");
    eq(SB.getSceneStyle("tavern"), "s8", "explicit styleId wins over styles[0]");
    eq(SB.getSceneRoster("tavern").characters, ["c1"], "other roster fields preserved");

    SB.setSceneStyle("tavern", null);
    eq(SB.getSceneStyle("tavern"), "s9", "clearing the pick falls back to styles[0]");
})();

// ── no-ops ──────────────────────────────────────────────────────────
(function () {
    SB.setSceneStyle("", "s1");
    eq(SB.getSceneRoster(""), null, "empty label is a no-op");
    SB.setSceneStyle(null, "s1");
    ok(!SB.loadSceneRosters()["null"], "null label is a no-op");
})();

// ── persistence round-trip through the db ───────────────────────────
(function () {
    const raw = JSON.parse(mem["bw_scene_rosters_p1"]);
    eq(raw.forest_day.styleId, "s2", "styleId persisted");
    eq(raw.tavern.styleId, null, "cleared styleId persisted as null");
    ok(Array.isArray(raw.tavern.styles), "roster shape intact in storage");
})();

// ── krea2 arch declarations ─────────────────────────────────────────
(function () {
    eq(SB.ARCH_LABELS.krea2, "Krea 2", "krea2 label registered");
    const d = SB.ARCH_SETTING_DEFAULTS.krea2;
    ok(d, "krea2 setting defaults exist");
    eq([d.width, d.height, d.steps, d.cfg, d.sampler],
        [896, 1152, 12, 1, "euler"], "krea2 Turbo defaults");
    ok(/natural language/i.test(SB.ARCH_DRAFT_PROMPTS.krea2 || ""),
        "krea2 draft prompt is natural-language dialect");
    eq(SB.archSetting({}, "krea2", "steps"), 12, "archSetting falls back to krea2 defaults");
    eq(SB.archSetting({ arch_krea2_steps: 8 }, "krea2", "steps"), 8, "archSetting reads override");
})();

// ── legacy node-ID settings retired (BW retirement, 2026-07-04) ─────
// Source-text checks: SETTINGS_DEFAULTS lives inside _initState (defined at
// boot), so we assert on the source rather than spinning up the whole init.
(function () {
    const stateSrc = fs.readFileSync(path.join(SRC, "state.js"), "utf8");
    ["nodeSeed", "nodeWidth", "nodeMappingText", "nodeBranchingWild",
     "nodeCheckpoint", "nodeSaveLatent", "nodeLoadLatent", "nodeLoadImageStep3",
     "nodeSaveImageStep1", "nodeSaveImageStep2", "nodeSaveImageStep3",
     "nodeVideoOutput"].forEach(function (k) {
        ok(stateSrc.indexOf(k) < 0, "legacy default '" + k + "' removed from state.js");
    });
    ok(stateSrc.indexOf("nodeEditInpaintOutput") >= 0, "edit inpaint output node kept (shot-edit.js)");
    ok(stateSrc.indexOf("nodeEditInstructOutput") >= 0, "edit instruct output node kept (shot-edit.js)");

    const settingsSrc = fs.readFileSync(path.join(SRC, "ui", "settings.js"), "utf8");
    ok(settingsSrc.indexOf('"nodes-img"') < 0, "Image Workflow Nodes section removed");
    ok(settingsSrc.indexOf('"nodes-output"') < 0, "Output Nodes section removed");
    ok(settingsSrc.indexOf("nodeBranchingWild") < 0, "no BW node-id field in settings UI");
    ok(settingsSrc.indexOf("_archSettingsNodeDefs") >= 0, "per-arch settings sections intact");
})();

// ── compile gates for the call sites ────────────────────────────────
["ui/storyboard-panels.js", "ui/composition-builder.js",
 "ui/entity-panels.js", "ui/settings.js", "ui/feature-workflows.js",
 "ui/shot-generate.js", "ui/shot-detail.js", "ui/workshop.js",
 "ui/image-detail.js", "ui/training-tools.js", "ui/gen-helpers.js"].forEach(function (f) {
    try {
        new Function(fs.readFileSync(path.join(SRC, f), "utf8"));
        passed++;
    } catch (e) {
        failures.push("compile gate " + f + ": " + e.message);
    }
});

// ── report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.error("FAIL sceneStyle.test.js");
    failures.forEach(function (f) { console.error("  ✗ " + f); });
    process.exit(1);
}
console.log("PASS sceneStyle.test.js — " + passed + " assertions");
