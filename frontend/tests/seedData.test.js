/**
 * Node test for seed-data.js — verifies the seed builds valid per-arch profiles
 * at load (exercises mkProfiles → SB.makeArchProfile) and that styles stay flat.
 * Run with:  node frontend/tests/seedData.test.js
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
load(path.join(SRC, "state.js"));      // makeArchProfile, ARCH_LABELS, DEFAULT_ARCH
load(path.join(SRC, "seed-data.js"));  // builds SB.SEED_DATA at load

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (a === b) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

const SEED = SB.SEED_DATA;

// ---- characters: 4-arch profiles, one default illustrious ----
(function () {
    const kael = SEED.characters.find(function (e) { return e.tag === "kael"; });
    ok(!!kael, "kael seed present");
    eq(kael.profiles.length, 4, "kael has 4 arch profiles");
    const archs = kael.profiles.map(function (p) { return p.arch; }).sort();
    eq(JSON.stringify(archs), JSON.stringify(["anima", "flux", "illustrious", "z-image"]), "all four archs present");
    const defaults = kael.profiles.filter(function (p) { return p.default; });
    eq(defaults.length, 1, "exactly one default profile");
    eq(defaults[0].arch, "illustrious", "default profile is illustrious");
    ok(kael.canonical && kael.canonical.length > 0, "kael has canonical text");
    // each profile has a label + normalized loras array
    kael.profiles.forEach(function (p) {
        ok(typeof p.label === "string" && p.label.length > 0, "profile " + p.arch + " has label");
        ok(Array.isArray(p.imageLoras), "profile " + p.arch + " imageLoras is array");
        ok(typeof p.id === "string" && p.id.length > 0, "profile " + p.arch + " has id");
    });
    // illustrious (tag dialect) and flux (natural) desc1 differ
    const ill = kael.profiles.find(function (p) { return p.arch === "illustrious"; });
    const flux = kael.profiles.find(function (p) { return p.arch === "flux"; });
    ok(ill.desc1 !== flux.desc1, "illustrious tag dialect differs from flux natural dialect");
})();

// ---- every non-style seed entity has 4 profiles + canonical field ----
(function () {
    ["characters", "locations", "actions"].forEach(function (type) {
        SEED[type].forEach(function (e) {
            eq((e.profiles || []).length, 4, type + "/" + e.tag + " has 4 profiles");
            eq(typeof e.canonical, "string", type + "/" + e.tag + " has canonical string");
            const defs = (e.profiles || []).filter(function (p) { return p.default; });
            eq(defs.length, 1, type + "/" + e.tag + " has one default");
        });
    });
})();

// ---- styles stay flat (no profiles) and span the arch range ----
(function () {
    SEED.styles.forEach(function (s) {
        ok(!s.profiles, "style " + s.tag + " has no profiles (flat)");
        ok(typeof s.modelArch === "string" && s.modelArch.length > 0, "style " + s.tag + " has modelArch");
    });
    const archs = SEED.styles.map(function (s) { return s.modelArch; });
    ["illustrious", "flux", "anima", "z-image"].forEach(function (a) {
        ok(archs.indexOf(a) >= 0, "a seed style exists for arch " + a);
    });
})();

// ---- no entity carries the retired `variants` field ----
(function () {
    ["styles", "characters", "locations", "actions"].forEach(function (type) {
        SEED[type].forEach(function (e) {
            ok(!("variants" in e), type + "/" + e.tag + " has no variants field");
        });
    });
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — seedData: ${passed} assertions passed`);
}
