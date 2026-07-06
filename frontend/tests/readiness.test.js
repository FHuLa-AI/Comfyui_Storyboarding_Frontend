/**
 * Node test for the per-arch readiness helpers:
 *   SB.entityProfileArchs / SB.entityReadyForArch (state.js)
 *   SB.formatArchWarnings (mappings.js)
 * Run with:  node frontend/tests/readiness.test.js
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
load(path.join(ROOT, "state.js"));       // entityProfileArchs / entityReadyForArch + ARCH_LABELS
load(path.join(ROOT, "ui", "mappings.js")); // formatArchWarnings

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (a === b) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ---- entityProfileArchs ----
(function () {
    const ent = { profiles: [
        { arch: "illustrious" }, { arch: "flux" }, { arch: "illustrious" }, { arch: null }, null,
    ] };
    const archs = SB.entityProfileArchs(ent);
    eq(archs.length, 2, "deduped to 2 archs");
    eq(archs[0], "illustrious", "order preserved (illustrious first)");
    eq(archs[1], "flux", "flux second");
    eq(SB.entityProfileArchs({}).length, 0, "no profiles → empty");
    eq(SB.entityProfileArchs(null).length, 0, "null entity → empty");
})();

// ---- entityReadyForArch ----
(function () {
    const ent = { profiles: [{ arch: "illustrious" }, { arch: "flux" }] };
    eq(SB.entityReadyForArch(ent, "flux"), true, "ready for flux");
    eq(SB.entityReadyForArch(ent, "anima"), false, "not ready for anima");
    eq(SB.entityReadyForArch({}, "illustrious"), false, "no profiles → not ready");
})();

// ---- formatArchWarnings ----
(function () {
    eq(SB.formatArchWarnings([], "flux"), "", "empty warnings → empty string");

    const one = SB.formatArchWarnings(
        [{ type: "characters", name: "Kael", tag: "kael", promptSource: "canonical", lorasDropped: 2 }],
        "flux");
    ok(one.indexOf("Flux") >= 0, "uses arch label");
    ok(one.indexOf("Kael") >= 0, "names the entity");
    ok(one.indexOf("2 LoRAs skipped") >= 0, "reports dropped lora count (plural)");
    ok(one.indexOf("prompt via canonical") >= 0, "reports prompt source");
    ok(one.indexOf("1 entity has") >= 0, "singular count phrasing");

    const noLora = SB.formatArchWarnings(
        [{ type: "locations", name: "Hall", promptSource: "default", lorasDropped: 0 }],
        "anima");
    ok(noLora.indexOf("Anima") >= 0, "anima label");
    ok(noLora.indexOf("prompt via default") >= 0, "default prompt source");
    ok(noLora.indexOf("skipped") < 0, "no lora bit when zero dropped");

    const two = SB.formatArchWarnings([
        { type: "characters", name: "A", promptSource: "default", lorasDropped: 1 },
        { type: "characters", name: "B", promptSource: "canonical", lorasDropped: 0 },
    ], "flux");
    ok(two.indexOf("2 entities have") >= 0, "plural count phrasing");
    ok(two.indexOf("1 LoRA skipped") >= 0, "singular lora phrasing");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — readiness: ${passed} assertions passed`);
}
