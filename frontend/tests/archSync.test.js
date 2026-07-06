/**
 * Node test for SB._syncDefaultProfileFromFlat (state.js) — the bridge that
 * keeps an entity's default render profile in sync with the flat desc1/desc2/
 * imageLoras edited by the legacy entity form. Run with:
 *
 *   node frontend/tests/archSync.test.js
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

// ---- 1. new entity (no profiles) → profiles created, default matches flat ----
(function () {
    const nu = { desc1: "d1", desc2: "d2", imageLoras: [{ path: "a.st", strength: 0.5 }] };
    SB._syncDefaultProfileFromFlat(nu, "characters");
    ok(Array.isArray(nu.profiles) && nu.profiles.length === 1, "profiles created");
    eq(nu.profiles[0].arch, "illustrious", "default arch illustrious");
    eq(nu.profiles[0].default, true, "default flag set");
    eq(nu.profiles[0].desc1, "d1", "desc1 synced");
    eq(nu.profiles[0].desc2, "d2", "desc2 synced");
    eq(nu.profiles[0].imageLoras[0].path, "a.st", "lora path synced");
    eq(nu.profiles[0].imageLoras[0].strength, 0.5, "lora strength synced");
    eq(nu.profiles[0].imageLoras[0].trigger, "", "lora trigger normalized");
    eq(nu.canonical, "", "canonical ensured");
})();

// ---- 2. update existing migrated entity → default profile reflects new flat ----
(function () {
    const ent = {
        desc1: "NEW FLAT", desc2: "nd2", imageLoras: [], canonical: "keepme",
        profiles: [{ id: "i", arch: "illustrious", default: true, desc1: "old", desc2: "x", imageLoras: [] }],
    };
    SB._syncDefaultProfileFromFlat(ent, "characters");
    eq(ent.profiles[0].desc1, "NEW FLAT", "default profile desc1 updated");
    eq(ent.profiles[0].desc2, "nd2", "default profile desc2 updated");
    eq(ent.canonical, "keepme", "existing canonical preserved");
    eq(ent.profiles.length, 1, "no extra profile added");
})();

// ---- 3. style: default profile arch tracks modelArch ----
(function () {
    const st = {
        desc1: "style prompt", desc2: "", imageLoras: [], modelArch: "flux",
        profiles: [{ id: "i", arch: "illustrious", default: true, desc1: "old", imageLoras: [] }],
    };
    SB._syncDefaultProfileFromFlat(st, "styles");
    eq(st.profiles[0].arch, "flux", "style profile arch follows modelArch");
    eq(st.profiles[0].label, "Flux", "style profile label updated");
    eq(st.profiles[0].desc1, "style prompt", "style profile desc1 synced");
})();

// ---- 4. only the DEFAULT profile is touched; other-arch profiles intact ----
(function () {
    const ent = {
        desc1: "edited", desc2: "", imageLoras: [],
        profiles: [
            { id: "i", arch: "illustrious", default: true, desc1: "old illus", imageLoras: [] },
            { id: "f", arch: "flux", desc1: "flux text",
              imageLoras: [{ path: "f.st", strength: 0.7, trigger: "ft" }] },
        ],
    };
    SB._syncDefaultProfileFromFlat(ent, "characters");
    eq(ent.profiles[0].desc1, "edited", "default (illustrious) profile updated");
    eq(ent.profiles[1].desc1, "flux text", "flux profile desc1 untouched");
    eq(ent.profiles[1].imageLoras[0].path, "f.st", "flux profile loras untouched");
    eq(ent.profiles[1].arch, "flux", "flux profile arch untouched");
})();

// ---- 5. non-object input is safe (no throw) ----
(function () {
    let threw = false;
    try { SB._syncDefaultProfileFromFlat(null, "characters"); SB._syncDefaultProfileFromFlat(undefined); }
    catch (e) { threw = true; }
    ok(!threw, "null/undefined input does not throw");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — archSync: ${passed} assertions passed`);
}
