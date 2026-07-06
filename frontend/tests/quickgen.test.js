/**
 * Node test for quick-gen / selection arch helpers:
 *   SB.entityPrimaryArch (state.js)
 *   SB.styleArch, SB.entityCompatibleWithStyle, SB.filterEntitiesForArch,
 *   SB.quickGenArchCandidates (mappings.js)
 * Run with:  node frontend/tests/quickgen.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.document = {
    getElementById: () => null,
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} } }),
};
window.SB = window.SB || {};

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(ROOT, "state.js"));
load(path.join(ROOT, "ui", "mappings.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (a === b) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function eqArr(a, b, msg) { eq(JSON.stringify(a), JSON.stringify(b), msg); }
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ---- styleArch ----
(function () {
    eq(SB.styleArch({ modelArch: "flux" }), "flux", "style arch from modelArch");
    eq(SB.styleArch({}), "illustrious", "style arch defaults to illustrious");
    eq(SB.styleArch(null), "illustrious", "null style → default arch");
})();

// ---- entityPrimaryArch ----
(function () {
    eq(SB.entityPrimaryArch({ profiles: [{ arch: "illustrious", default: true }, { arch: "flux" }] }),
        "illustrious", "default profile arch wins");
    eq(SB.entityPrimaryArch({ profiles: [{ arch: "flux" }, { arch: "illustrious", default: true }] }),
        "illustrious", "default wins regardless of order");
    eq(SB.entityPrimaryArch({ profiles: [{ arch: "flux" }] }), "flux", "first profile when none default");
    eq(SB.entityPrimaryArch({}), "illustrious", "no profiles → default arch");
})();

// ---- entityCompatibleWithStyle ----
(function () {
    const fluxChar = { profiles: [{ arch: "flux" }] };
    const sdxlChar = { profiles: [{ arch: "illustrious" }] };
    eq(SB.entityCompatibleWithStyle(fluxChar, { modelArch: "flux" }), true, "flux char + flux style");
    eq(SB.entityCompatibleWithStyle(sdxlChar, { modelArch: "flux" }), false, "sdxl char + flux style");
    eq(SB.entityCompatibleWithStyle(sdxlChar, {}), true, "sdxl char + default(illustrious) style");
})();

// ---- filterEntitiesForArch ----
(function () {
    const list = [
        { id: "a", profiles: [{ arch: "illustrious" }] },
        { id: "b", profiles: [{ arch: "flux" }] },
        { id: "c", profiles: [{ arch: "illustrious" }, { arch: "flux" }] },
        { id: "d", profiles: [] },
    ];
    const flux = SB.filterEntitiesForArch(list, "flux").map(function (e) { return e.id; });
    eqArr(flux, ["b", "c"], "only flux-capable entities");
    const ill = SB.filterEntitiesForArch(list, "illustrious").map(function (e) { return e.id; });
    eqArr(ill, ["a", "c"], "only illustrious-capable entities");
    eqArr(SB.filterEntitiesForArch(null, "flux"), [], "null list → empty");
})();

// ---- quickGenArchCandidates ----
(function () {
    // style target → just its own arch
    eqArr(SB.quickGenArchCandidates({ modelArch: "flux" }, "styles"), ["flux"], "style target → its arch");
    eqArr(SB.quickGenArchCandidates({}, "styles"), ["illustrious"], "style target no modelArch → default");

    // non-style target → all its profile archs (caller random-picks)
    eqArr(SB.quickGenArchCandidates({ profiles: [{ arch: "illustrious" }, { arch: "flux" }] }, "characters"),
        ["illustrious", "flux"], "character target → all profile archs");
    eqArr(SB.quickGenArchCandidates({ profiles: [{ arch: "flux" }] }, "locations"),
        ["flux"], "single-profile target → one arch");
    eqArr(SB.quickGenArchCandidates({ profiles: [] }, "characters"),
        ["illustrious"], "no profiles → default arch candidate");
})();

// ---- resolveCheckpoint (settings object) ----
(function () {
    eq(SB.resolveCheckpoint({ checkpoint: "my.safetensors" }, "z-image", {}),
        "my.safetensors", "style checkpoint wins for any arch");
    eq(SB.resolveCheckpoint({ checkpoint: "" }, "z-image", { "arch_z-image_checkpoint": "zt.safetensors" }),
        "zt.safetensors", "per-arch settings checkpoint used when style blank");
    eq(SB.resolveCheckpoint({ checkpoint: "" }, "illustrious", { imgCheckpoint: "sdxl.safetensors" }),
        "sdxl.safetensors", "illustrious falls back to legacy global imgCheckpoint");
    eq(SB.resolveCheckpoint(null, "illustrious", { "arch_illustrious_checkpoint": "wai.safetensors", imgCheckpoint: "old" }),
        "wai.safetensors", "per-arch illustrious checkpoint beats legacy global");
    eq(SB.resolveCheckpoint({ checkpoint: "" }, "z-image", { imgCheckpoint: "sdxl.safetensors" }),
        null, "non-illustrious never takes the SDXL global default");
    eq(SB.resolveCheckpoint(null, "anima", {}),
        null, "non-illustrious with nothing → null (workflow default)");
    eq(SB.resolveCheckpoint({ checkpoint: "  spaced.ckpt  " }, "flux", {}),
        "spaced.ckpt", "style checkpoint trimmed");
})();

// ---- applyOrientation (1MP-compute) ----
(function () {
    function div64(d, msg) { ok(d.width % 64 === 0 && d.height % 64 === 0, (msg || "") + " divisible by 64"); }

    // clean /64 non-square base → portrait reproduces it exactly; landscape swaps; square derives true 1:1
    var p = SB.applyOrientation(896, 1152, "portrait");
    eq(JSON.stringify(p), JSON.stringify({ width: 896, height: 1152 }), "portrait reproduces clean non-square base");
    var l = SB.applyOrientation(896, 1152, "landscape");
    eq(JSON.stringify(l), JSON.stringify({ width: 1152, height: 896 }), "landscape inverts base aspect");
    var sq = SB.applyOrientation(896, 1152, "square");
    eq(JSON.stringify(sq), JSON.stringify({ width: 1024, height: 1024 }), "square = true 1:1 at same area (not long²)");

    // input order doesn't matter for portrait (normalized to short×long)
    eq(JSON.stringify(SB.applyOrientation(1152, 896, "portrait")), JSON.stringify({ width: 896, height: 1152 }), "portrait independent of input order");

    // square BASE still yields a distinct landscape (3:2 fallback) — the whole point
    var lsq = SB.applyOrientation(1024, 1024, "landscape");
    ok(lsq.width > lsq.height, "landscape from a square base is wider than tall");
    div64(lsq, "landscape from square base");
    var ssq = SB.applyOrientation(1024, 1024, "square");
    eq(JSON.stringify(ssq), JSON.stringify({ width: 1024, height: 1024 }), "square base square = 1024²");

    // area is roughly preserved (~within 12%)
    function area(d) { return d.width * d.height; }
    var base = 896 * 1152;
    ok(Math.abs(area(SB.applyOrientation(896, 1152, "landscape")) - base) / base < 0.12, "landscape ≈ same megapixels");
    ok(Math.abs(area(SB.applyOrientation(896, 1152, "square")) - base) / base < 0.12, "square ≈ same megapixels");

    // default (no orientation) → portrait
    eq(JSON.stringify(SB.applyOrientation(896, 1152)), JSON.stringify({ width: 896, height: 1152 }), "default → portrait");
    // zero/garbage base is safe
    eq(JSON.stringify(SB.applyOrientation(0, 0, "landscape")), JSON.stringify({ width: 0, height: 0 }), "zero base returns zeros (no throw)");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — quickgen: ${passed} assertions passed`);
}
