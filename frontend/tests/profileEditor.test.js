/**
 * Node test for the per-arch profile-editor foundation helpers in state.js:
 *   SB.normalizeProfiles, SB._syncFlatFromDefaultProfile
 * Run with:  node frontend/tests/profileEditor.test.js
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

const SRC = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(SRC, "state.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (a === b) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ---- normalizeProfiles ----
(function () {
    const out = SB.normalizeProfiles([
        { arch: "illustrious", desc1: "tags", imageLoras: [{ path: "a.st", strength: 0.8 }] },
        { arch: "flux", desc1: "sentence", default: true },
        { desc1: "no arch — dropped" },
    ]);
    eq(out.length, 2, "arch-less profile dropped");
    eq(out[0].arch, "illustrious", "first profile arch");
    eq(out[0].label, "Illustrious / SDXL", "label resolved from ARCH_LABELS");
    ok(typeof out[0].id === "string" && out[0].id.length > 0, "id assigned");
    eq(out[0].imageLoras[0].trigger, "", "lora normalized (trigger added)");
    eq(out[0].imageLoras[0].strength, 0.8, "lora strength preserved");
    // exactly one default — the flagged flux one
    eq(out[0].default, false, "non-flagged profile not default");
    eq(out[1].default, true, "flagged flux profile is default");
})();

(function () {
    // no profile flagged default → first becomes default
    const out = SB.normalizeProfiles([{ arch: "flux" }, { arch: "anima" }]);
    eq(out[0].default, true, "first is default when none flagged");
    eq(out[1].default, false, "only one default");
    // preserves an explicit id
    const withId = SB.normalizeProfiles([{ id: "keepme", arch: "flux" }]);
    eq(withId[0].id, "keepme", "explicit id preserved");
})();

(function () {
    // multiple flagged default → only the first stays default
    const out = SB.normalizeProfiles([
        { arch: "illustrious", default: true },
        { arch: "flux", default: true },
    ]);
    eq(out[0].default, true, "first flagged stays default");
    eq(out[1].default, false, "second flagged demoted");
})();

(function () {
    // empty input → one empty default illustrious profile
    const out = SB.normalizeProfiles([]);
    eq(out.length, 1, "empty input yields one profile");
    eq(out[0].arch, "illustrious", "fallback profile is illustrious");
    eq(out[0].default, true, "fallback profile is default");
    eq(SB.normalizeProfiles(null).length, 1, "null input also yields one");
})();

// ---- _syncFlatFromDefaultProfile ----
(function () {
    const ent = {
        desc1: "OLD", desc2: "OLD2", imageLoras: [{ path: "old.st" }],
        profiles: [
            { id: "i", arch: "illustrious", desc1: "ill text", desc2: "ill2", imageLoras: [] },
            { id: "f", arch: "flux", default: true, desc1: "flux text", desc2: "flux2",
              imageLoras: [{ path: "f.st", strength: 0.6, trigger: "ft" }] },
        ],
    };
    SB._syncFlatFromDefaultProfile(ent);
    eq(ent.desc1, "flux text", "flat desc1 mirrors the DEFAULT (flux) profile, not the first");
    eq(ent.desc2, "flux2", "flat desc2 mirrors default profile");
    eq(ent.imageLoras[0].path, "f.st", "flat imageLoras mirror default profile");
    eq(ent.imageLoras[0].trigger, "ft", "lora normalized on mirror");

    // no profiles → no-op (no throw)
    let threw = false;
    try { SB._syncFlatFromDefaultProfile({ desc1: "keep" }); } catch (e) { threw = true; }
    ok(!threw, "no-profiles entity does not throw");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — profileEditor: ${passed} assertions passed`);
}
